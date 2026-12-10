// The site with no keys at all:  npm run demo
//
// Shows the agent's first full run on mainnet, recorded from the live service on
// 10 December 2026, and a report for the demo vault built from numbers modelled on it.
// No Coingecko, Anthropic, Telegram or Solana call is made.
import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { EVAL_VAULT, vault } from "./eval/scenarios.js";
import { createApp } from "./server/app.js";
import { setBanner } from "./server/render.js";
import { BusyError, ReportService } from "./server/report-service.js";

const recorded = JSON.parse(readFileSync("./demo/live-run-2026-12-10.json", "utf8")) as Record<string, unknown>;
const demoReport = vault({ sol: 0.0605, usdc: 1.61 });

setBanner(
  "Demo mode, with no keys. The agent page shows the first full run on Solana mainnet, recorded from the live service on 10 December 2026. The demo vault's report uses numbers modelled on that day, at the moment of the breach. The live site is https://bursar-production.up.railway.app",
);

const reports = new ReportService({
  apiKey: "none",
  policy: demoReport.policy,
  compute: async (address) => {
    if (address !== EVAL_VAULT) throw new BusyError("Demo mode can only show the demo vault. Use the live site, or run with your own Coingecko key, to value any address.");
    return demoReport;
  },
});

const port = Number(process.env.PORT || 8787);
const app = createApp({
  reports,
  presets: [{ address: EVAL_VAULT, label: "Bursar's demo vault, at the moment of the breach" }],
  monitorStatus: () => recorded,
  ownPolicies: { [EVAL_VAULT]: demoReport.policy },
});
serve({ fetch: app.fetch, port }, () => console.log(`Bursar demo (no keys) on http://localhost:${port}`));
