// Central place for environment settings. Values come from .env (never committed).

export interface Config {
  solanaRpcUrl: string;
  coingeckoApiKey: string | undefined;
  jupiterApiKey: string | undefined;
  anthropicApiKey: string | undefined;
  telegramBotToken: string | undefined;
  agentKeypairPath: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  return value;
}

function optional(name: string): string | undefined {
  return process.env[name] || undefined;
}

export function loadConfig(): Config {
  return {
    solanaRpcUrl: required("SOLANA_RPC_URL"),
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
