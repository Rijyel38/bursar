// Values a treasury: on paper, and at exit value.
import { CoingeckoClient, CoingeckoError } from "../coingecko/client.js";
import { getVenueVolumes } from "../coingecko/markets.js";
import { addComposition, getTokenPools, getWalletHoldings, type Holding, type TokenPool } from "../coingecko/onchain.js";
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

/**
 * A stablecoin within this distance of $1 is counted at $1. Its quoted price wobbles by a
 * fraction of a percent all day, and that noise must not move a treasury across a policy
 * line. Outside the band it is counted at its market price.
 */
export const STABLECOIN_FACE_VALUE_BAND = 0.01;

export interface ValuedHolding {
  holding: Holding;
  kind: HoldingKind;
  paperUsd: number;
  /**
   * What the holding could be sold for over the selling period: the larger of what the
   * onchain pools would return and, for a coin Coingecko lists, a share of its traded
   * volume across all venues.
   */
  exitUsd: number;
  /** What the onchain pools alone would return. This is what a multisig can do without an exchange account. */
  onchainExitUsd?: number;
  /** 24-hour volume across all venues, for a coin Coingecko lists. */
  venueVolume24hUsd?: number | null;
  estimate: ExitEstimate | null;
  /** The pools behind the onchain estimate, kept so a partial sale can be priced later. */
  exitPools?: ExitPool[];
  /** Pools that counted toward the exit value, and how many were left out. */
  poolsCounted: number;
  poolsIgnored: number;
  /**
   * Where the paper price came from. "pool" means Coingecko's wallet data had no price,
   * so Bursar used the price in the token's deepest trusted pool.
   */
  priceSource: "wallet" | "pool" | null;
  /** Evidence ids behind this row. */
  sources: string[];
}

export interface TreasuryValuation {
  address: string;
  valuedAt: string;
  holdings: ValuedHolding[];
  paperUsd: number;
  exitUsd: number;
  /** The part of the exit value that onchain pools alone would return. */
  onchainExitUsd?: number;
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
  /** Pool lookups running at the same time. */
  concurrency?: number;
}

/** Runs `work` over `items`, at most `limit` at a time, keeping the results in order. */
async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index] as T);
      }
    }),
  );
  return results;
}

/**
 * A token Coingecko's onchain data does not know answers 404. That means "no pools", not
 * "the report failed": otherwise one unindexed token, which anyone can send to any address,
 * would stop the whole valuation. Other errors still fail it, because guessing zero for a
 * holding we could not read would raise false alarms.
 */
async function poolsOrNone(client: CoingeckoClient, mint: string): Promise<{ all: TokenPool[]; trusted: TokenPool[] }> {
  let all: TokenPool[];
  try {
    all = await getTokenPools(client, mint);
  } catch (error) {
    if (error instanceof CoingeckoError && error.status === 404) return { all: [], trusted: [] };
    throw error;
  }
  // Only pools where the seller would receive a sound asset count.
  const candidates = all.filter((p) => TRUSTED_COUNTER_MINTS.has(p.counter.mint) && p.counter.mint !== mint);
  try {
    return { all, trusted: await addComposition(client, candidates) };
  } catch (error) {
    if (error instanceof CoingeckoError && error.status === 404) return { all, trusted: candidates };
    throw error;
  }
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

  // Decide what each holding needs before any lookup, so the lookups can run side by side.
  let lookups = 0;
  const plan = holdings.map((holding) => {
    if (STABLECOIN_MINTS.has(holding.mint) && holding.valueUsd !== null) return { holding, step: "stablecoin" as const };
    if (holding.valueUsd !== null && holding.valueUsd < dustUsd) return { holding, step: "dust" as const };
    if (lookups >= maxLookups) return { holding, step: "over-limit" as const };
    lookups++;
    return { holding, step: "lookup" as const };
  });

  // Listed coins trade on venues the pool data cannot see. One call covers them all.
  const venues = await getVenueVolumes(
    client,
    plan.filter((p) => p.step === "lookup" && p.holding.coingeckoCoinId).map((p) => p.holding.coingeckoCoinId as string),
  );

  const valued = await mapLimit(plan, settings.concurrency ?? 5, async ({ holding: listed, step }): Promise<ValuedHolding> => {
    let holding = listed;
    let priceSource: ValuedHolding["priceSource"] = holding.valueUsd === null ? null : "wallet";
    const row = () => ({
      holding,
      paperUsd: holding.valueUsd ?? 0,
      estimate: null,
      poolsCounted: 0,
      poolsIgnored: 0,
      priceSource,
      sources: [holding.source],
    });

    if (step === "stablecoin") {
      const price = holding.priceUsd ?? 1;
      const faceUsd = Math.abs(price - 1) <= STABLECOIN_FACE_VALUE_BAND ? holding.balance : (holding.valueUsd as number);
      return { ...row(), kind: "stablecoin", paperUsd: faceUsd, exitUsd: faceUsd, onchainExitUsd: faceUsd };
    }
    if (step === "dust") return { ...row(), kind: "dust", exitUsd: 0, onchainExitUsd: 0 };
    if (step === "over-limit") return { ...row(), kind: holding.valueUsd === null ? "unpriced" : "not-assessed", exitUsd: 0, onchainExitUsd: 0 };

    const { all: allPools, trusted: withComposition } = await poolsOrNone(client, holding.mint);
    const sources = [...new Set([holding.source, ...allPools.flatMap((p) => p.sources), ...withComposition.flatMap((p) => p.sources)])];

    if (holding.valueUsd === null) {
      // New or very thin tokens can be missing a price in the wallet data while their
      // pool already has one. Use the pool holding the most of the sound asset.
      const priced = withComposition
        .filter((p) => p.ownPriceUsd !== null && p.ownPriceUsd > 0)
        .sort((a, b) => (b.counterLiquidityUsd ?? 0) - (a.counterLiquidityUsd ?? 0))[0];
      if (!priced) return { ...row(), kind: "unpriced", exitUsd: 0, onchainExitUsd: 0, poolsIgnored: allPools.length, sources };
      const priceUsd = priced.ownPriceUsd as number;
      holding = { ...holding, priceUsd, valueUsd: holding.balance * priceUsd };
      priceSource = "pool";
      if ((holding.valueUsd as number) < dustUsd) return { ...row(), kind: "dust", exitUsd: 0, onchainExitUsd: 0, sources };
    }
    const paperUsd = holding.valueUsd as number;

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

    // A listed coin can also be sold where Coingecko sees it trade. Count the same share of
    // that volume as for a concentrated pool. The pools remain the floor.
    const venueVolume24hUsd = holding.coingeckoCoinId ? (venues.volumes.get(holding.coingeckoCoinId) ?? null) : null;
    const venueExitUsd = venueVolume24hUsd === null ? 0 : Math.min(paperUsd, venueVolume24hUsd * options.volumeShare * options.horizonDays);
    const exitUsd = Math.max(estimate.exitUsd, venueExitUsd);

    return {
      holding,
      kind: "token",
      paperUsd,
      exitUsd,
      onchainExitUsd: estimate.exitUsd,
      venueVolume24hUsd,
      estimate,
      exitPools,
      poolsCounted: exitPools.length,
      poolsIgnored: allPools.length - exitPools.length,
      priceSource,
      sources: venueVolume24hUsd === null ? sources : [...new Set([...sources, ...venues.sources])],
    };
  });

  const sum = (pick: (v: ValuedHolding) => number) => valued.reduce((total, v) => total + pick(v), 0);
  return {
    address,
    valuedAt: new Date().toISOString(),
    holdings: valued,
    paperUsd: sum((v) => v.paperUsd),
    exitUsd: sum((v) => v.exitUsd),
    onchainExitUsd: sum((v) => v.onchainExitUsd ?? v.exitUsd),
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
