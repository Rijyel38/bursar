// Produces treasury reports for the public page, with caching so the page cannot
// drain the Coingecko allowance: a repeated address is served from memory.
import { PublicKey } from "@solana/web3.js";
import { CoingeckoClient, type Evidence } from "../coingecko/client.js";
import { checkPolicy, type PolicyCheck } from "../policy/check.js";
import type { Policy } from "../policy/policy.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import { valueTreasury, type TreasuryValuation } from "../valuation/treasury.js";

export interface Report {
  valuation: TreasuryValuation;
  check: PolicyCheck;
  policy: Policy;
  evidence: Evidence[];
}

export class InvalidAddressError extends Error {}
export class BusyError extends Error {}

export function isSolanaAddress(value: string): boolean {
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

export interface ReportServiceOptions {
  apiKey: string;
  policy: Policy;
  cacheMs?: number;
  /** Largest holdings to look up per report. Bounds Coingecko calls per report. */
  maxLookups?: number;
  /** Reports being computed at the same time. Further requests are told to retry. */
  maxConcurrent?: number;
  /**
   * Coingecko calls the public page may spend on new reports in one UTC day. The limit per
   * visitor cannot stop many visitors, or one behind many addresses, from using up the key.
   */
  dailyCallBudget?: number;
  now?: () => Date;
  /** Replaceable for tests. */
  compute?: (address: string) => Promise<Report>;
}

export class ReportService {
  private readonly cache = new Map<string, { at: number; report: Report }>();
  private readonly inFlight = new Map<string, Promise<Report>>();
  private readonly cacheMs: number;
  private readonly maxConcurrent: number;
  private readonly compute: (address: string) => Promise<Report>;
  private readonly dailyCallBudget: number;
  private readonly now: () => Date;
  private spent = { day: "", calls: 0 };

  constructor(private readonly options: ReportServiceOptions) {
    this.cacheMs = options.cacheMs ?? 5 * 60_000;
    this.maxConcurrent = options.maxConcurrent ?? 3;
    this.dailyCallBudget = options.dailyCallBudget ?? 15_000;
    this.now = options.now ?? (() => new Date());
    this.compute = options.compute ?? ((address) => this.computeLive(address));
  }

  /** True when a fresh report for this address is already in memory. */
  isCached(address: string): boolean {
    const hit = this.cache.get(address);
    return !!hit && Date.now() - hit.at < this.cacheMs;
  }

  async get(address: string): Promise<Report> {
    if (!isSolanaAddress(address)) throw new InvalidAddressError("That is not a Solana address.");

    const hit = this.cache.get(address);
    if (hit && Date.now() - hit.at < this.cacheMs) return hit.report;

    const running = this.inFlight.get(address);
    if (running) return running;

    if (this.inFlight.size >= this.maxConcurrent) {
      throw new BusyError("Bursar is valuing other treasuries right now. Try again in a few seconds.");
    }
    const today = this.now().toISOString().slice(0, 10);
    if (this.spent.day !== today) this.spent = { day: today, calls: 0 };
    if (this.spent.calls >= this.dailyCallBudget) {
      throw new BusyError("The public report page has used its share of today's data allowance. Reports already loaded still open; new ones start again at midnight UTC.");
    }

    const promise = this.compute(address)
      .then((report) => {
        this.spent.calls += report.evidence?.length ?? 0;
        this.cache.set(address, { at: Date.now(), report });
        if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value as string);
        return report;
      })
      .finally(() => this.inFlight.delete(address));
    this.inFlight.set(address, promise);
    return promise;
  }

  private computeLive(address: string): Promise<Report> {
    return computeReport({ apiKey: this.options.apiKey, policy: this.options.policy, address, maxLookups: this.options.maxLookups });
  }
}

/** Values an address and checks it against a policy, with fresh data. Nothing is cached. */
export async function computeReport(input: { apiKey: string; policy: Policy; address: string; maxLookups?: number }): Promise<Report> {
  const { policy } = input;
  const client = new CoingeckoClient({ apiKey: input.apiKey });
  const valuation = await valueTreasury(client, input.address, {
    exit: { ...DEFAULT_EXIT_OPTIONS, horizonDays: policy.horizonDays },
    maxLookups: input.maxLookups ?? 25,
  });
  return { valuation, check: checkPolicy(valuation, policy), policy, evidence: client.evidence };
}

/** Simple per-key limiter: at most `limit` events per `windowMs`. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) this.hits.clear();
    return true;
  }
}
