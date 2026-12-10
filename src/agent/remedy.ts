// What could be sold to bring a treasury back inside its policy, and what each sale
// would leave behind. All arithmetic is here, in code: the language model chooses among
// these options and explains them, but never computes them.
import { checkPolicy } from "../policy/check.js";
import type { Report } from "../server/report-service.js";
import { WRAPPED_SOL_MINT } from "../coingecko/onchain.js";
import { estimateExit } from "../valuation/exit.js";
import type { TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";

export interface RemedyLimits {
  /** Largest share of a sale's market value that may be lost to price impact (0.02 = 2%). */
  maxPriceImpact: number;
  /** SOL always left in the vault to pay for transactions and accounts. */
  solReserve: number;
  /** Raise this much more than the bare shortfall, so a small price move does not reopen the breach. */
  buffer: number;
}

// The buffer was 10% until the first live run, where swap costs ate about a tenth of it
// and the treasury landed at 2.03 months against a minimum of 2.
export const DEFAULT_LIMITS: RemedyLimits = { maxPriceImpact: 0.02, solReserve: 0.02, buffer: 0.2 };

export interface SaleOutcome {
  mint: string;
  symbol: string;
  /** Tokens sold. */
  sellAmount: number;
  /** Market value of what is sold. */
  sellPaperUsd: number;
  /** Stablecoins the sale is estimated to return. */
  proceedsUsd: number;
  /** Share of the market value lost to price impact, 0 to 1. */
  priceImpact: number;
  /** Share of the holding that is sold, 0 to 1. */
  shareOfHolding: number;
  /** False when the sale breaks a limit or cannot be done; `problems` says why. */
  allowed: boolean;
  problems: string[];
  /** The treasury after the sale, checked against the same policy. */
  after: {
    stablecoinUsd: number;
    exitUsd: number;
    stablecoinRunwayMonths: number;
    exitRunwayMonths: number;
    policyPassed: boolean;
    failedRules: string[];
  };
  /** Evidence ids behind the numbers. */
  sources: string[];
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

const sellable = (row: ValuedHolding) => row.kind === "token" && row.paperUsd > 0 && (row.holding.priceUsd ?? 0) > 0;

/** Estimated stablecoin proceeds of selling `sellPaperUsd` of market value from this holding. */
function proceeds(row: ValuedHolding, sellPaperUsd: number, report: Report): number {
  return estimateExit(sellPaperUsd, row.exitPools ?? [], report.valuation.options).exitUsd;
}

/** The most of a holding's market value that may be sold: all of it, less the SOL kept for fees. */
function maxSellPaperUsd(row: ValuedHolding, limits: RemedyLimits): number {
  if (row.holding.mint !== WRAPPED_SOL_MINT) return row.paperUsd;
  return Math.max(0, row.paperUsd - limits.solReserve * (row.holding.priceUsd ?? 0));
}

/** Prices one sale and re-checks the policy on the treasury it would leave. */
export function simulateSale(report: Report, mint: string, sellPaperUsd: number, limits: RemedyLimits = DEFAULT_LIMITS): SaleOutcome {
  const row = report.valuation.holdings.find((h) => h.holding.mint === mint && sellable(h));
  if (!row) throw new Error("That asset is not a sellable holding of this treasury.");
  const problems: string[] = [];
  const cap = maxSellPaperUsd(row, limits);
  if (sellPaperUsd > cap + 1e-9) {
    problems.push(
      row.holding.mint === WRAPPED_SOL_MINT
        ? `Only ${usd(cap)} of SOL can be sold: ${limits.solReserve} SOL stays in the vault for fees.`
        : `The treasury holds only ${usd(cap)} of ${row.holding.symbol}.`,
    );
  }
  const sold = Math.max(0, Math.min(sellPaperUsd, row.paperUsd));
  const got = proceeds(row, sold, report);
  const priceImpact = sold > 0 ? 1 - got / sold : 0;
  if (sold <= 0) problems.push("The amount to sell must be above zero.");
  if (priceImpact > limits.maxPriceImpact) {
    problems.push(
      `Selling ${usd(sold)} of ${row.holding.symbol} would return about ${usd(got)}: ${percent(priceImpact)} lost to price impact, above the ${percent(limits.maxPriceImpact)} limit.`,
    );
  }

  // The treasury after the sale. Selling part of a holding uses up that part of its exit value.
  const remainingPaper = row.paperUsd - sold;
  const remainingExit = Math.max(0, Math.min(remainingPaper, row.exitUsd - got));
  const holdings: ValuedHolding[] = report.valuation.holdings.map((h) =>
    h === row ? { ...h, paperUsd: remainingPaper, exitUsd: remainingExit } : h,
  );
  const stable = holdings.find((h) => h.kind === "stablecoin");
  if (stable) {
    holdings[holdings.indexOf(stable)] = { ...stable, paperUsd: stable.paperUsd + got, exitUsd: stable.exitUsd + got };
  } else {
    holdings.push({
      holding: { ...row.holding, mint: "stablecoin", symbol: "USDC", name: "USD Coin", isNative: false, balance: got, priceUsd: 1, valueUsd: got },
      kind: "stablecoin", paperUsd: got, exitUsd: got, estimate: null, poolsCounted: 0, poolsIgnored: 0, priceSource: "wallet", sources: [],
    });
  }
  const sum = (pick: (h: ValuedHolding) => number) => holdings.reduce((total, h) => total + pick(h), 0);
  const afterValuation: TreasuryValuation = {
    ...report.valuation,
    holdings,
    paperUsd: sum((h) => h.paperUsd),
    exitUsd: sum((h) => h.exitUsd),
    stablecoinUsd: sum((h) => (h.kind === "stablecoin" ? h.paperUsd : 0)),
  };
  const afterCheck = checkPolicy(afterValuation, report.policy);
  const burn = report.policy.monthlyBurnUsd;

  return {
    mint,
    symbol: row.holding.symbol,
    sellAmount: sold / (row.holding.priceUsd as number),
    sellPaperUsd: sold,
    proceedsUsd: got,
    priceImpact,
    shareOfHolding: sold / row.paperUsd,
    allowed: problems.length === 0,
    problems,
    after: {
      stablecoinUsd: afterValuation.stablecoinUsd,
      exitUsd: afterValuation.exitUsd,
      stablecoinRunwayMonths: burn > 0 ? afterValuation.stablecoinUsd / burn : Infinity,
      exitRunwayMonths: afterCheck.exitRunwayMonths,
      policyPassed: afterCheck.passed,
      failedRules: afterCheck.results.filter((r) => !r.passed).map((r) => r.rule),
    },
    sources: row.sources,
  };
}

/** Stablecoins missing against the policy's stablecoin-runway rule. Zero when the rule holds or is not set. */
export function stablecoinShortfallUsd(report: Report): number {
  const minimum = report.policy.rules.minStablecoinRunwayMonths;
  if (minimum === undefined) return 0;
  return Math.max(0, minimum * report.policy.monthlyBurnUsd - report.valuation.stablecoinUsd);
}

export interface RemedyOptions {
  shortfallUsd: number;
  /** The shortfall plus the buffer: what a sale should raise. */
  targetUsd: number;
  /** One sized sale per sellable holding, best first: allowed ones, then by least price impact. */
  options: SaleOutcome[];
}

/**
 * For each sellable holding, the sale that would raise the target in stablecoins, or
 * the whole (sellable part of the) holding when even that falls short.
 */
export function remedyOptions(report: Report, limits: RemedyLimits = DEFAULT_LIMITS): RemedyOptions {
  const shortfallUsd = stablecoinShortfallUsd(report);
  const targetUsd = shortfallUsd * (1 + limits.buffer);
  if (shortfallUsd <= 0) return { shortfallUsd: 0, targetUsd: 0, options: [] };

  const options = report.valuation.holdings.filter(sellable).map((row) => {
    const cap = maxSellPaperUsd(row, limits);
    let size = cap;
    if (proceeds(row, cap, report) >= targetUsd) {
      // Proceeds rise with the amount sold, so the right size is found by halving the range.
      let low = 0;
      let high = cap;
      for (let i = 0; i < 60; i++) {
        const mid = (low + high) / 2;
        if (proceeds(row, mid, report) >= targetUsd) high = mid;
        else low = mid;
      }
      size = high;
    }
    const outcome = simulateSale(report, row.holding.mint, size, limits);
    if (outcome.proceedsUsd < targetUsd - 1e-6) {
      outcome.allowed = false;
      outcome.problems.push(
        `Selling all that can be sold of ${row.holding.symbol} would return about ${usd(outcome.proceedsUsd)}, short of the ${usd(targetUsd)} needed.`,
      );
    }
    return outcome;
  });

  options.sort((a, b) => Number(b.allowed) - Number(a.allowed) || a.priceImpact - b.priceImpact);
  return { shortfallUsd, targetUsd, options };
}
