// Values a treasury two ways: on paper, and at exit value.
import { CoingeckoClient } from "../coingecko/client.js";
import { addComposition, getTokenPools, getWalletHoldings, type Holding } from "../coingecko/onchain.js";
import {
  DEFAULT_EXIT_OPTIONS,
  estimateExit,
  poolKind,
  STABLECOIN_MINTS,
  TRUSTED_COUNTER_MINTS,
  type ExitEstimate,
  type ExitOptions,
  type ExitPool,
} from "./exit.js";

export type HoldingKind = "stablecoin" | "token" | "unpriced" | "dust" | "not-assessed";

export interface ValuedHolding {
  holding: Holding;
  kind: HoldingKind;
  paperUsd: number;
  exitUsd: number;
  estimate: ExitEstimate | null;
  /** Pools that counted toward the exit value, and how many were left out. */
  poolsCounted: number;
  poolsIgnored: number;
  /** Evidence ids behind this row. */
  sources: string[];
}

export interface TreasuryValuation {
  address: string;
  valuedAt: string;
  holdings: ValuedHolding[];
  paperUsd: number;
  exitUsd: number;
  stablecoinUsd: number;
  /** Paper value of holdings that were not looked up (over the lookup limit). Their exit value is unknown, and counted as zero. */
  notAssessedUsd: number;
  options: ExitOptions;
}

export interface ValuationSettings {
  exit?: ExitOptions;
  /** Holdings worth less than this on paper are not looked up. */
  dustUsd?: number;
  /** Only this many of the largest holdings get a pool lookup, to bound API use. */
  maxLookups?: number;
}

export async function valueTreasury(
  client: CoingeckoClient,
  address: string,
  settings: ValuationSettings = {},
): Promise<TreasuryValuation> {
  const options = settings.exit ?? DEFAULT_EXIT_OPTIONS;
  const dustUsd = settings.dustUsd ?? 1;
  const maxLookups = settings.maxLookups ?? 40;

  const holdings = (await getWalletHoldings(client, address)).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  const valued: ValuedHolding[] = [];
  let lookups = 0;

  for (const holding of holdings) {
    const paperUsd = holding.valueUsd ?? 0;
    const base = { holding, paperUsd, estimate: null, poolsCounted: 0, poolsIgnored: 0, sources: [holding.source] };

    if (holding.valueUsd === null) {
      valued.push({ ...base, kind: "unpriced", exitUsd: 0 });
      continue;
    }
    if (STABLECOIN_MINTS.has(holding.mint)) {
      valued.push({ ...base, kind: "stablecoin", exitUsd: paperUsd });
      continue;
    }
    if (paperUsd < dustUsd) {
      valued.push({ ...base, kind: "dust", exitUsd: 0 });
      continue;
    }
    if (lookups >= maxLookups) {
      valued.push({ ...base, kind: "not-assessed", exitUsd: 0 });
      continue;
    }

    lookups++;
    const allPools = await getTokenPools(client, holding.mint);
    // Only pools where the seller would receive a sound asset count.
    const trusted = allPools.filter((p) => TRUSTED_COUNTER_MINTS.has(p.counter.mint) && p.counter.mint !== holding.mint);
    const withComposition = await addComposition(client, trusted);

    const exitPools: ExitPool[] = [];
    for (const pool of withComposition) {
      const kind = poolKind(pool.dexId);
      if (kind === "constant-product" && (pool.ownLiquidityUsd === null || pool.counterLiquidityUsd === null)) continue;
      exitPools.push({
        kind,
        ownLiquidityUsd: pool.ownLiquidityUsd ?? 0,
        counterLiquidityUsd: pool.counterLiquidityUsd ?? 0,
        volume24hUsd: pool.volume24hUsd,
      });
    }

    const estimate = estimateExit(paperUsd, exitPools, options);
    valued.push({
      holding,
      kind: "token",
      paperUsd,
      exitUsd: estimate.exitUsd,
      estimate,
      poolsCounted: exitPools.length,
      poolsIgnored: allPools.length - exitPools.length,
      sources: [...new Set([holding.source, ...withComposition.flatMap((p) => p.sources)])],
    });
  }

  const sum = (pick: (v: ValuedHolding) => number) => valued.reduce((total, v) => total + pick(v), 0);
  return {
    address,
    valuedAt: new Date().toISOString(),
    holdings: valued,
    paperUsd: sum((v) => v.paperUsd),
    exitUsd: sum((v) => v.exitUsd),
    stablecoinUsd: sum((v) => (v.kind === "stablecoin" ? v.paperUsd : 0)),
    notAssessedUsd: sum((v) => (v.kind === "not-assessed" ? v.paperUsd : 0)),
    options,
  };
}

/** Months the treasury can keep spending `monthlyBurnUsd`, counting `availableUsd`. */
export function runwayMonths(availableUsd: number, monthlyBurnUsd: number): number {
  if (monthlyBurnUsd <= 0) return Infinity;
  return availableUsd / monthlyBurnUsd;
}
