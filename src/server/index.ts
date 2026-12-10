// Starts the web server:  npm run serve
import { serve } from "@hono/node-server";
import { loadConfig } from "../config.js";
import { loadPolicy } from "../policy/policy.js";
import { createApp } from "./app.js";
import { Monitor } from "../monitor/monitor.js";
import { Store } from "../monitor/store.js";
import { computeReport, isSolanaAddress, ReportService } from "./report-service.js";

const config = loadConfig();
if (!config.coingeckoApiKey) throw new Error("COINGECKO_API_KEY is required to serve reports.");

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
const monitorAddress = (process.env.MONITOR_ADDRESS ?? "").trim();
if (monitorAddress) {
  if (!isSolanaAddress(monitorAddress)) throw new Error("MONITOR_ADDRESS is not a Solana address.");
  const apiKey = config.coingeckoApiKey;
  const monitorPolicy = loadPolicy(process.env.MONITOR_POLICY_PATH || "./policies/demo-vault.yaml");
  const store = new Store(`${process.env.DATA_DIR || "./data"}/bursar.sqlite`);
  const minutes = Math.max(1, Number(process.env.MONITOR_INTERVAL_MINUTES || 5));
  const monitor = new Monitor({
    address: monitorAddress,
    store,
    compute: (address) => computeReport({ apiKey, policy: monitorPolicy, address }),
  });
  monitor.start(minutes * 60_000);
  monitorStatus = () => ({
    address: monitorAddress,
    policy: monitorPolicy,
    intervalMinutes: minutes,
    openBreaches: store.openBreaches(monitorAddress),
    recentBreaches: store.recentBreaches(monitorAddress, 10),
    recentChecks: store.recentChecks(monitorAddress, 12),
    log: store.recentLog(monitorAddress, 30),
    attribution: "Powered by Coingecko API (https://www.coingecko.com/en/api/). Exit value and policy results are Bursar estimates.",
  });
  console.log(`Monitoring ${monitorAddress} every ${minutes} minutes against "${monitorPolicy.name}".`);
}

const port = Number(process.env.PORT || 8787);
const app = createApp({ reports, presets, monitorStatus });
serve({ fetch: app.fetch, port }, () => console.log(`Bursar is listening on http://localhost:${port}`));
