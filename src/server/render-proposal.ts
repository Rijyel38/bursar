// "What Bursar would propose": the sale options the agent would weigh for this treasury,
// computed by the same code the agent uses. No model is involved and nothing is drafted.
import { remedyOptions } from "../agent/remedy.js";
import type { Report } from "./report-service.js";
import { esc, percent, usd } from "./render.js";

const MAX_SHOWN = 4;
const amount = (n: number) => (n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : n.toPrecision(4));

export function renderProposal(report: Report): string {
  const minimum = report.policy.rules.minStablecoinRunwayMonths;
  if (minimum === undefined || report.valuation.holdings.length === 0) return "";
  const { shortfallUsd, targetUsd, options } = remedyOptions(report);

  const intro = `<h2>What Bursar would propose</h2>
<p class="small">The policy asks for ${esc(minimum)} months of spending in stablecoins. Bursar's agent answers a shortfall by selling one holding into USDC, sized to raise the gap plus a 20% margin, and only within its limits: at most 2% lost to price impact, and 0.02 SOL kept for fees. The options below come from the same code the agent uses, priced through each holding's onchain pools. "Lost (est.)" is the 30-day exit estimate, not the impact of one instant swap; before drafting, the agent gets a live Jupiter quote and refuses if it is more than 2% below the estimate. Nothing is drafted here, and no model is involved.</p>`;

  if (shortfallUsd <= 0) {
    return `${intro}<p class="small"><b>Nothing to propose.</b> Stablecoins already cover ${esc((report.valuation.stablecoinUsd / report.policy.monthlyBurnUsd).toFixed(1))} months.</p>`;
  }

  const chosen = options.find((o) => o.allowed);
  const rows = options
    .slice(0, MAX_SHOWN)
    .map(
      (o) => `<tr>
  <td class="sym">${esc(o.symbol)}</td>
  <td>${usd(o.sellPaperUsd)}</td>
  <td>${usd(o.proceedsUsd)}</td>
  <td>${o.priceImpact > 0.0005 ? `<span class="${o.priceImpact > 0.02 ? "cut" : ""}">${percent(o.priceImpact)}</span>` : "0%"}</td>
  <td>${o.allowed ? "<b>within limits</b>" : "rejected"}</td>
  <td class="note">${esc(o.allowed ? (o.after.policyPassed ? "the policy would hold afterwards" : `still failing: ${o.after.failedRules.join(", ")}`) : o.problems.join(" "))}</td>
</tr>`,
    )
    .join("");

  const verdict = chosen
    ? `<p><b>It would draft:</b> sell ${esc(amount(chosen.sellAmount))} ${esc(chosen.symbol)} (${usd(chosen.sellPaperUsd)}) for about ${usd(chosen.proceedsUsd)} of USDC, then ask the signers. Stablecoins would cover ${esc(chosen.after.stablecoinRunwayMonths.toFixed(2))} months.</p>`
    : `<p><b>It would draft nothing.</b> No single sale within the limits raises ${usd(targetUsd)}, so it would tell the signers and ask how to proceed.</p>`;

  return `${intro}
<p class="small">Stablecoins are ${usd(shortfallUsd)} short of the policy; a sale should raise ${usd(targetUsd)}.</p>
${verdict}
<div class="tablewrap"><table>
<thead><tr><th>Sell</th><th>Market value</th><th>Returns (est.)</th><th>Lost (est.)</th><th>Verdict</th><th>Why</th></tr></thead>
<tbody>${rows}</tbody>
</table></div>
${options.length > MAX_SHOWN ? `<p class="small">${options.length - MAX_SHOWN} more holdings were priced and are not shown.</p>` : ""}`;
}
