// Prints which settings are present (masked) and checks the Solana RPC connection.
import { Connection } from "@solana/web3.js";
import { loadConfig, mask } from "./config.js";

const config = loadConfig();
console.log("COINGECKO_API_KEY  ", mask(config.coingeckoApiKey));
console.log("JUPITER_API_KEY    ", mask(config.jupiterApiKey));
console.log("ANTHROPIC_API_KEY  ", mask(config.anthropicApiKey));
console.log("TELEGRAM_BOT_TOKEN ", mask(config.telegramBotToken));

const connection = new Connection(config.solanaRpcUrl, "confirmed");
const slot = await connection.getSlot();
console.log("Solana RPC          ok, slot", slot);
