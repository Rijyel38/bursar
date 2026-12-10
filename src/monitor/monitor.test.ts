import { test } from "node:test";
import assert from "node:assert/strict";
import type { PolicyCheck, RuleResult } from "../policy/check.js";
import { parsePolicy } from "../policy/policy.js";
import type { Report } from "../server/report-service.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import { Monitor, type MonitorEvent } from "./monitor.js";
import { Store } from "./store.js";

const VAULT = "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
const policy = parsePolicy("monthly_burn_usd: 10\nrules:\n  min_runway_months: 12\n");

const runway = (months: number): RuleResult => ({
  rule: "min_runway_months",
  passed: months >= 12,
  actual: months,
  limit: 12,
  summary: `Runway at exit value is ${months} months; the policy asks for at least 12.`,
  sources: ["c1"],
});

const peg = (drift: number): RuleResult => ({
  rule: "stablecoin_peg_band",
  passed: drift <= 0.005,
  actual: drift,
  limit: 0.005,
  summary: "USDC is off its peg.",
  asset: "USDC",
  sources: ["c1"],
});

function report(results: RuleResult[]): Report {
  const check: PolicyCheck = {
    policyName: policy.name,
    passed: results.every((r) => r.passed),
    results,
    paperRunwayMonths: 20,
    exitRunwayMonths: 5,
  };
  return {
    valuation: { address: VAULT, valuedAt: "t", holdings: [], paperUsd: 200, exitUsd: 50, stablecoinUsd: 10, notAssessedUsd: 0, options: DEFAULT_EXIT_OPTIONS },
    check,
    policy,
    evidence: [],
  };
}

/** A monitor fed a script of results, one per check. An Error in the script is a failed fetch. */
function scripted(script: (RuleResult[] | Error)[], settings: { confirmAfter?: number; resolveAfter?: number } = {}) {
  const store = new Store(":memory:");
  const events: MonitorEvent[] = [];
  let step = 0;
  const monitor = new Monitor({
    address: VAULT,
    store,
    ...settings,
    compute: async () => {
      const next = script[step++];
      if (!next) throw new Error("script ended");
      if (next instanceof Error) throw next;
      return report(next);
    },
    onEvent: (event) => void events.push(event),
    now: () => new Date(Date.UTC(2026, 11, 10, 0, step)),
  });
  return { monitor, store, events };
}

test("one failing check is watched; the second in a row confirms the breach once", async () => {
  const { monitor, store, events } = scripted([[runway(5)], [runway(5)], [runway(4)]]);
  await monitor.tick();
  assert.equal(events.length, 0);
  assert.equal(store.openBreaches(VAULT)[0]?.status, "watching");

  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed"]);

  await monitor.tick();
  assert.equal(events.length, 1, "a confirmed breach is not announced again");
  const breach = store.openBreaches(VAULT)[0];
  assert.equal(breach?.failures, 3);
  assert.equal(breach?.actual, 4, "the breach carries the latest measurement");
});

test("a single odd reading that passes again raises nothing", async () => {
  const { monitor, store, events } = scripted([[runway(5)], [runway(14)], [runway(14)]]);
  for (let i = 0; i < 3; i++) await monitor.tick();
  assert.equal(events.length, 0);
  assert.equal(store.openBreaches(VAULT).length, 0);
});

test("a confirmed breach resolves only after passing twice in a row", async () => {
  const { monitor, store, events } = scripted([[runway(5)], [runway(5)], [runway(14)], [runway(5)], [runway(14)], [runway(14)]]);
  for (let i = 0; i < 4; i++) await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed"], "one pass in between does not resolve or re-announce");
  await monitor.tick();
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed", "breach-resolved"]);
  assert.equal(store.openBreaches(VAULT).length, 0);
});

test("a failed data fetch is recorded and changes no breach", async () => {
  const { monitor, store, events } = scripted([[runway(5)], new Error("Coingecko 502"), [runway(5)]]);
  await monitor.tick();
  const failed = await monitor.tick();
  assert.equal(failed.ok, false);
  assert.equal(store.openBreaches(VAULT)[0]?.failures, 1);
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed"]);
  const checks = store.recentChecks(VAULT);
  assert.equal(checks.length, 3);
  assert.equal(checks[1]?.error, "Coingecko 502");
});

test("rules about different assets are separate breaches", async () => {
  const { monitor, store, events } = scripted([[runway(5), peg(0.02)], [runway(5), peg(0.001)]]);
  await monitor.tick();
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.breach.key), ["min_runway_months"]);
  assert.deepEqual(store.openBreaches(VAULT).map((b) => b.key), ["min_runway_months"]);
});

test("the decision log records what was seen, with its sources", async () => {
  const { monitor, store } = scripted([[runway(5)], [runway(5)]]);
  await monitor.tick();
  await monitor.tick();
  const log = store.recentLog(VAULT);
  assert.deepEqual(log.map((l) => l.kind), ["breach-confirmed", "breach-seen"]);
  assert.deepEqual((log[0]?.data as { sources: string[] }).sources, ["c1"]);
});

test("a handler that throws does not stop the monitor", async () => {
  const store = new Store(":memory:");
  const monitor = new Monitor({
    address: VAULT,
    store,
    confirmAfter: 1,
    compute: async () => report([runway(5)]),
    onEvent: () => {
      throw new Error("telegram down");
    },
  });
  const result = await monitor.tick();
  assert.equal(result.ok, true);
  assert.match(store.recentLog(VAULT)[0]?.message ?? "", /telegram down/);
});

test("two failing checks seconds apart are one observation, not two", async () => {
  // After a restart the live service once ran two checks 23 seconds apart.
  const store = new Store(":memory:");
  const events: MonitorEvent[] = [];
  let clock = Date.UTC(2026, 11, 10, 7, 34, 11);
  const monitor = new Monitor({
    address: VAULT,
    store,
    minGapMs: 150_000,
    compute: async () => report([runway(5)]),
    onEvent: (event) => void events.push(event),
    now: () => new Date(clock),
  });
  await monitor.tick();
  clock += 23_000;
  await monitor.tick();
  assert.equal(events.length, 0, "not confirmed on a check 23 seconds later");
  assert.equal(store.openBreaches(VAULT)[0]?.failures, 1);
  clock += 300_000;
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed"]);
});

test("a confirmed breach does not resolve on two passing checks seconds apart", async () => {
  const store = new Store(":memory:");
  const events: MonitorEvent[] = [];
  let clock = Date.UTC(2026, 11, 10, 7, 0, 0);
  let months = 5;
  const monitor = new Monitor({
    address: VAULT,
    store,
    minGapMs: 150_000,
    compute: async () => report([runway(months)]),
    onEvent: (event) => void events.push(event),
    now: () => new Date(clock),
  });
  await monitor.tick();
  clock += 300_000;
  await monitor.tick();
  months = 14;
  clock += 300_000;
  await monitor.tick();
  clock += 10_000;
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed"], "still open after two passes 10 seconds apart");
  clock += 300_000;
  await monitor.tick();
  assert.deepEqual(events.map((e) => e.type), ["breach-confirmed", "breach-resolved"]);
});
