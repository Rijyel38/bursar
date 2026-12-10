// Coingecko onchain (GeckoTerminal) lookups Bursar needs: what a wallet holds,
// and how much liquidity a token's pools really have.
import { CoingeckoClient } from "./client.js";

export const NETWORK = "solana";
/** Coingecko reports native SOL under this address in wallet balances. */
export const NATIVE_SOL_ADDRESS = "11111111111111111111111111111111";
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

const toNumber = (value: string | number | null | undefined): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * Token names and symbols are free text that anyone can set, and they end up in front of
 * people and of the language model. Keep them on one line and short before they go anywhere.
 */
export function cleanLabel(value: string | null | undefined, maxLength: number): string {
  // Control characters, invisible format characters (zero-width, direction overrides),
  // and line or paragraph separators all become a plain space.
  return (value ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export const MAX_SYMBOL_LENGTH = 16;
export const MAX_NAME_LENGTH = 48;

// ---------- wallet balances ----------

export interface Holding {
  /** Token mint. Native SOL is given as the wrapped SOL mint, so pool lookups work. */
  mint: string;
  symbol: string;
  name: string;
  isNative: boolean;
  coingeckoCoinId: string | null;
  balance: number;
  priceUsd: number | null;
  /** Balance times price: the "paper" value. Null when Coingecko cannot price the token. */
  valueUsd: number | null;
  change24hPercent: number | null;
  /** Evidence id of the call these numbers came from. */
  source: string;
}

interface BalancesResponse {
  data?: {
    attributes?: {
      total_value_usd?: string;
      total_holdings?: number;
      balances?: {
        address: string;
        token_type: string;
        name: string | null;
        symbol: string | null;
        decimals: number;
        coingecko_coin_id: string | null;
        balance_raw: string;
        balance: string | null;
        price_usd: string | null;
        value_usd: string | null;
        h24_price_change_percentage: string | null;
      }[];
    };
  };
}

export async function getWalletHoldings(client: CoingeckoClient, address: string): Promise<Holding[]> {
  const { id, data } = await client.get<BalancesResponse>(`/onchain/wallets/${address}/balances`, {
    networks: NETWORK,
    per_page: 100,
  });
  const rows = data.data?.attributes?.balances ?? [];
  return rows.map((row) => {
    const isNative = row.token_type === "native" || row.address === NATIVE_SOL_ADDRESS;
    const balance = toNumber(row.balance) ?? Number(row.balance_raw) / 10 ** row.decimals;
    return {
      mint: isNative ? WRAPPED_SOL_MINT : row.address,
      // Some tokens have no metadata; fall back to a shortened mint so every row is printable.
      symbol: cleanLabel(row.symbol, MAX_SYMBOL_LENGTH) || `${row.address.slice(0, 4)}…`,
      name: cleanLabel(row.name, MAX_NAME_LENGTH) || "(unnamed token)",
      isNative,
      coingeckoCoinId: row.coingecko_coin_id,
      balance,
      priceUsd: toNumber(row.price_usd),
      valueUsd: toNumber(row.value_usd),
      change24hPercent: toNumber(row.h24_price_change_percentage),
      source: id,
    };
  });
}

// ---------- pools ----------

export interface PoolSide {
  mint: string;
  symbol: string;
  coingeckoCoinId: string | null;
}

export interface TokenPool {
  address: string;
  name: string;
  dexId: string;
  volume24hUsd: number;
  reserveUsd: number;
  /** Price of the token we asked about, as this pool trades it. Null when Coingecko has none. */
  ownPriceUsd: number | null;
  /** The token we asked about. */
  own: PoolSide;
  /** The token on the other side: what a seller receives. */
  counter: PoolSide;
  /** USD value of our token sitting in the pool. Null until composition is loaded. */
  ownLiquidityUsd: number | null;
  /** USD value of the counter token sitting in the pool. Null until composition is loaded. */
  counterLiquidityUsd: number | null;
  /** Evidence ids of the calls behind these numbers. */
  sources: string[];
}

interface PoolRow {
  id: string;
  attributes: {
    address: string;
    name: string;
    reserve_in_usd: string | null;
    base_token_price_usd?: string | null;
    quote_token_price_usd?: string | null;
    volume_usd?: { h24?: string | null };
    base_token_liquidity_usd?: string | null;
    quote_token_liquidity_usd?: string | null;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

interface IncludedToken {
  id: string;
  type: string;
  attributes: { address?: string; symbol?: string; coingecko_coin_id?: string | null };
}

interface PoolsResponse {
  data?: PoolRow[];
  included?: IncludedToken[];
}

const mintFromId = (id: string) => id.replace(/^solana_/, "");

/** A token's most-traded pools (up to 20). Composition is not included; see `addComposition`. */
export async function getTokenPools(client: CoingeckoClient, mint: string): Promise<TokenPool[]> {
  const { id, data } = await client.get<PoolsResponse>(`/onchain/networks/${NETWORK}/tokens/${mint}/pools`, {
    include: "base_token,quote_token",
    sort: "h24_volume_usd_desc",
    page: 1,
  });
  const tokens = new Map((data.included ?? []).filter((i) => i.type === "token").map((i) => [i.id, i.attributes]));
  const side = (tokenId: string): PoolSide => {
    const attributes = tokens.get(tokenId);
    return {
      mint: attributes?.address ?? mintFromId(tokenId),
      symbol: attributes?.symbol ?? "?",
      coingeckoCoinId: attributes?.coingecko_coin_id ?? null,
    };
  };

  const pools: TokenPool[] = [];
  for (const row of data.data ?? []) {
    const base = side(row.relationships.base_token.data.id);
    const quote = side(row.relationships.quote_token.data.id);
    const ownIsBase = base.mint === mint;
    if (!ownIsBase && quote.mint !== mint) continue;
    pools.push({
      address: row.attributes.address,
      name: row.attributes.name,
      dexId: row.relationships.dex.data.id,
      volume24hUsd: toNumber(row.attributes.volume_usd?.h24) ?? 0,
      reserveUsd: toNumber(row.attributes.reserve_in_usd) ?? 0,
      ownPriceUsd: toNumber(ownIsBase ? row.attributes.base_token_price_usd : row.attributes.quote_token_price_usd),
      own: ownIsBase ? base : quote,
      counter: ownIsBase ? quote : base,
      ownLiquidityUsd: null,
      counterLiquidityUsd: null,
      sources: [id],
    });
  }
  return pools;
}

/**
 * Loads each pool's composition: how much of each token it holds, in USD.
 * `reserve_in_usd` alone is not enough, because it counts both sides, and one side
 * can be a worthless token. What a seller can take out is the counter side.
 */
export async function addComposition(client: CoingeckoClient, pools: TokenPool[]): Promise<TokenPool[]> {
  if (!pools.length) return pools;
  const byAddress = new Map<string, { ownIsBase: boolean; row: PoolRow; source: string }>();

  for (let start = 0; start < pools.length; start += 50) {
    const chunk = pools.slice(start, start + 50);
    const addresses = chunk.map((p) => p.address).join(",");
    const { id, data } = await client.get<PoolsResponse>(`/onchain/networks/${NETWORK}/pools/multi/${addresses}`, {
      include_composition: true,
    });
    for (const row of data.data ?? []) {
      const pool = chunk.find((p) => p.address === row.attributes.address);
      if (!pool) continue;
      const ownIsBase = mintFromId(row.relationships.base_token.data.id) === pool.own.mint;
      byAddress.set(row.attributes.address, { ownIsBase, row, source: id });
    }
  }

  return pools.map((pool) => {
    const found = byAddress.get(pool.address);
    if (!found) return pool;
    const baseUsd = toNumber(found.row.attributes.base_token_liquidity_usd);
    const quoteUsd = toNumber(found.row.attributes.quote_token_liquidity_usd);
    return {
      ...pool,
      ownLiquidityUsd: found.ownIsBase ? baseUsd : quoteUsd,
      counterLiquidityUsd: found.ownIsBase ? quoteUsd : baseUsd,
      sources: [...pool.sources, found.source],
    };
  });
}
