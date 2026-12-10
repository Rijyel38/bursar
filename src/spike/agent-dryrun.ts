// Runs the agent through one breach with the real model and real treasury data, sending
// nothing onchain:  npm run agent-dryrun -- "too big, do half" "ok, go ahead"
//
// The treasury is valued live, then ALTERED: stablecoins are reduced as if an invoice had
// just been paid, so that the stablecoin rule breaks. Everything else is as Coingecko reports it.
import Anthropic from "@anthropic-ai/sdk";
import { DryRunActions } from "../agent/actions.js";
import { Agent } from "../agent/agent.js";
import { loadConfig } from "../config.js";
import { Store } from "../monitor/store.js";
import { checkPolicy } from "../policy/check.js";
import { loadPolicy } from "../policy/policy.js";
import { computeReport, type Report } from "../server/report-service.js";

const config = loadConfig();
const address = process.env.MONITOR_ADDRESS || "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
if (!config.coingeckoApiKey || !process.env.ANTHROPIC_API_KEY) {
  console.error("This runs the real agent on live data, so it needs COINGECKO_API_KEY and ANTHROPIC_API_KEY in .env. With no keys, try: npm run demo");
  process.exit(1);
}
const policy = loadPolicy(process.env.MONITOR_POLICY_PATH || "./policies/demo-vault.yaml");
const invoiceUsd = Number(process.env.DRYRUN_INVOICE_USD || 1);

const live = await computeReport({ apiKey: config.coingeckoApiKey, policy, address });

/** The live report with `invoiceUsd` of stablecoins removed. */
function afterInvoice(report: Report): Report {
  let left = invoiceUsd;
  const holdings = report.valuation.holdings.map((h) => {
    if (h.kind !== "stablecoin" || left <= 0) return h;
    const paid = Math.min(left, h.paperUsd);
    left -= paid;
    return { ...h, paperUsd: h.paperUsd - paid, exitUsd: h.exitUsd - paid };
  });
  const paid = invoiceUsd - left;
  const valuation = {
    ...report.valuation,
    holdings,
    paperUsd: report.valuation.paperUsd - paid,
    exitUsd: report.valuation.exitUsd - paid,
    stablecoinUsd: report.valuation.stablecoinUsd - paid,
  };
  return { ...report, valuation, check: checkPolicy(valuation, policy) };
}

const altered = afterInvoice(live);
const failed = altered.check.results.find((r) => !r.passed);
console.log(`Live stablecoins: $${live.valuation.stablecoinUsd.toFixed(2)}. ALTERED INPUT: minus a $${invoiceUsd} invoice.`);
if (!failed) throw new Error("The altered treasury is still within policy; raise DRYRUN_INVOICE_USD.");

const store = new Store(":memory:");
const actions = new DryRunActions();
const agent = new Agent({
  client: new Anthropic(),
  store,
  address,
  getReport: async () => altered,
  actions,
  model: process.env.AGENT_MODEL || undefined,
});

const started = Date.now();
console.log(`\n--- Bursar (alert) ---\n${await agent.onBreach(failed.rule, failed.summary)}`);
for (const text of process.argv.slice(2)) {
  console.log(`\n--- Signer 1 ---\n${text}`);
  console.log(`\n--- Bursar ---\n${await agent.onSignerMessage("Signer 1", text)}`);
}

console.log("\n--- Decision log ---");
for (const entry of store.recentLog(address, 100).reverse()) {
  if (entry.kind === "tool") console.log(`tool    ${entry.message}  ${JSON.stringify((entry.data as { input: unknown }).input)}`);
  else if (entry.kind !== "agent-alert" && entry.kind !== "agent-reply") console.log(`${entry.kind.padEnd(7)} ${entry.message}`);
}
console.log(`\nDrafted: ${actions.drafted.length}. Opened for voting: ${actions.activated.length}. Nothing was sent onchain. ${((Date.now() - started) / 1000).toFixed(0)}s.`);
