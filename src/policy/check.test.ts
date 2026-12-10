import { test } from "node:test";
import assert from "node:assert/strict";
import type { Holding } from "../coingecko/onchain.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import type { HoldingKind, TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";
import { checkPolicy } from "./check.js";
import { parsePolicy } from "./policy.js";

function holding(symbol: string, kind: HoldingKind, paperUsd: number, exitUsd: number, priceUsd = 1): ValuedHolding {
  const h: Holding = {
    mint: `${symbol}-mint`,
    symbol,
    name: symbol,
    isNative: false,
    coingeckoCoinId: null,
    balance: paperUsd / priceUsd,
    priceUsd,
    valueUsd: paperUsd,
    change24hPercent: 0,
    source: "c1",
  };
  return { holding: h, kind, paperUsd, exitUsd, estimate: null, poolsCounted: 0, poolsIgnored: 0, priceSource: "wallet", sources: ["c1"] };
}

function valuation(holdings: ValuedHolding[]): TreasuryValuation {
  const sum = (pick: (v: ValuedHolding) => number) => holdings.reduce((t, v) => t + pick(v), 0);
  return {
    address: "vault",
    valuedAt: "2026-12-10T00:00:00.000Z",
    holdings,
    paperUsd: sum((v) => v.paperUsd),
    exitUsd: sum((v) => v.exitUsd),
    stablecoinUsd: sum((v) => (v.kind === "stablecoin" ? v.paperUsd : 0)),
    notAssessedUsd: 0,
    options: DEFAULT_EXIT_OPTIONS,
  };
}

const policy = parsePolicy(`
name: Demo policy
monthly_burn_usd: 10
horizon_days: 30
rules:
  min_runway_months: 12
  max_single_asset_share: 0.5
  max_unsellable_share: 0.3
  stablecoin_peg_band: 0.005
`);

test("the demo situation: paper runway passes, exit-value runway fails", () => {
  // $20 of cash, $20 of SOL, and a thin token worth $1,000 on paper but $4 at exit.
  const check = checkPolicy(
    valuation([holding("USDC", "stablecoin", 20, 20), holding("SOL", "token", 20, 20, 60), holding("TEST", "token", 1000, 4, 0.01)]),
    policy,
  );
  const runway = check.results.find((r) => r.rule === "min_runway_months");
  assert.ok(runway);
  assert.equal(runway.passed, false);
  assert.ok(check.paperRunwayMonths > 100, "on paper the treasury looks safe");
  assert.ok(check.exitRunwayMonths < 5, "at exit value it is not");
  assert.equal(check.passed, false);
});

test("the thin token also trips the single-asset and unsellable-share rules", () => {
  const check = checkPolicy(
    valuation([holding("USDC", "stablecoin", 20, 20), holding("TEST", "token", 1000, 4, 0.01)]),
    policy,
  );
  const single = check.results.find((r) => r.rule === "max_single_asset_share");
  const unsellable = check.results.find((r) => r.rule === "max_unsellable_share");
  assert.equal(single?.passed, false);
  assert.equal(single?.asset, "TEST");
  assert.equal(unsellable?.passed, false);
});

test("a healthy treasury passes every rule", () => {
  const check = checkPolicy(
    valuation([holding("USDC", "stablecoin", 150, 150), holding("SOL", "token", 100, 100, 60)]),
    policy,
  );
  assert.equal(check.passed, true);
  assert.equal(check.results.length, 4);
});

test("a stablecoin off its peg fails the peg rule and names the coin", () => {
  const check = checkPolicy(valuation([holding("USDC", "stablecoin", 194, 194, 0.97)]), policy);
  const peg = check.results.find((r) => r.rule === "stablecoin_peg_band");
  assert.equal(peg?.passed, false);
  assert.equal(peg?.asset, "USDC");
});

test("only the rules written in the policy are checked", () => {
  const onlyRunway = parsePolicy("monthly_burn_usd: 10\nrules:\n  min_runway_months: 1\n");
  const check = checkPolicy(valuation([holding("USDC", "stablecoin", 100, 100)]), onlyRunway);
  assert.deepEqual(check.results.map((r) => r.rule), ["min_runway_months"]);
});

test("a policy with a mistake is rejected with a readable message", () => {
  assert.throws(() => parsePolicy("monthly_burn_usd: ten"), /monthly_burn_usd/);
  assert.throws(() => parsePolicy("monthly_burn_usd: 10\nrules:\n  max_single_asset_share: 4\n"), /max_single_asset_share/);
  assert.throws(() => parsePolicy("monthly_burn_usd: 10\nrules:\n  min_runwy_months: 4\n"), /unknown rule/);
});

test("the stablecoin runway rule counts only stablecoins", () => {
  const policy = parsePolicy("monthly_burn_usd: 10\nrules:\n  min_stablecoin_runway_months: 3\n");
  const short = checkPolicy(valuation([holding("USDC", "stablecoin", 20, 20), holding("SOL", "token", 500, 500)]), policy);
  assert.equal(short.passed, false);
  assert.equal(short.results[0]?.actual, 2);
  const enough = checkPolicy(valuation([holding("USDC", "stablecoin", 30, 30)]), policy);
  assert.equal(enough.passed, true);
});
