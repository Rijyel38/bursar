// Coingecko's market data for listed coins: traded volume across every venue it tracks,
// centralised exchanges included. Pool data alone understates how sellable a listed coin is.
import { CoingeckoClient, CoingeckoError } from "./client.js";

interface MarketRow {
  id: string;
  total_volume: number | null;
}

export interface VenueVolumes {
  /** Coingecko coin id to 24-hour volume in USD across all venues. */
  volumes: Map<string, number>;
  /** Evidence ids of the calls behind the numbers. */
  sources: string[];
}

/**
 * 24-hour volume across all venues for the given Coingecko coin ids. This is extra
 * information, so a failure here is not fatal: the caller falls back to pool data alone.
 */
export async function getVenueVolumes(client: CoingeckoClient, coinIds: string[]): Promise<VenueVolumes> {
  const ids = [...new Set(coinIds.filter(Boolean))];
  const volumes = new Map<string, number>();
  const sources: string[] = [];
  for (let start = 0; start < ids.length; start += 200) {
    try {
      const { id, data } = await client.get<MarketRow[]>("/coins/markets", {
        vs_currency: "usd",
        ids: ids.slice(start, start + 200).join(","),
        per_page: 250,
        page: 1,
      });
      sources.push(id);
      for (const row of Array.isArray(data) ? data : []) {
        if (typeof row.total_volume === "number" && row.total_volume > 0) volumes.set(row.id, row.total_volume);
      }
    } catch (error) {
      if (!(error instanceof CoingeckoError)) throw error;
    }
  }
  return { volumes, sources };
}
