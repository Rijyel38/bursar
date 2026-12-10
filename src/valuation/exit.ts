// Exit value: the dollars a holding could actually be sold for.
//
// THIS IS BURSAR'S OWN ESTIMATE. It is computed from Coingecko pool data; it is not a Coingecko field.
//
// Two methods, chosen by pool type:
//   - Constant-product pools: proceeds follow from the pool's balances (x * y = k).
//   - Concentrated-liquidity pools: the balance formula can be wrong several-fold, so we do
//     not use it. Capacity is a share of traded volume over the policy's horizon.
// A holding is sold first through concentrated pools up to their capacity, and the rest
// through constant-product pools. The result never exceeds the paper value.

export type PoolKind = "constant-product" | "concentrated";

/**
 * Coingecko does not expose pool type, so we map it from the DEX identifier.
 * This mapping is ours. Anything not listed is treated as concentrated, which uses
 * the volume method and so never assumes depth we cannot verify.
 */
const CONSTANT_PRODUCT_DEXES = new Set([
  "raydium", // Raydium AMM v4
  "raydium-cpmm",
  "pumpswap",
  "pump-fun",
  "orca-v1",
  "fluxbeam",
]);

export function poolKind(dexId: string): PoolKind {
  return CONSTANT_PRODUCT_DEXES.has(dexId) ? "constant-product" : "concentrated";
}

/**
 * A seller receives the token on the other side of the pool. That is only worth something
 * if the other token is itself sound, so only pools quoted in these assets are counted.
 * This matters: some pools pair a real token with a worthless one and report billions in reserves.
 */
export const TRUSTED_COUNTER_MINTS = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "So11111111111111111111111111111111111111112", // SOL
]);

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const STABLECOIN_MINTS = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

export interface ExitPool {
  kind: PoolKind;
  /** USD value of the holding's own token in the pool. */
  ownLiquidityUsd: number;
  /** USD value of the counter token in the pool: the most a seller could take out. */
  counterLiquidityUsd: number;
  volume24hUsd: number;
}

export interface ExitOptions {
  /** Days over which the holding may be sold. */
  horizonDays: number;
  /** Share of a concentrated pool's daily volume we assume can be sold without moving the price. */
  volumeShare: number;
}

export const DEFAULT_EXIT_OPTIONS: ExitOptions = { horizonDays: 30, volumeShare: 0.1 };

export interface ExitEstimate {
  paperUsd: number;
  exitUsd: number;
  /** Share of the paper value that could not be realised, from 0 to 1. */
  haircut: number;
  /** Sold through concentrated pools, limited by volume. */
  viaConcentratedUsd: number;
  /** Proceeds from constant-product pools, after price impact. */
  viaConstantProductUsd: number;
  /** Paper value that had to go to constant-product pools (before price impact). */
  soldIntoConstantProductUsd: number;
  /** Days needed to sell everything at the assumed share of volume; null if there is no volume. */
  daysToExit: number | null;
}

/**
 * Proceeds, in USD, of selling `sellUsd` worth of a token into a constant-product pool
 * holding `ownUsd` of that token and `counterUsd` of the counter token.
 * From x * y = k: out = counter * sell / (own + sell). Fees are ignored.
 */
export function constantProductProceeds(sellUsd: number, ownUsd: number, counterUsd: number): number {
  if (sellUsd <= 0 || ownUsd <= 0 || counterUsd <= 0) return 0;
  return (counterUsd * sellUsd) / (ownUsd + sellUsd);
}

export function estimateExit(paperUsd: number, pools: ExitPool[], options: ExitOptions = DEFAULT_EXIT_OPTIONS): ExitEstimate {
  if (paperUsd <= 0) {
    return {
      paperUsd: 0,
      exitUsd: 0,
      haircut: 0,
      viaConcentratedUsd: 0,
      viaConstantProductUsd: 0,
      soldIntoConstantProductUsd: 0,
      daysToExit: 0,
    };
  }

  const concentrated = pools.filter((p) => p.kind === "concentrated");
  const constantProduct = pools.filter((p) => p.kind === "constant-product");

  const dailyCapacity = concentrated.reduce((sum, p) => sum + p.volume24hUsd, 0) * options.volumeShare;
  const viaConcentratedUsd = Math.min(paperUsd, dailyCapacity * options.horizonDays);

  // Pools trading at the same price behave, for a proportional split, like one pool
  // with the summed balances.
  const soldIntoConstantProductUsd = paperUsd - viaConcentratedUsd;
  const ownUsd = constantProduct.reduce((sum, p) => sum + p.ownLiquidityUsd, 0);
  const counterUsd = constantProduct.reduce((sum, p) => sum + p.counterLiquidityUsd, 0);
  const viaConstantProductUsd = constantProductProceeds(soldIntoConstantProductUsd, ownUsd, counterUsd);

  const exitUsd = Math.min(paperUsd, viaConcentratedUsd + viaConstantProductUsd);
  const allVolume = pools.reduce((sum, p) => sum + p.volume24hUsd, 0) * options.volumeShare;

  return {
    paperUsd,
    exitUsd,
    haircut: 1 - exitUsd / paperUsd,
    viaConcentratedUsd,
    viaConstantProductUsd,
    soldIntoConstantProductUsd,
    daysToExit: allVolume > 0 ? paperUsd / allVolume : null,
  };
}
