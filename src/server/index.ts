// Starts the web server:  npm run serve
import { serve } from "@hono/node-server";
import { loadConfig } from "../config.js";
import { loadPolicy } from "../policy/policy.js";
import { createApp } from "./app.js";
import { isSolanaAddress, ReportService } from "./report-service.js";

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

const port = Number(process.env.PORT || 8787);
const app = createApp({ reports, presets });
serve({ fetch: app.fetch, port }, () => console.log(`Bursar is listening on http://localhost:${port}`));
