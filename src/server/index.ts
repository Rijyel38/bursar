// Starts the web server:  npm run serve
import { serve } from "@hono/node-server";
import { loadConfig } from "../config.js";
import { getAggregatedPriceUsd } from "../coingecko/price.js";
import { loadPolicy, type Policy } from "../policy/policy.js";
import { createApp } from "./app.js";
import { Monitor } from "../monitor/monitor.js";
import { Store } from "../monitor/store.js";
import Anthropic from "@anthropic-ai/sdk";
import { Connection, PublicKey } from "@solana/web3.js";
import { loadAgentKeypair } from "../solana/keys.js";
import { SquadsActions } from "../solana/squads-actions.js";
import { DryRunActions, type TreasuryActions } from "../agent/actions.js";
import { Agent } from "../agent/agent.js";
import { Bot } from "../telegram/bot.js";
import { TelegramClient } from "../telegram/client.js";
import { parseSigners } from "../telegram/signers.js";
import { computeReport, isSolanaAddress, ReportService } from "./report-service.js";

const config = loadConfig();
if (!config.coingeckoApiKey) {
  console.error("COINGECKO_API_KEY is not set. Copy .env.example to .env and add your Coingecko API key (Analyst plan or above), then run this again.");
  process.exit(1);
}

const policy = loadPolicy(process.env.EXAMPLE_POLICY_PATH || "./policies/example.yaml");
const reports = new ReportService({ apiKey: config.coingeckoApiKey, policy });

// Public addresses offered on the home page: "address|label;address|label"
const presets = (process.env.PRESET_ADDRESSES ?? "")
  .split(";")
  .map((entry) => entry.split("|"))
  .filter((parts) => parts[0])
  .map(([address, label]) => ({ address: (address as string).trim(), label: (label ?? "public address").trim() }))
  // A mistyped setting must not put a broken link on the home page.
  .filter((preset) => {
    const valid = isSolanaAddress(preset.address);
    if (!valid) console.warn(`Ignoring PRESET_ADDRESSES entry that is not a Solana address: "${preset.address.slice(0, 20)}"`);
    return valid;
  });

// The monitor watches one treasury against its own policy. Optional: without
// MONITOR_ADDRESS the app only serves reports.
let monitorStatus: (() => unknown) | undefined;
const ownPolicies: Record<string, Policy> = {};
const monitorAddress = (process.env.MONITOR_ADDRESS ?? "").trim();
if (monitorAddress) {
  if (!isSolanaAddress(monitorAddress)) throw new Error("MONITOR_ADDRESS is not a Solana address.");
  const apiKey = config.coingeckoApiKey;
  const monitorPolicy = loadPolicy(process.env.MONITOR_POLICY_PATH || "./policies/demo-vault.yaml");
  // The public report for this address is checked against the same policy the agent uses.
  ownPolicies[monitorAddress] = monitorPolicy;
  const store = new Store(`${process.env.DATA_DIR || "./data"}/bursar.sqlite`);
  const minutes = Math.max(1, Number(process.env.MONITOR_INTERVAL_MINUTES || 5));
  // Telegram is optional: with a bot token and a signer list, signers are told about breaches.
  // A mistake in these settings turns the bot off; it must not take the public site down.
  let signers: ReturnType<typeof parseSigners> = [];
  try {
    signers = parseSigners(process.env.TELEGRAM_SIGNERS ?? "");
  } catch (error) {
    console.error(`Telegram is off because of a settings mistake. ${error instanceof Error ? error.message : ""}`);
  }
  const botToken = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const publicUrl = (process.env.PUBLIC_URL ?? "").trim().replace(/\/$/, "");
  let bot: Bot | null = null;
  let agentMode = "off";
  const monitor: Monitor = new Monitor({
    address: monitorAddress,
    store,
    compute: (address) => computeReport({ apiKey, policy: monitorPolicy, address }),
    // Two checks count as "in a row" only when at least half an interval apart.
    minGapMs: (minutes * 60_000) / 2,
    onEvent: (event) => bot?.announce(event),
  });
  if (botToken && signers.length) {
    // With an Anthropic key the agent works breaches with the signers. Its onchain actions
    // are dry runs unless AGENT_ACTIONS=live, which needs the multisig address and the agent's key.
    let live = process.env.AGENT_ACTIONS === "live";
    let actions: TreasuryActions = new DryRunActions();
    if (live) {
      try {
        actions = new SquadsActions({
          connection: new Connection(config.solanaRpcUrl, "confirmed"),
          agent: loadAgentKeypair(config.agentKeypairPath),
          multisig: new PublicKey(process.env.MULTISIG_ADDRESS ?? ""),
          jupiterApiKey: config.jupiterApiKey,
        });
      } catch (error) {
        live = false;
        console.error(`Live actions are off because of a settings mistake; using dry runs. ${error instanceof Error ? error.message : ""}`);
      }
    }
    const agent = process.env.ANTHROPIC_API_KEY
      ? new Agent({
          client: new Anthropic(),
          store,
          address: monitorAddress,
          getReport: () => computeReport({ apiKey, policy: monitorPolicy, address: monitorAddress }),
          // The peg check for a treasury that holds no USDC yet: Coingecko's aggregated price.
          getUsdcPriceUsd: async () => (await getAggregatedPriceUsd(apiKey, "usd-coin")).usd,
          actions,
          model: process.env.AGENT_MODEL || undefined,
        })
      : undefined;
    if (agent) agentMode = live ? "live: creates real proposals; cannot vote" : "dry run: nothing is sent onchain";
    console.log(agent ? `The agent is on (onchain actions: ${live ? "LIVE" : "dry run"}).` : "The agent is off: set ANTHROPIC_API_KEY to turn it on.");
    // Keyed by the bot's public id (the part of the token before the colon), never the secret.
    const offsetKey = `telegram-offset:${botToken.split(":")[0]}`;
    bot = new Bot({
      agent,
      pendingBreach: () => {
        const breach = store.openBreaches(monitorAddress).find((b) => b.status === "confirmed");
        return breach ? { key: breach.key, summary: breach.summary } : null;
      },
      // The bot's place in its message queue is stored, so a restart does not replay messages.
      telegram: new TelegramClient(botToken, {
        initialOffset: Number(store.getMeta(offsetKey) ?? 0) || 0,
        onOffset: (offset) => store.setMeta(offsetKey, String(offset)),
      }),
      signers,
      latestReport: () => monitor.lastReport,
      freshReport: () => computeReport({ apiKey, policy: monitorPolicy, address: monitorAddress }),
      reportUrl: publicUrl ? `${publicUrl}/report/${monitorAddress}` : undefined,
      log: (entry) => store.addLog({ at: new Date().toISOString(), address: monitorAddress, ...entry }),
    });
    void bot.listen();
    bot.followProposals(30_000);
    console.log(`Telegram bot is listening for ${signers.length} signer entr${signers.length === 1 ? "y" : "ies"}.`);
  } else {
    console.log("Telegram is off: set TELEGRAM_BOT_TOKEN and TELEGRAM_SIGNERS to turn it on.");
  }
  monitor.start(minutes * 60_000);
  monitorStatus = () => ({
    address: monitorAddress,
    policy: monitorPolicy,
    intervalMinutes: minutes,
    agent: agentMode,
    telegram: bot ? "on" : "off",
    openBreaches: store.openBreaches(monitorAddress),
    recentBreaches: store.recentBreaches(monitorAddress, 10),
    recentChecks: store.recentChecks(monitorAddress, 12),
    log: store.recentLog(monitorAddress, 200),
    // The outline of each case. The conversation with the model stays private.
    cases: store.recentCases(monitorAddress, 8).map(({ messages: _conversation, ...outline }) => outline),
    proposal: store.openCase(monitorAddress)?.proposal ?? null,
    attribution: "Powered by Coingecko API (https://www.coingecko.com/en/api/). Exit value and policy results are Bursar estimates.",
  });
  console.log(`Monitoring ${monitorAddress} every ${minutes} minutes against "${monitorPolicy.name}".`);
}

const port = Number(process.env.PORT || 8787);
const app = createApp({ reports, presets, monitorStatus, ownPolicies });
serve({ fetch: app.fetch, port }, () => console.log(`Bursar is listening on http://localhost:${port}`));
