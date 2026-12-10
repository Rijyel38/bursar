// Durable state for the monitor: every check, every breach, and a log of what Bursar
// decided and why. SQLite, so the service resumes where it stopped after a restart.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface CheckRow {
  id: number;
  address: string;
  at: string;
  ok: boolean;
  paperUsd: number | null;
  exitUsd: number | null;
  stablecoinUsd: number | null;
  passed: boolean | null;
  failedRules: string[];
  error: string | null;
}

export type BreachStatus = "watching" | "confirmed" | "resolved";

export interface BreachRow {
  id: number;
  address: string;
  /** Rule id, plus the asset when the rule is about one asset. */
  key: string;
  status: BreachStatus;
  openedAt: string;
  lastSeenAt: string;
  confirmedAt: string | null;
  resolvedAt: string | null;
  /** Failing checks in a row. */
  failures: number;
  /** Passing checks in a row since the last failure. */
  passes: number;
  summary: string;
  actual: number;
  limit: number;
}

export interface LogRow {
  id: number;
  at: string;
  address: string;
  kind: string;
  message: string;
  data: unknown;
}

/** One breach being worked on with the signers: the conversation and the proposal it led to. */
export interface CaseRow {
  id: number;
  address: string;
  breachKey: string;
  status: "open" | "closed";
  openedAt: string;
  updatedAt: string;
  /** The conversation with the model, exactly as sent and received. Only ever appended to. */
  messages: unknown[];
  /** The current draft or active proposal, if any. */
  proposal: unknown | null;
}

export class Store {
  private readonly db: DatabaseSync;

  /** Pass ":memory:" for tests. */
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        address TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL,
        paper_usd REAL, exit_usd REAL, stablecoin_usd REAL, passed INTEGER,
        failed_rules TEXT NOT NULL DEFAULT '[]', error TEXT
      );
      CREATE INDEX IF NOT EXISTS checks_by_address ON checks (address, id);
      CREATE TABLE IF NOT EXISTS breaches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        address TEXT NOT NULL, key TEXT NOT NULL, status TEXT NOT NULL,
        opened_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, confirmed_at TEXT, resolved_at TEXT,
        failures INTEGER NOT NULL, passes INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL, actual REAL NOT NULL, lim REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS breaches_open ON breaches (address, key, status);
      CREATE TABLE IF NOT EXISTS cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        address TEXT NOT NULL, breach_key TEXT NOT NULL, status TEXT NOT NULL,
        opened_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        messages TEXT NOT NULL DEFAULT '[]', proposal TEXT
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL, address TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, data TEXT
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // ---------- checks ----------

  addCheck(check: Omit<CheckRow, "id">): void {
    this.db
      .prepare(
        "INSERT INTO checks (address, at, ok, paper_usd, exit_usd, stablecoin_usd, passed, failed_rules, error) VALUES (?,?,?,?,?,?,?,?,?)",
      )
      .run(
        check.address,
        check.at,
        check.ok ? 1 : 0,
        check.paperUsd,
        check.exitUsd,
        check.stablecoinUsd,
        check.passed === null ? null : check.passed ? 1 : 0,
        JSON.stringify(check.failedRules),
        check.error,
      );
  }

  recentChecks(address: string, limit = 20): CheckRow[] {
    const rows = this.db.prepare("SELECT * FROM checks WHERE address = ? ORDER BY id DESC LIMIT ?").all(address, limit);
    return rows.map((r) => ({
      id: r.id as number,
      address: r.address as string,
      at: r.at as string,
      ok: r.ok === 1,
      paperUsd: r.paper_usd as number | null,
      exitUsd: r.exit_usd as number | null,
      stablecoinUsd: r.stablecoin_usd as number | null,
      passed: r.passed === null ? null : r.passed === 1,
      failedRules: JSON.parse(r.failed_rules as string) as string[],
      error: r.error as string | null,
    }));
  }

  /** Keeps the table small: the service runs for weeks. */
  pruneChecks(address: string, keep = 5000): void {
    this.db
      .prepare("DELETE FROM checks WHERE address = ? AND id <= (SELECT id FROM checks WHERE address = ? ORDER BY id DESC LIMIT 1 OFFSET ?)")
      .run(address, address, keep);
  }

  // ---------- breaches ----------

  private toBreach(r: Record<string, unknown>): BreachRow {
    return {
      id: r.id as number,
      address: r.address as string,
      key: r.key as string,
      status: r.status as BreachStatus,
      openedAt: r.opened_at as string,
      lastSeenAt: r.last_seen_at as string,
      confirmedAt: r.confirmed_at as string | null,
      resolvedAt: r.resolved_at as string | null,
      failures: r.failures as number,
      passes: r.passes as number,
      summary: r.summary as string,
      actual: r.actual as number,
      limit: r.lim as number,
    };
  }

  /** Breaches that are not resolved: being watched, or confirmed. */
  openBreaches(address: string): BreachRow[] {
    return this.db
      .prepare("SELECT * FROM breaches WHERE address = ? AND status != 'resolved' ORDER BY id")
      .all(address)
      .map((r) => this.toBreach(r));
  }

  recentBreaches(address: string, limit = 20): BreachRow[] {
    return this.db
      .prepare("SELECT * FROM breaches WHERE address = ? ORDER BY id DESC LIMIT ?")
      .all(address, limit)
      .map((r) => this.toBreach(r));
  }

  openBreach(breach: Pick<BreachRow, "address" | "key" | "summary" | "actual" | "limit"> & { at: string }): BreachRow {
    const result = this.db
      .prepare(
        "INSERT INTO breaches (address, key, status, opened_at, last_seen_at, failures, summary, actual, lim) VALUES (?,?,'watching',?,?,1,?,?,?)",
      )
      .run(breach.address, breach.key, breach.at, breach.at, breach.summary, breach.actual, breach.limit);
    return this.toBreach(this.db.prepare("SELECT * FROM breaches WHERE id = ?").get(result.lastInsertRowid) as Record<string, unknown>);
  }

  updateBreach(id: number, patch: Partial<Omit<BreachRow, "id" | "address" | "key" | "openedAt">>): void {
    const columns: Record<string, string> = {
      status: "status",
      lastSeenAt: "last_seen_at",
      confirmedAt: "confirmed_at",
      resolvedAt: "resolved_at",
      failures: "failures",
      passes: "passes",
      summary: "summary",
      actual: "actual",
      limit: "lim",
    };
    const entries = Object.entries(patch).filter(([key]) => key in columns);
    if (!entries.length) return;
    const sets = entries.map(([key]) => `${columns[key]} = ?`).join(", ");
    this.db.prepare(`UPDATE breaches SET ${sets} WHERE id = ?`).run(...entries.map(([, value]) => value as string | number | null), id);
  }

  // ---------- small settings that must survive a restart ----------

  getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row ? (row.value as string) : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  // ---------- cases ----------

  private toCase(r: Record<string, unknown>): CaseRow {
    return {
      id: r.id as number,
      address: r.address as string,
      breachKey: r.breach_key as string,
      status: r.status as CaseRow["status"],
      openedAt: r.opened_at as string,
      updatedAt: r.updated_at as string,
      messages: JSON.parse(r.messages as string) as unknown[],
      proposal: r.proposal ? (JSON.parse(r.proposal as string) as unknown) : null,
    };
  }

  /** The case being worked on for this treasury, if there is one. One at a time. */
  openCase(address: string): CaseRow | null {
    const row = this.db.prepare("SELECT * FROM cases WHERE address = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(address);
    return row ? this.toCase(row) : null;
  }

  /** The latest cases, newest first, open or closed. */
  recentCases(address: string, limit = 10): CaseRow[] {
    return this.db
      .prepare("SELECT * FROM cases WHERE address = ? ORDER BY id DESC LIMIT ?")
      .all(address, limit)
      .map((r) => this.toCase(r));
  }

  createCase(address: string, breachKey: string, at: string): CaseRow {
    const result = this.db
      .prepare("INSERT INTO cases (address, breach_key, status, opened_at, updated_at) VALUES (?,?,'open',?,?)")
      .run(address, breachKey, at, at);
    return this.toCase(this.db.prepare("SELECT * FROM cases WHERE id = ?").get(result.lastInsertRowid) as Record<string, unknown>);
  }

  saveCase(row: Pick<CaseRow, "id" | "status" | "messages" | "proposal">, at: string): void {
    this.db
      .prepare("UPDATE cases SET status = ?, messages = ?, proposal = ?, updated_at = ? WHERE id = ?")
      .run(row.status, JSON.stringify(row.messages), row.proposal === null ? null : JSON.stringify(row.proposal), at, row.id);
  }

  // ---------- decision log ----------

  addLog(entry: { at: string; address: string; kind: string; message: string; data?: unknown }): void {
    this.db
      .prepare("INSERT INTO log (at, address, kind, message, data) VALUES (?,?,?,?,?)")
      .run(entry.at, entry.address, entry.kind, entry.message, entry.data === undefined ? null : JSON.stringify(entry.data));
  }

  recentLog(address: string, limit = 50): LogRow[] {
    return this.db
      .prepare("SELECT * FROM log WHERE address = ? ORDER BY id DESC LIMIT ?")
      .all(address, limit)
      .map((r) => ({
        id: r.id as number,
        at: r.at as string,
        address: r.address as string,
        kind: r.kind as string,
        message: r.message as string,
        data: r.data ? (JSON.parse(r.data as string) as unknown) : null,
      }));
  }
}
