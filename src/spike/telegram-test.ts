// Sends the current treasury position to every signer once:  npm run telegram-test
import { loadConfig } from "../config.js";
import { loadPolicy } from "../policy/policy.js";
import { computeReport } from "../server/report-service.js";
import { TelegramClient } from "../telegram/client.js";
import { statusText } from "../telegram/messages.js";
import { parseSigners } from "../telegram/signers.js";

const config = loadConfig();
const address = process.env.MONITOR_ADDRESS || process.argv[2];
if (!config.coingeckoApiKey || !process.env.TELEGRAM_BOT_TOKEN || !address) {
  throw new Error("Needs COINGECKO_API_KEY, TELEGRAM_BOT_TOKEN and a treasury address (MONITOR_ADDRESS or an argument).");
}
const signers = parseSigners(process.env.TELEGRAM_SIGNERS ?? "");
const policy = loadPolicy(process.env.MONITOR_POLICY_PATH || "./policies/demo-vault.yaml");
const report = await computeReport({ apiKey: config.coingeckoApiKey, policy, address });
const telegram = new TelegramClient(process.env.TELEGRAM_BOT_TOKEN);
const url = process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL}/report/${address}` : undefined;
for (const chatId of new Set(signers.map((s) => s.telegramId))) {
  await telegram.sendMessage(chatId, statusText(report, url));
  console.log("Sent to one signer.");
}
