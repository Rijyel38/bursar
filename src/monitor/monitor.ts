// The monitor: values one treasury on a schedule, checks it against its policy, and
// tracks breaches over time. A rule must fail on consecutive checks before the breach
// is confirmed, so one odd data point does not raise an alarm. What to do about a
// confirmed breach is the agent's job; the monitor only reports it.
import type { RuleResult } from "../policy/check.js";
import type { Report } from "../server/report-service.js";
import type { BreachRow, Store } from "./store.js";

export type MonitorEvent =
  | { type: "breach-confirmed"; breach: BreachRow; result: RuleResult; report: Report }
  | { type: "breach-resolved"; breach: BreachRow; report: Report };

export interface MonitorOptions {
  address: string;
  store: Store;
  /** Values the treasury and checks the policy. Must not serve a cached report. */
  compute: (address: string) => Promise<Report>;
  /** Failing checks in a row before a breach is confirmed. */
  confirmAfter?: number;
  /** Passing checks in a row before a confirmed breach is resolved. */
  resolveAfter?: number;
  /**
   * Two checks only count as "in a row" when at least this far apart. Without it, a
   * restart that runs a check seconds after the last one would confirm a breach on what is
   * really one observation.
   */
  minGapMs?: number;
  onEvent?: (event: MonitorEvent) => void | Promise<void>;
  now?: () => Date;
}

export interface TickResult {
  ok: boolean;
  events: MonitorEvent[];
  error?: string;
}

/** One rule on one asset is one breach: "stablecoin_peg_band:USDC". */
export const breachKey = (result: RuleResult): string => (result.asset ? `${result.rule}:${result.asset}` : result.rule);

export class Monitor {
  private readonly confirmAfter: number;
  private readonly resolveAfter: number;
  private readonly now: () => Date;
  private readonly minGapMs: number;
  /** When each open breach last passed a check that counted. */
  private readonly lastPassAt = new Map<number, number>();
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  lastReport: Report | null = null;

  constructor(private readonly options: MonitorOptions) {
    this.confirmAfter = Math.max(1, options.confirmAfter ?? 2);
    this.resolveAfter = Math.max(1, options.resolveAfter ?? 2);
    this.minGapMs = Math.max(0, options.minGapMs ?? 0);
    this.now = options.now ?? (() => new Date());
  }

  /** Runs one check. Never throws: a failed check is recorded and the next one runs as usual. */
  async tick(): Promise<TickResult> {
    if (this.running) return { ok: false, events: [], error: "a check is already running" };
    this.running = true;
    const { address, store } = this.options;
    const at = this.now().toISOString();
    try {
      const report = await this.options.compute(address);
      this.lastReport = report;
      const failed = report.check.results.filter((r) => !r.passed);
      store.addCheck({
        address,
        at,
        ok: true,
        paperUsd: report.valuation.paperUsd,
        exitUsd: report.valuation.exitUsd,
        stablecoinUsd: report.valuation.stablecoinUsd,
        passed: report.check.passed,
        failedRules: failed.map(breachKey),
        error: null,
      });
      const events = this.track(report, failed, at);
      for (const event of events) {
        try {
          await this.options.onEvent?.(event);
        } catch (error) {
          store.addLog({ at, address, kind: "error", message: `Handling ${event.type} failed: ${String(error)}` });
        }
      }
      return { ok: true, events };
    } catch (error) {
      // No data is not a pass and not a fail: breaches keep their state until data returns.
      const message = error instanceof Error ? error.message : String(error);
      store.addCheck({ address, at, ok: false, paperUsd: null, exitUsd: null, stablecoinUsd: null, passed: null, failedRules: [], error: message });
      return { ok: false, events: [], error: message };
    } finally {
      this.running = false;
    }
  }

  private track(report: Report, failed: RuleResult[], at: string): MonitorEvent[] {
    const { address, store } = this.options;
    const events: MonitorEvent[] = [];
    const open = new Map(store.openBreaches(address).map((b) => [b.key, b]));

    for (const result of failed) {
      const key = breachKey(result);
      const existing = open.get(key);
      open.delete(key);

      if (!existing) {
        const breach = store.openBreach({ address, key, at, summary: result.summary, actual: result.actual, limit: result.limit });
        store.addLog({ at, address, kind: "breach-seen", message: result.summary, data: { key, sources: result.sources } });
        if (this.confirmAfter === 1) events.push(this.confirm(breach, result, report, at));
        continue;
      }

      if (Date.parse(at) - Date.parse(existing.lastSeenAt) < this.minGapMs) {
        // Too soon after the last failing check to count as a second observation.
        store.updateBreach(existing.id, { summary: result.summary, actual: result.actual, limit: result.limit });
        continue;
      }
      this.lastPassAt.delete(existing.id);
      const failures = existing.failures + 1;
      const updated: BreachRow = { ...existing, failures, passes: 0, lastSeenAt: at, summary: result.summary, actual: result.actual, limit: result.limit };
      store.updateBreach(existing.id, { failures, passes: 0, lastSeenAt: at, summary: result.summary, actual: result.actual, limit: result.limit });
      if (existing.status === "watching" && failures >= this.confirmAfter) events.push(this.confirm(updated, result, report, at));
    }

    // Open breaches whose rule passed this time.
    for (const breach of open.values()) {
      const now = Date.parse(at);
      const lastPass = this.lastPassAt.get(breach.id);
      if (lastPass !== undefined && now - lastPass < this.minGapMs) continue;
      this.lastPassAt.set(breach.id, now);
      const passes = breach.passes + 1;
      if (breach.status === "watching" || passes >= this.resolveAfter) {
        store.updateBreach(breach.id, { status: "resolved", resolvedAt: at, passes });
        if (breach.status === "confirmed") {
          const resolved: BreachRow = { ...breach, status: "resolved", resolvedAt: at, passes };
          store.addLog({ at, address, kind: "breach-resolved", message: `Back within policy: ${breach.key}.`, data: { key: breach.key } });
          events.push({ type: "breach-resolved", breach: resolved, report });
        }
      } else {
        store.updateBreach(breach.id, { passes });
      }
    }
    return events;
  }

  private confirm(breach: BreachRow, result: RuleResult, report: Report, at: string): MonitorEvent {
    const { address, store } = this.options;
    store.updateBreach(breach.id, { status: "confirmed", confirmedAt: at });
    store.addLog({
      at,
      address,
      kind: "breach-confirmed",
      message: result.summary,
      data: { key: breach.key, actual: result.actual, limit: result.limit, sources: result.sources },
    });
    return { type: "breach-confirmed", breach: { ...breach, status: "confirmed", confirmedAt: at }, result, report };
  }

  /**
   * Checks every `intervalMs`. The first check waits until one interval after the last
   * recorded check, so that a restart keeps the rhythm and does not add a check of its own.
   */
  start(intervalMs: number): void {
    if (this.timer || this.firstRun) return;
    const run = () =>
      void this.tick().then((result) => {
        if (!result.ok) console.warn(`monitor: check failed: ${result.error}`);
        else if (result.events.length) console.log(`monitor: ${result.events.map((e) => `${e.type} ${e.breach.key}`).join(", ")}`);
      });
    const last = this.options.store.recentChecks(this.options.address, 1)[0];
    const sinceLast = last ? this.now().getTime() - Date.parse(last.at) : Infinity;
    const wait = sinceLast >= 0 && sinceLast < intervalMs ? intervalMs - sinceLast : 0;
    this.firstRun = setTimeout(() => {
      this.firstRun = null;
      run();
      this.timer = setInterval(run, intervalMs);
      this.timer.unref?.();
    }, wait);
    this.firstRun.unref?.();
  }

  stop(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }
}
