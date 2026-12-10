// Checks a valued treasury against a policy. Pure functions: same inputs, same answer.
// The language model never does this arithmetic.
import type { TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";
import { runwayMonths } from "../valuation/treasury.js";
import type { Policy } from "./policy.js";

export type RuleId = "min_runway_months" | "min_stablecoin_runway_months" | "max_single_asset_share" | "max_unsellable_share" | "stablecoin_peg_band";

export interface RuleResult {
  rule: RuleId;
  passed: boolean;
  /** The measured value. */
  actual: number;
  /** The policy's limit. */
  limit: number;
  /** One plain sentence saying what was measured. */
  summary: string;
  /** Symbol of the asset the result is about, when it concerns one asset. */
  asset?: string;
  /** Evidence ids behind the measured value. */
  sources: string[];
}

export interface PolicyCheck {
  policyName: string;
  passed: boolean;
  results: RuleResult[];
  /** Runway counted on paper, shown next to the exit-value runway for contrast. */
  paperRunwayMonths: number;
  exitRunwayMonths: number;
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const months = (n: number) => (Number.isFinite(n) ? `${n.toFixed(1)} months` : "unlimited");
const allSources = (holdings: ValuedHolding[]) => [...new Set(holdings.flatMap((h) => h.sources))];

export function checkPolicy(valuation: TreasuryValuation, policy: Policy): PolicyCheck {
  const results: RuleResult[] = [];
  const { rules } = policy;
  const paperRunwayMonths = runwayMonths(valuation.paperUsd, policy.monthlyBurnUsd);
  const exitRunwayMonths = runwayMonths(valuation.exitUsd, policy.monthlyBurnUsd);

  if (rules.minRunwayMonths !== undefined) {
    results.push({
      rule: "min_runway_months",
      passed: exitRunwayMonths >= rules.minRunwayMonths,
      actual: exitRunwayMonths,
      limit: rules.minRunwayMonths,
      summary: `Runway at exit value is ${months(exitRunwayMonths)} (on paper: ${months(paperRunwayMonths)}); the policy asks for at least ${rules.minRunwayMonths}.`,
      sources: allSources(valuation.holdings),
    });
  }

  if (rules.minStablecoinRunwayMonths !== undefined) {
    const stableMonths = runwayMonths(valuation.stablecoinUsd, policy.monthlyBurnUsd);
    results.push({
      rule: "min_stablecoin_runway_months",
      passed: stableMonths >= rules.minStablecoinRunwayMonths,
      actual: stableMonths,
      limit: rules.minStablecoinRunwayMonths,
      summary: `Stablecoins cover ${months(stableMonths)} of spending; the policy asks for at least ${rules.minStablecoinRunwayMonths}.`,
      sources: allSources(valuation.holdings.filter((h) => h.kind === "stablecoin")),
    });
  }

  if (rules.maxSingleAssetShare !== undefined && valuation.paperUsd > 0) {
    const largest = valuation.holdings
      .filter((h) => h.kind !== "stablecoin")
      .sort((a, b) => b.paperUsd - a.paperUsd)[0];
    if (largest) {
      const share = largest.paperUsd / valuation.paperUsd;
      results.push({
        rule: "max_single_asset_share",
        passed: share <= rules.maxSingleAssetShare,
        actual: share,
        limit: rules.maxSingleAssetShare,
        summary: `${largest.holding.symbol} is ${percent(share)} of the treasury's paper value; the policy allows at most ${percent(rules.maxSingleAssetShare)} in one asset.`,
        asset: largest.holding.symbol,
        sources: largest.sources,
      });
    }
  }

  if (rules.maxUnsellableShare !== undefined && valuation.paperUsd > 0) {
    const share = 1 - valuation.exitUsd / valuation.paperUsd;
    results.push({
      rule: "max_unsellable_share",
      passed: share <= rules.maxUnsellableShare,
      actual: share,
      limit: rules.maxUnsellableShare,
      summary: `${percent(share)} of the paper value could not be sold within ${valuation.options.horizonDays} days; the policy allows at most ${percent(rules.maxUnsellableShare)}.`,
      sources: allSources(valuation.holdings),
    });
  }

  if (rules.stablecoinPegBand !== undefined) {
    for (const holding of valuation.holdings) {
      if (holding.kind !== "stablecoin" || holding.holding.priceUsd === null) continue;
      const drift = Math.abs(holding.holding.priceUsd - 1);
      results.push({
        rule: "stablecoin_peg_band",
        passed: drift <= rules.stablecoinPegBand,
        actual: drift,
        limit: rules.stablecoinPegBand,
        summary: `${holding.holding.symbol} is priced at $${holding.holding.priceUsd.toFixed(4)}, ${percent(drift)} from $1; the policy allows ${percent(rules.stablecoinPegBand)}.`,
        asset: holding.holding.symbol,
        sources: holding.sources,
      });
    }
  }

  return {
    policyName: policy.name,
    passed: results.every((r) => r.passed),
    results,
    paperRunwayMonths,
    exitRunwayMonths,
  };
}
