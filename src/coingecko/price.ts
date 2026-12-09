// Coingecko's aggregated price for a listed coin. Used as the sanity check on swap quotes:
// it is averaged across many exchanges, so it does not depend on the pool being swapped through.

const BASE_URL = "https://pro-api.coingecko.com/api/v3";

export interface PriceEvidence {
  coinId: string;
  usd: number;
  endpoint: string;
  fetchedAt: string;
}

export async function getAggregatedPriceUsd(apiKey: string, coinId: string): Promise<PriceEvidence> {
  const endpoint = `/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd`;
  const response = await fetch(BASE_URL + endpoint, { headers: { "x-cg-pro-api-key": apiKey } });
  if (!response.ok) throw new Error(`Coingecko ${response.status} for ${endpoint}`);
  const body = (await response.json()) as Record<string, { usd?: number }>;
  const usd = body[coinId]?.usd;
  if (typeof usd !== "number") throw new Error(`Coingecko returned no USD price for ${coinId}`);
  return { coinId, usd, endpoint, fetchedAt: new Date().toISOString() };
}

/** Percentage by which `quoted` differs from `reference`. Positive means the quote is higher. */
export function deviationPercent(quoted: number, reference: number): number {
  return ((quoted - reference) / reference) * 100;
}
