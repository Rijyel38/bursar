// Central place for environment settings. Values come from .env (never committed).

export interface Config {
  solanaRpcUrl: string;
  coingeckoApiKey: string | undefined;
  jupiterApiKey: string | undefined;
  anthropicApiKey: string | undefined;
  telegramBotToken: string | undefined;
  agentKeypairPath: string;
}

/** Solana's public endpoint. Fine for reading a few accounts; too rate limited to run the agent on. */
export const PUBLIC_SOLANA_RPC_URL = "https://api.mainnet-beta.solana.com";

function optional(name: string): string | undefined {
  return process.env[name] || undefined;
}

export function loadConfig(): Config {
  return {
    // Reports use only the Coingecko API, so a missing RPC URL must not stop them.
    solanaRpcUrl: optional("SOLANA_RPC_URL") ?? PUBLIC_SOLANA_RPC_URL,
    coingeckoApiKey: optional("COINGECKO_API_KEY"),
    jupiterApiKey: optional("JUPITER_API_KEY"),
    anthropicApiKey: optional("ANTHROPIC_API_KEY"),
    telegramBotToken: optional("TELEGRAM_BOT_TOKEN"),
    agentKeypairPath: process.env.AGENT_KEYPAIR_PATH || "./keys/agent.keypair.json",
  };
}

/** Hide a secret when printing: keeps only the last 4 characters. */
export function mask(value: string | undefined): string {
  if (!value) return "(not set)";
  return value.length <= 4 ? "****" : `****${value.slice(-4)}`;
}
