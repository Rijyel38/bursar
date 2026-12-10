// The agent's public page: what it is watching, what it has decided and why.
// Everything shown comes from the monitor's database. Agent messages and signer
// messages are free text, so every value goes through `esc`.
import type { BreachRow, CheckRow, LogRow } from "../monitor/store.js";
import type { Policy } from "../policy/policy.js";
import { esc, layout, usd } from "./render.js";

export interface AgentPageData {
  address: string;
  policy: Policy;
  intervalMinutes: number;
  agent: string;
  telegram: string;
  openBreaches: BreachRow[];
  recentBreaches: BreachRow[];
  recentChecks: CheckRow[];
  log: LogRow[];
  /** The current case's proposal, if a breach is being worked on. */
  proposal: unknown;
}

const CSS = `
.timeline{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.timeline li{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.timeline .meta{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:4px}
.timeline time{font:12px var(--mono);color:var(--muted)}
.kind{font:700 11px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;border-radius:999px;padding:2px 9px;background:var(--accent-soft);color:var(--accent)}
.kind.bad{background:var(--bad-soft);color:var(--bad)}
.kind.quiet{background:transparent;color:var(--muted);border:1px solid var(--line)}
.timeline p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.timeline .detail{font:12px/1.5 var(--mono);color:var(--muted);margin-top:6px;overflow-wrap:anywhere}
.said{border-left:3px solid var(--accent)}
.signer{border-left:3px solid var(--paper)}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0}
dl.facts dt{color:var(--muted)}
dl.facts dd{margin:0;overflow-wrap:anywhere}
`;

const LABELS: Record<string, { label: string; tone?: "bad" | "quiet"; cls?: string }> = {
  "breach-seen": { label: "Breach seen", tone: "quiet" },
  "breach-confirmed": { label: "Breach confirmed", tone: "bad" },
  "breach-resolved": { label: "Back within policy" },
  "agent-alert": { label: "Bursar to signers", cls: "said" },
  "agent-reply": { label: "Bursar to signers", cls: "said" },
  signer: { label: "Signer", tone: "quiet", cls: "signer" },
  tool: { label: "Looked up", tone: "quiet" },
  draft: { label: "Drafted proposal" },
  opened: { label: "Opened for voting" },
  executed: { label: "Executed" },
  ended: { label: "Proposal ended", tone: "quiet" },
  "alert-sent": { label: "Alert delivered", tone: "quiet" },
  refused: { label: "Refused", tone: "bad" },
  error: { label: "Error", tone: "bad" },
};

const TOOL_NAMES: Record<string, string> = {
  get_treasury: "Valued the treasury and checked the policy",
  list_sale_options: "Sized a sale for each holding",
  price_sale: "Priced a specific sale",
  draft_swap_proposal: "Prepared a swap as a draft proposal",
  open_proposal_for_voting: "Opened the draft for voting",
};

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

function logItem(entry: LogRow): string {
  const meta = LABELS[entry.kind] ?? { label: entry.kind, tone: "quiet" as const };
  let message = entry.message;
  let detail = "";
  if (entry.kind === "tool") {
    const refused = message.endsWith("(refused)");
    const name = message.replace(" (refused)", "");
    const data = (entry.data ?? {}) as { input?: unknown; result?: string };
    message = `${TOOL_NAMES[name] ?? name}${refused ? ": refused by a guard" : ""}`;
    const input = data.input && Object.keys(data.input as object).length ? JSON.stringify(data.input) : "";
    detail = [input, refused ? (data.result ?? "") : ""].filter(Boolean).join(" → ");
  }
  return `<li class="${esc(meta.cls ?? "")}">
  <div class="meta"><span class="kind ${esc(meta.tone ?? "")}">${esc(meta.label)}</span><time datetime="${esc(entry.at)}">${esc(when(entry.at))}</time></div>
  <p>${esc(message)}</p>${detail ? `<div class="detail">${esc(detail)}</div>` : ""}
</li>`;
}

export function renderAgentPage(data: AgentPageData): string {
  const latest = data.recentChecks.find((c) => c.ok);
  const confirmed = data.openBreaches.filter((b) => b.status === "confirmed");
  const watching = data.openBreaches.filter((b) => b.status === "watching");
  const verdict = confirmed.length
    ? `<span class="verdict fail">Outside policy</span>`
    : watching.length
      ? `<span class="verdict fail">Possible breach: checking again</span>`
      : `<span class="verdict pass">Within policy</span>`;
  const rules = data.policy.rules;
  const proposal = data.proposal as { index?: number; status?: string; symbol?: string; sellAmount?: number; quotedProceedsUsd?: number; dryRun?: boolean } | null;

  return layout(
    "Bursar: the agent's decision log",
    `<style>${CSS}</style>
<h1>The agent at work</h1>
<p class="lead">Bursar watches one treasury against its written policy. When the policy breaks, it drafts a fix as a Squads proposal and works it out with the signers. This page shows every check, decision and message.</p>
${verdict}
<div class="figures">
  <div class="figure"><div class="label">On paper</div><div class="value">${latest?.paperUsd != null ? usd(latest.paperUsd) : "n/a"}</div><div class="sub">at market prices</div></div>
  <div class="figure exit"><div class="label">Sellable</div><div class="value">${latest?.exitUsd != null ? usd(latest.exitUsd) : "n/a"}</div><div class="sub">Bursar estimate</div></div>
  <div class="figure"><div class="label">Stablecoins</div><div class="value">${latest?.stablecoinUsd != null ? usd(latest.stablecoinUsd) : "n/a"}</div><div class="sub">last check ${latest ? esc(when(latest.at)) : "pending"}</div></div>
</div>

<h2>What it watches</h2>
<div class="card"><dl class="facts">
  <dt>Treasury</dt><dd><a class="addr" href="/report/${esc(data.address)}">${esc(data.address)}</a></dd>
  <dt>Policy</dt><dd>${esc(data.policy.name)}: spends ${usd(data.policy.monthlyBurnUsd)} a month${rules.minRunwayMonths !== undefined ? `; at least ${esc(rules.minRunwayMonths)} months of runway at exit value` : ""}${rules.minStablecoinRunwayMonths !== undefined ? `; at least ${esc(rules.minStablecoinRunwayMonths)} months of spending in stablecoins` : ""}</dd>
  <dt>Checks</dt><dd>every ${esc(data.intervalMinutes)} minutes; a rule must fail twice in a row before a breach is confirmed</dd>
  <dt>Agent</dt><dd>${esc(data.agent)}</dd>
  <dt>Powers</dt><dd>It can draft a proposal, open it for voting when a signer says so, and execute it after the signers approve. It cannot vote, approve or transfer.</dd>
  ${proposal?.index !== undefined ? `<dt>Current proposal</dt><dd>#${esc(proposal.index)} (${esc(proposal.status)}): sell ${esc(proposal.sellAmount?.toFixed(6))} ${esc(proposal.symbol)} for about ${usd(proposal.quotedProceedsUsd ?? 0)} of USDC${proposal.dryRun ? " (dry run)" : ""}</dd>` : ""}
</dl>
<p class="hint">This demo treasury holds a few dollars and a disclosed test token, TEST-DO-NOT-BUY, which has no value and is not for sale. It is there to show a holding that looks large on paper and cannot be sold.</p></div>

<h2>Decision log</h2>
${data.log.length ? `<ul class="timeline">${data.log.map(logItem).join("")}</ul>` : `<p class="small">Nothing yet. Entries appear when a rule fails.</p>`}

<h2>Recent checks</h2>
<div class="tablewrap"><table>
<thead><tr><th>Time</th><th>On paper</th><th>Sellable</th><th>Stablecoins</th><th>Result</th></tr></thead>
<tbody>${data.recentChecks
      .map(
        (c) => `<tr><td>${esc(when(c.at))}</td><td>${c.paperUsd != null ? usd(c.paperUsd) : ""}</td><td>${c.exitUsd != null ? usd(c.exitUsd) : ""}</td><td>${c.stablecoinUsd != null ? usd(c.stablecoinUsd) : ""}</td><td>${
          !c.ok ? `<span class="cut">no data: ${esc((c.error ?? "").slice(0, 60))}</span>` : c.passed ? "within policy" : `<span class="cut">${esc(c.failedRules.join(", "))}</span>`
        }</td></tr>`,
      )
      .join("")}</tbody>
</table></div>
<p class="small">The same data as JSON: <a href="/api/monitor">/api/monitor</a></p>`,
  );
}
