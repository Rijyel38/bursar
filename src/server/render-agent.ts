// The agent's public page: what it is watching, the cases it has worked, and why it did
// what it did. Everything shown comes from the monitor's database. Agent messages and
// signer messages are free text, so every value goes through `esc`.
import type { BreachRow, CheckRow, LogRow } from "../monitor/store.js";
import type { Policy } from "../policy/policy.js";
import { esc, layout, usd } from "./render.js";

/** A case as the public page sees it: never the conversation with the model, only its outline. */
export interface CaseSummary {
  id: number;
  breachKey: string;
  status: "open" | "closed";
  openedAt: string;
  updatedAt: string;
  proposal: unknown;
}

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
  cases?: CaseSummary[];
  /** The current case's proposal, if a breach is being worked on. */
  proposal: unknown;
}

interface ProposalView {
  index?: number;
  status?: string;
  symbol?: string;
  sellAmount?: number;
  quotedProceedsUsd?: number;
  url?: string | null;
  dryRun?: boolean;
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
.timeline details{margin-top:6px;font:12px/1.6 var(--mono);color:var(--muted)}
.timeline details summary{cursor:pointer;font:13px system-ui,sans-serif}
.timeline details div{overflow-wrap:anywhere}
.said{border-left:3px solid var(--accent)}
.signer{border-left:3px solid var(--paper)}
.tx{font:13px system-ui,sans-serif;white-space:nowrap}
.case{border:1px solid var(--line);border-radius:14px;padding:16px;margin:0 0 20px;background:var(--bg)}
.case h3{margin:0 0 4px;font-size:17px}
.case .outcome{margin:0 0 12px;color:var(--muted);font-size:15px}
.case .outcome b{color:var(--ink)}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0}
dl.facts dt{color:var(--muted)}
dl.facts dd{margin:0;overflow-wrap:anywhere}
@media (max-width:640px){dl.facts{grid-template-columns:1fr}dl.facts dt{margin-top:6px}}
`;

const LABELS: Record<string, { label: string; tone?: "bad" | "quiet"; cls?: string }> = {
  "breach-seen": { label: "Breach seen", tone: "quiet" },
  "breach-confirmed": { label: "Breach confirmed", tone: "bad" },
  "breach-resolved": { label: "Back within policy" },
  "agent-alert": { label: "Bursar to signers", cls: "said" },
  "agent-reply": { label: "Bursar to signers", cls: "said" },
  signer: { label: "Signer", tone: "quiet", cls: "signer" },
  tool: { label: "Looked up", tone: "quiet" },
  evidence: { label: "Coingecko data", tone: "quiet" },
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

const RULE_NAMES: Record<string, string> = {
  min_stablecoin_runway_months: "Stablecoin cover fell below the policy",
  min_runway_months: "Runway at exit value fell below the policy",
  max_single_asset_share: "One asset grew past the policy's share limit",
  max_unsellable_share: "Too much of the treasury could not be sold",
  stablecoin_peg_band: "A stablecoin moved off its peg",
};

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
const clock = (iso: string) => `${iso.slice(11, 19)} UTC`;
/** Only links to the explorer are shown as links; anything else in the log is text. */
const explorerLink = (url: unknown, text: string) =>
  typeof url === "string" && url.startsWith("https://solscan.io/tx/") ? `<a class="tx" href="${esc(url)}" rel="noopener">${esc(text)}</a>` : "";

function logItem(entry: LogRow, showDate: boolean): string {
  const meta = LABELS[entry.kind] ?? { label: entry.kind, tone: "quiet" as const };
  const data = (entry.data ?? {}) as { input?: unknown; result?: string; transaction?: unknown; calls?: { id: string; path: string; fetchedAt: string }[] };
  let message = entry.message;
  let detail = "";
  if (entry.kind === "tool") {
    const refused = message.endsWith("(refused)");
    const name = message.replace(" (refused)", "");
    message = `${TOOL_NAMES[name] ?? name}${refused ? ": refused by a guard" : ""}`;
    const input = data.input && Object.keys(data.input as object).length ? JSON.stringify(data.input) : "";
    detail = [input, refused ? (data.result ?? "") : ""].filter(Boolean).join(" → ");
  }
  const calls = Array.isArray(data.calls)
    ? `<details><summary>The ${data.calls.length} calls behind the source ids in the next message</summary>${data.calls
        .map((call) => `<div><b>${esc(call.id)}</b> GET ${esc(call.path)} · ${esc(call.fetchedAt)}</div>`)
        .join("")}</details>`
    : "";
  return `<li class="${esc(meta.cls ?? "")}">
  <div class="meta"><span class="kind ${esc(meta.tone ?? "")}">${esc(meta.label)}</span><time datetime="${esc(entry.at)}">${esc(showDate ? when(entry.at) : clock(entry.at))}</time>${explorerLink(data.transaction, "View transaction")}</div>
  <p>${esc(message)}</p>${detail ? `<div class="detail">${esc(detail)}</div>` : ""}${calls}
</li>`;
}

function proposalLine(proposal: ProposalView | null): string {
  if (!proposal || proposal.index === undefined) return "No proposal was drafted.";
  const sale = `${esc(proposal.sellAmount?.toFixed(6))} ${esc(proposal.symbol)} for about ${usd(proposal.quotedProceedsUsd ?? 0)} of USDC`;
  const dry = proposal.dryRun ? " (dry run: nothing was sent onchain)" : "";
  if (proposal.status === "executed") return `<b>Proposal ${esc(proposal.index)} executed:</b> sold ${sale}${dry}. ${explorerLink(proposal.url, "View the execution")}`;
  if (proposal.status === "open") return `<b>Proposal ${esc(proposal.index)} is open for voting:</b> sell ${sale}${dry}. The signers approve in Squads.`;
  if (proposal.status === "draft") return `<b>Proposal ${esc(proposal.index)} is a draft:</b> sell ${sale}${dry}. It is not open for voting.`;
  return `<b>Proposal ${esc(proposal.index)} ended without being executed:</b> it would have sold ${sale}${dry}.`;
}

/** Splits the log into the entries of each case and the rest. A case starts at the breach that opened it. */
function groupByCase(log: LogRow[], cases: CaseSummary[]): { groups: { summary: CaseSummary; entries: LogRow[] }[]; rest: LogRow[] } {
  const ascending = [...log].sort((a, b) => a.id - b.id);
  const taken = new Set<number>();
  const groups = [...cases]
    .sort((a, b) => a.id - b.id)
    .map((summary) => {
      const opened = Date.parse(summary.openedAt);
      // The breach is first seen one check before the case opens.
      const seen = ascending.filter((e) => e.kind === "breach-seen" && Date.parse(e.at) <= opened && opened - Date.parse(e.at) < 2 * 3600_000).at(-1);
      const from = seen ? Date.parse(seen.at) : opened - 5_000;
      const to = summary.status === "closed" ? Date.parse(summary.updatedAt) + 90_000 : Infinity;
      const entries = ascending.filter((e) => !taken.has(e.id) && Date.parse(e.at) >= from && Date.parse(e.at) <= to);
      for (const entry of entries) taken.add(entry.id);
      return { summary, entries };
    })
    .filter((group) => group.entries.length > 0);
  return { groups: groups.reverse(), rest: log.filter((e) => !taken.has(e.id)) };
}

function caseSection(group: { summary: CaseSummary; entries: LogRow[] }): string {
  const { summary, entries } = group;
  const rule = summary.breachKey.split(":")[0] ?? summary.breachKey;
  return `<section class="case">
<h3>Case ${esc(summary.id)}: ${esc(RULE_NAMES[rule] ?? rule)}</h3>
<p class="outcome">Opened ${esc(when(summary.openedAt))}${summary.status === "closed" ? `, closed ${esc(clock(summary.updatedAt))}` : ", still open"}. ${proposalLine(summary.proposal as ProposalView | null)}</p>
<ul class="timeline">${entries.map((entry) => logItem(entry, false)).join("")}</ul>
</section>`;
}

/** One sentence about the latest case, for the home page. Null when there has been none. */
export function latestCaseLine(data: AgentPageData): string | null {
  const latest = [...(data.cases ?? [])].sort((a, b) => b.id - a.id)[0];
  if (!latest) return null;
  const rule = latest.breachKey.split(":")[0] ?? latest.breachKey;
  return `${esc(RULE_NAMES[rule] ?? rule)} on ${esc(latest.openedAt.slice(0, 10))}. ${proposalLine(latest.proposal as ProposalView | null)}`;
}

export function verdictOf(data: AgentPageData): { text: string; ok: boolean } {
  if (data.openBreaches.some((b) => b.status === "confirmed")) return { text: "Outside policy", ok: false };
  if (data.openBreaches.some((b) => b.status === "watching")) return { text: "Possible breach: checking again", ok: false };
  return { text: "Within policy", ok: true };
}

export function renderAgentPage(data: AgentPageData): string {
  const latest = data.recentChecks.find((c) => c.ok);
  const verdict = verdictOf(data);
  const rules = data.policy.rules;
  const proposal = data.proposal as ProposalView | null;
  const { groups, rest } = groupByCase(data.log, data.cases ?? []);

  return layout(
    "Bursar: the agent at work",
    `<style>${CSS}</style>
<h1>The agent at work</h1>
<p class="lead">Bursar watches one treasury against its written policy. When the policy breaks, it drafts a fix as a Squads proposal and works it out with the signers. This page shows every case, with each check, decision, message and transaction.</p>
<span class="verdict ${verdict.ok ? "pass" : "fail"}">${esc(verdict.text)}</span>
<div class="figures">
  <div class="figure"><div class="label">On paper</div><div class="value">${latest?.paperUsd != null ? usd(latest.paperUsd) : "n/a"}</div><div class="sub">at market prices</div></div>
  <div class="figure exit"><div class="label">Sellable</div><div class="value">${latest?.exitUsd != null ? usd(latest.exitUsd) : "n/a"}</div><div class="sub">Bursar estimate</div></div>
  <div class="figure"><div class="label">Stablecoins</div><div class="value">${latest?.stablecoinUsd != null ? usd(latest.stablecoinUsd) : "n/a"}</div><div class="sub">last check ${latest ? esc(clock(latest.at)) : "pending"}</div></div>
</div>
<p class="small" style="margin-top:10px">Balances, prices and pool data: powered by <a href="https://www.coingecko.com/en/api/" rel="noopener">Coingecko API</a>. "Sellable" is Bursar's estimate, not a Coingecko figure. <a href="/report/${esc(data.address)}">Full report with sources</a>.</p>

<h2>What it watches</h2>
<div class="card"><dl class="facts">
  <dt>Treasury</dt><dd><a class="addr" href="/report/${esc(data.address)}">${esc(data.address)}</a></dd>
  <dt>Policy</dt><dd>${esc(data.policy.name)}: spends ${usd(data.policy.monthlyBurnUsd)} a month${rules.minRunwayMonths !== undefined ? `; at least ${esc(rules.minRunwayMonths)} months of runway at exit value` : ""}${rules.minStablecoinRunwayMonths !== undefined ? `; at least ${esc(rules.minStablecoinRunwayMonths)} months of spending in stablecoins` : ""}</dd>
  <dt>Checks</dt><dd>every ${esc(data.intervalMinutes)} minutes; a rule must fail on two checks in a row before a breach is confirmed</dd>
  <dt>Agent</dt><dd>${esc(data.agent)}</dd>
  <dt>Powers</dt><dd>It can draft a proposal, open it for voting when a signer says so, and execute it after the signers approve. It cannot vote, approve or transfer.</dd>
  ${proposal?.index !== undefined ? `<dt>Current proposal</dt><dd>${proposalLine(proposal)}</dd>` : ""}
</dl>
<p class="hint">This demo treasury holds a few dollars and a disclosed test token, TEST-DO-NOT-BUY, which has no value and is not for sale. It is there to show a holding that looks large on paper and cannot be sold. One person holds both signer keys for the demo.</p></div>

<h2>Cases</h2>
${groups.length ? groups.map(caseSection).join("") : `<p class="small">No case yet. A case opens when a rule fails on two checks in a row.</p>`}

${rest.length ? `<h2>Other log entries</h2><ul class="timeline">${rest.map((entry) => logItem(entry, true)).join("")}</ul>` : ""}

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
