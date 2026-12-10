import { test } from "node:test";
import assert from "node:assert/strict";
import type { Holding } from "../coingecko/onchain.js";
import { WRAPPED_SOL_MINT } from "../coingecko/onchain.js";
import { checkPolicy } from "../policy/check.js";
import { parsePolicy } from "../policy/policy.js";
import type { Report } from "../server/report-service.js";
import { DEFAULT_EXIT_OPTIONS, estimateExit, type ExitPool } from "../valuation/exit.js";
import type { TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";
import { remedyOptions, simulateSale, stablecoinShortfallUsd } from "./remedy.js";

const THIN = "JDjEMAZy2c7UfaBqjfwAE9Lm1MSzNZpU96jvKqPVuMdb";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// A deep SOL market: concentrated pools with far more volume than the treasury holds.
const deep: ExitPool[] = [{ kind: "concentrated", ownLiquidityUsd: 0, counterLiquidityUsd: 0, volume24hUsd: 50_000_000 }];
// The thin token: one small constant-product pool, $8 of token against $8 of SOL.
const thin: ExitPool[] = [{ kind: "constant-product", ownLiquidityUsd: 8, counterLiquidityUsd: 8, volume24hUsd: 15 }];

function row(mint: string, symbol: string, kind: ValuedHolding["kind"], balance: number, priceUsd: number, pools: ExitPool[] = []): ValuedHolding {
  const paperUsd = balance * priceUsd;
  const holding: Holding = {
    mint, symbol, name: symbol, isNative: mint === WRAPPED_SOL_MINT, coingeckoCoinId: null,
    balance, priceUsd, valueUsd: paperUsd, change24hPercent: 0, source: "c1",
  };
  const estimate = kind === "token" ? estimateExit(paperUsd, pools, DEFAULT_EXIT_OPTIONS) : null;
  return {
    holding, kind, paperUsd, exitUsd: estimate ? estimate.exitUsd : paperUsd, estimate, exitPools: pools,
    poolsCounted: pools.length, poolsIgnored: 0, priceSource: "wallet", sources: [`src-${symbol}`],
  };
}

/** The demo treasury after an invoice was paid in USDC: SOL, a little USDC, and the thin token. */
function treasury(usdc: number, sol = 0.5, policyYaml = "monthly_burn_usd: 1\nrules:\n  min_runway_months: 12\n  min_stablecoin_runway_months: 2\n"): Report {
  const holdings = [
    row(WRAPPED_SOL_MINT, "SOL", "token", sol, 60, deep),
    row(USDC, "USDC", "stablecoin", usdc, 1),
    row(THIN, "DONOTBUY", "token", 200_000_000, 0.0000009, thin),
  ];
  const sum = (pick: (h: ValuedHolding) => number) => holdings.reduce((t, h) => t + pick(h), 0);
  const policy = parsePolicy(policyYaml);
  const valuation: TreasuryValuation = {
    address: "vault", valuedAt: "t", holdings, paperUsd: sum((h) => h.paperUsd), exitUsd: sum((h) => h.exitUsd),
    stablecoinUsd: usdc, notAssessedUsd: 0, options: DEFAULT_EXIT_OPTIONS,
  };
  return { valuation, check: checkPolicy(valuation, policy), policy, evidence: [] };
}

test("the shortfall is what the stablecoin rule is missing, and zero when it holds", () => {
  assert.ok(Math.abs(stablecoinShortfallUsd(treasury(0.6)) - 1.4) < 1e-9);
  assert.equal(stablecoinShortfallUsd(treasury(5)), 0);
  assert.deepEqual(remedyOptions(treasury(5)).options, []);
});

test("the demo case: SOL is the allowed sale; the thin token is rejected on price impact", () => {
  const report = treasury(0.6);
  assert.equal(report.check.passed, false);
  const { targetUsd, options } = remedyOptions(report);
  assert.ok(Math.abs(targetUsd - 1.54) < 1e-9, "shortfall of $1.40 plus the 10% buffer");

  const [first, second] = options;
  assert.equal(first?.symbol, "SOL");
  assert.equal(first?.allowed, true);
  assert.ok(Math.abs((first?.proceedsUsd ?? 0) - 1.54) < 1e-6);
  assert.ok(Math.abs((first?.sellAmount ?? 0) - 1.54 / 60) < 1e-6);
  assert.equal(first?.after.policyPassed, true);
  assert.deepEqual(first?.sources, ["src-SOL"]);

  // The token is the largest holding on paper ($180), but raising $1.54 from an $8 pool moves the price far too much.
  assert.equal(second?.symbol, "DONOTBUY");
  assert.equal(second?.allowed, false);
  assert.ok((second?.priceImpact ?? 0) > 0.15);
  assert.match(second?.problems.join(" ") ?? "", /lost to price impact/);
});

test("a sale half the size is priced honestly: it leaves the policy broken", () => {
  const report = treasury(0.6);
  const full = remedyOptions(report).options[0];
  assert.ok(full);
  const half = simulateSale(report, WRAPPED_SOL_MINT, full.sellPaperUsd / 2);
  assert.equal(half.allowed, true, "half is a permitted sale");
  assert.equal(half.after.policyPassed, false, "but it does not fix the breach");
  assert.deepEqual(half.after.failedRules, ["min_stablecoin_runway_months"]);
  assert.ok(Math.abs(half.after.stablecoinRunwayMonths - 1.37) < 0.01);
});

test("when nothing within the limits can raise the amount, no option is allowed", () => {
  // Almost no SOL beyond the fee reserve, so only the thin token is left.
  const { options } = remedyOptions(treasury(0.6, 0.021));
  assert.ok(options.length === 2);
  assert.ok(options.every((o) => !o.allowed));
  assert.match(options.find((o) => o.symbol === "SOL")?.problems.join(" ") ?? "", /short of the \$1\.54 needed/);
});

test("SOL for fees is never sold", () => {
  const report = treasury(0.6, 0.05);
  const tooMuch = simulateSale(report, WRAPPED_SOL_MINT, 0.05 * 60);
  assert.equal(tooMuch.allowed, false);
  assert.match(tooMuch.problems.join(" "), /0\.02 SOL stays in the vault/);
});

test("selling the thin token cannot return more than its pool holds", () => {
  const report = treasury(0.6);
  const all = simulateSale(report, THIN, 180);
  assert.ok(all.proceedsUsd < 8);
  assert.ok(all.after.exitUsd <= report.valuation.exitUsd + 1e-9, "a sale never increases what the treasury could be sold for");
});

test("stablecoins and unknown assets cannot be chosen for sale", () => {
  const report = treasury(0.6);
  assert.throws(() => simulateSale(report, USDC, 1), /not a sellable holding/);
  assert.throws(() => simulateSale(report, "unknown", 1), /not a sellable holding/);
});
