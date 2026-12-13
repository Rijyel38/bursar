// Server-rendered HTML for the public report page. No client framework: the page is
// a document, and it must load fast and work everywhere.
//
// Token names and symbols come from onchain metadata that anyone can set, so every
// value that reaches the page goes through `esc`.
import type { Evidence } from "../coingecko/client.js";
import { TEST_TOKEN_DISCLOSURE } from "../demo.js";
import type { RuleResult } from "../policy/check.js";
import type { ValuedHolding } from "../valuation/treasury.js";
import type { Report } from "./report-service.js";
import { renderProposal } from "./render-proposal.js";

export function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function usd(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  if (abs === 0) return "$0";
  return `$${n.toFixed(4)}`;
}

export const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;
const months = (n: number): string => (Number.isFinite(n) ? `${n.toFixed(1)} months` : "unlimited");
const shortAddress = (a: string): string => `${a.slice(0, 4)}…${a.slice(-4)}`;

const STYLE = `
:root{--bg:#f6f5f1;--surface:#fff;--ink:#16181d;--muted:#5d6470;--line:#e2e0d9;--accent:#1f5f4a;--accent-soft:#e3efe9;--bad:#b3261e;--bad-soft:#fbe9e7;--good:#1f6f43;--good-soft:#e4f2e9;--paper:#c9cdd6;--exit:#1f5f4a;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#101214;--surface:#181b1f;--ink:#eceef1;--muted:#9aa2ae;--line:#2a2f36;--accent:#6fd0aa;--accent-soft:#17302a;--bad:#ff8a80;--bad-soft:#3a1a18;--good:#7ddba3;--good-soft:#14301f;--paper:#3a414b;--exit:#6fd0aa}}
:root[data-theme="dark"]{--bg:#101214;--surface:#181b1f;--ink:#eceef1;--muted:#9aa2ae;--line:#2a2f36;--accent:#6fd0aa;--accent-soft:#17302a;--bad:#ff8a80;--bad-soft:#3a1a18;--good:#7ddba3;--good-soft:#14301f;--paper:#3a414b;--exit:#6fd0aa}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
a{color:var(--accent)}
.wrap{max-width:960px;margin:0 auto;padding:0 16px 64px}
header.top{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding:20px 0;border-bottom:1px solid var(--line);margin-bottom:28px}
.brand{font-weight:700;font-size:20px;letter-spacing:-.01em;color:var(--ink);text-decoration:none}
.brand span{color:var(--accent)}
.tag{color:var(--muted);font-size:14px}
h1{font-size:clamp(26px,4.4vw,38px);line-height:1.15;letter-spacing:-.02em;margin:0 0 12px}
h2{font-size:19px;margin:36px 0 12px;letter-spacing:-.01em}
p.lead{font-size:18px;color:var(--muted);max-width:62ch;margin:0 0 24px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px}
form.lookup{display:flex;gap:8px;flex-wrap:wrap}
form.lookup input{flex:1 1 320px;min-width:0;padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:14px var(--mono)}
form.lookup button{padding:12px 20px;border:0;border-radius:8px;background:var(--accent);color:var(--surface);font:600 15px system-ui,sans-serif;cursor:pointer}
form.lookup button[disabled]{opacity:.6;cursor:progress}
.hint{color:var(--muted);font-size:14px;margin:10px 0 0}
.error{background:var(--bad-soft);color:var(--bad);border-radius:8px;padding:12px 14px;margin:0 0 16px}
.figures{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.figure{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px}
.figure .label{color:var(--muted);font-size:13px;text-transform:uppercase;letter-spacing:.05em}
.figure .value{font-size:clamp(24px,4vw,34px);font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.figure .sub{color:var(--muted);font-size:14px}
.figure.gap .value{color:var(--bad)}
.figure.exit .value{color:var(--accent)}
.addr{font:14px var(--mono);color:var(--muted);word-break:break-all}
.rules{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.rules li{display:flex;gap:12px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.badge{flex:none;font:700 12px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;border-radius:999px;padding:3px 10px;margin-top:2px}
.badge.pass{background:var(--good-soft);color:var(--good)}
.badge.fail{background:var(--bad-soft);color:var(--bad)}
.verdict{display:inline-block;font-weight:700;border-radius:999px;padding:4px 14px;margin-bottom:12px}
.verdict.pass{background:var(--good-soft);color:var(--good)}
.verdict.fail{background:var(--bad-soft);color:var(--bad)}
.tablewrap{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:12px}
table{border-collapse:collapse;width:100%;min-width:640px;font-variant-numeric:tabular-nums}
th,td{padding:10px 14px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
th:first-child,td:first-child{text-align:left}
tr:last-child td{border-bottom:0}
td.sym{font-weight:600}
td.note{color:var(--muted);font-size:14px}
.bars{width:150px;display:inline-block;vertical-align:middle}
.bar{height:6px;border-radius:3px;background:var(--paper);margin:2px 0;min-width:1px}
.bar.exit{background:var(--exit)}
.cut{color:var(--bad);font-weight:600}
.src{font:12px var(--mono)}
.src a{text-decoration:none;margin-left:4px}
ol.sources{font:13px/1.6 var(--mono);color:var(--muted);padding-left:0;list-style:none;margin:0;display:grid;gap:4px}
ol.sources li{word-break:break-all}
ol.sources b{color:var(--ink)}
.legend{display:flex;gap:16px;color:var(--muted);font-size:13px;margin:0 0 10px}
.legend i{display:inline-block;width:18px;height:6px;border-radius:3px;margin-right:6px;vertical-align:middle}
.small{color:var(--muted);font-size:14px}
.attribution{margin:10px 0 0}
.notice{background:var(--accent-soft);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:8px;padding:12px 14px;margin:0 0 16px;font-size:15px}
form.burn{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 14px}
form.burn label{color:var(--muted);font-size:14px}
form.burn input{width:150px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font:14px var(--mono)}
form.burn button{padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font:600 14px system-ui,sans-serif;cursor:pointer}
.card.live{border-left:4px solid var(--accent);margin-bottom:8px}
.card.live p{margin:0 0 10px}
.card.live p:last-child{margin-bottom:0}
.livehead .verdict{margin:0 8px 0 0}
a.cta{display:inline-block;padding:10px 16px;border-radius:8px;background:var(--accent);color:var(--surface);font:600 15px system-ui,sans-serif;text-decoration:none}
a.tx{font:13px system-ui,sans-serif;white-space:nowrap}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:14px}
ul.presets{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:6px}
ul.presets a{font:14px var(--mono)}
@media (max-width:640px){.figures{grid-template-columns:1fr}.bars{width:90px}}
`;

let banner: string | null = null;

/** A notice shown at the top of every page, such as "demo mode". Plain text. */
export function setBanner(text: string | null): void {
  banner = text;
}

export function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="Bursar values a Solana treasury two ways: on paper, and at what it could really be sold for.">
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
<header class="top">
  <a class="brand" href="/">Bursar<span>.</span></a>
  <span class="tag">Treasury agent for Solana multisigs</span>
</header>
${banner ? `<p class="notice">${esc(banner)}</p>` : ""}
${body}
<footer>
  <p>Powered by <a href="https://www.coingecko.com/en/api/" rel="noopener">Coingecko API</a>. On-chain data provided by <a href="https://www.geckoterminal.com" rel="noopener">GeckoTerminal</a>.</p>
  <p>Exit value, haircut and policy results are Bursar's own estimates, not Coingecko fields. Nothing here is financial advice. Hackathon project, built December 2026.</p>
</footer>
</div>
</body>
</html>`;
}

function lookupForm(value = ""): string {
  return `<form class="lookup" action="/report" method="get" onsubmit="var b=this.querySelector('button');b.disabled=true;b.textContent='Valuing… up to 30 seconds'">
  <input name="address" value="${esc(value)}" placeholder="Solana wallet or vault address" aria-label="Solana wallet or vault address" autocomplete="off" spellcheck="false" required>
  <button type="submit">Value this treasury</button>
</form>`;
}

export interface Preset {
  address: string;
  label: string;
}

/** What the home page says about the running agent. `latestCaseHtml` is already-escaped HTML. */
export interface HomeAgent {
  address: string;
  intervalMinutes: number;
  verdict: { text: string; ok: boolean };
  latestCaseHtml: string | null;
}

export function renderHome(options: { presets: Preset[]; error?: string; address?: string; agent?: HomeAgent }): string {
  const presets = options.presets.length
    ? `<p class="hint">Or try one of these public addresses:</p>
<ul class="presets">${options.presets
        .map((p) => `<li><a href="/report/${esc(p.address)}">${esc(shortAddress(p.address))}</a> <span class="small">${esc(p.label)}</span></li>`)
        .join("")}</ul>`
    : "";
  const agent = options.agent;
  return layout(
    "Bursar: a treasury agent for Solana multisigs",
    `<h1>A treasury agent for Solana multisigs</h1>
<p class="lead">Bursar watches a team's Squads treasury against the team's own written policy. It values each holding at what it could really be sold for, using pool data from the Coingecko API. When the policy breaks, it drafts the fix as a Squads proposal, works it out with the signers, and executes once they approve. It can never vote.</p>
${options.error ? `<p class="error" role="alert">${esc(options.error)}</p>` : ""}
${
      agent
        ? `<div class="card live">
<p class="livehead"><span class="verdict ${agent.verdict.ok ? "pass" : "fail"}">${esc(agent.verdict.text)}</span> Live on Solana mainnet, watching <a class="addr" href="/report/${esc(agent.address)}">${esc(shortAddress(agent.address))}</a> every ${esc(agent.intervalMinutes)} minutes.</p>
${agent.latestCaseHtml ? `<p><span class="small">Latest case:</span> ${agent.latestCaseHtml}</p>` : `<p class="small">No policy breach has been confirmed yet.</p>`}
<p><a class="cta" href="/agent">See every case, message and transaction</a></p>
<p class="small">Hackathon demo video (2:45): <a href="https://youtu.be/qw5FrReRjgo">youtu.be/qw5FrReRjgo</a> · Code: <a href="https://github.com/Rijyel38/bursar">github.com/Rijyel38/bursar</a></p>
</div>`
        : ""
    }
<h2>What could a treasury actually be sold for?</h2>
<p class="small">A dashboard values a treasury at price times balance. For a thinly traded token, that number cannot be realised: selling moves the price. Paste any Solana address to see its paper value next to its exit value, and how it would stand against a spending policy.</p>
<div class="card">
${lookupForm(options.address)}
<p class="hint">Read-only. Nothing is signed and no wallet is connected. A large wallet takes a few seconds the first time.</p>
${presets}
</div>
<h2>How the estimate works</h2>
<p class="small">For each holding, Bursar looks up the token's pools through the Coingecko API and counts only what a seller would really receive: liquidity in USDC, USDT or SOL. Pools with a fixed price curve are valued from their balances. Concentrated pools are valued from traded volume over the selling period. For coins Coingecko lists, volume on all venues counts too, and the report shows the onchain-only figure beside it: what a multisig can sell without an exchange account. These are Bursar's estimates, not Coingecko figures.</p>`,
  );
}

function holdingRow(row: ValuedHolding, largestPaper: number): string {
  const paperWidth = largestPaper > 0 ? Math.max(1, (row.paperUsd / largestPaper) * 100) : 0;
  const exitWidth = largestPaper > 0 ? (row.exitUsd / largestPaper) * 100 : 0;
  const assessed = row.kind === "token" || row.kind === "stablecoin";
  const haircut = row.paperUsd > 0 ? 1 - row.exitUsd / row.paperUsd : 0;
  const onchain = row.onchainExitUsd ?? row.exitUsd;
  // True when volume on other venues, not the pools, is what makes this holding sellable.
  const usedVenues = row.kind === "token" && row.exitUsd > onchain + 0.005;
  const note =
    row.kind === "stablecoin"
      ? "counted as cash"
      : row.kind === "unpriced"
        ? "no price available"
        : row.kind === "dust"
          ? "under $1, not assessed"
          : row.kind === "not-assessed"
            ? "not assessed"
            : [
                `${row.poolsCounted} of ${row.poolsCounted + row.poolsIgnored} pools counted`,
                usedVenues ? `trades ${usd(row.venueVolume24hUsd ?? 0)} a day on all venues` : "",
                row.priceSource === "pool" ? "priced from its pool" : "",
              ]
                .filter(Boolean)
                .join("; ");
  const sources = row.sources.map((id) => `<a href="#${esc(id)}">${esc(id)}</a>`).join("");
  return `<tr>
  <td class="sym">${esc(row.holding.symbol)}</td>
  <td>${usd(row.paperUsd)}</td>
  <td>${assessed ? usd(row.exitUsd) : "n/a"}</td>
  <td>${assessed && haircut > 0.0005 ? `<span class="cut">−${percent(haircut)}</span>` : assessed ? "0%" : ""}</td>
  <td>${assessed ? usd(onchain) : ""}</td>
  <td><span class="bars" aria-hidden="true"><div class="bar" style="width:${paperWidth.toFixed(2)}%"></div><div class="bar exit" style="width:${exitWidth.toFixed(2)}%"></div></span></td>
  <td class="note">${esc(note)}</td>
  <td class="src">${sources}</td>
</tr>`;
}

function ruleItem(result: RuleResult): string {
  return `<li><span class="badge ${result.passed ? "pass" : "fail"}">${result.passed ? "Pass" : "Fail"}</span><span>${esc(result.summary)}</span></li>`;
}

function sourceItem(e: Evidence): string {
  return `<li id="${esc(e.id)}"><b>${esc(e.id)}</b> GET ${esc(e.path)} <span>· ${esc(e.fetchedAt)}</span></li>`;
}

export interface ReportExtras {
  /** The report is checked against this treasury's own policy, not the example. */
  ownPolicy?: boolean;
  /** The address holds Bursar's disclosed test token. */
  holdsTestToken?: boolean;
}

export function renderReport(report: Report, cached: boolean, extras: ReportExtras = {}): string {
  const { valuation, check, policy, evidence } = report;
  const onchainExit = valuation.onchainExitUsd ?? valuation.exitUsd;
  const lost = (sellable: number) => (valuation.paperUsd > 0 ? Math.max(0, 1 - sellable / valuation.paperUsd) : 0);
  const gapShare = lost(valuation.exitUsd);
  const onchainGapShare = lost(onchainExit);
  const venuesMatter = valuation.exitUsd > onchainExit + 0.005;
  const largestPaper = Math.max(0, ...valuation.holdings.map((h) => h.paperUsd));
  const shown = valuation.holdings.filter((h) => h.kind !== "dust").slice(0, 60);
  const hidden = valuation.holdings.length - shown.length;
  const empty = valuation.holdings.length === 0;

  return layout(
    `Bursar report: ${shortAddress(valuation.address)}`,
    `<p class="addr">${esc(valuation.address)}</p>
<h1>${empty ? "Nothing found at this address" : `On paper ${usd(valuation.paperUsd)}. Sellable ${usd(valuation.exitUsd)}.`}</h1>
<p class="lead">${
      empty
        ? "Coingecko returned no token balances for this address on Solana."
        : venuesMatter
          ? `Selling over ${valuation.options.horizonDays} days, an estimated ${percent(gapShare)} of the paper value could not be realised. Through onchain pools alone, without an exchange account, ${percent(onchainGapShare)} could not.`
          : `Selling over ${valuation.options.horizonDays} days, an estimated ${percent(gapShare)} of the paper value could not be realised.`
    }</p>
${extras.holdsTestToken ? `<p class="notice">${esc(TEST_TOKEN_DISCLOSURE)}</p>` : ""}
<div class="figures">
  <div class="figure"><div class="label">Paper value</div><div class="value">${usd(valuation.paperUsd)}</div><div class="sub">balance × price</div></div>
  <div class="figure exit"><div class="label">Exit value (Bursar estimate)</div><div class="value">${usd(valuation.exitUsd)}</div><div class="sub">${gapShare > 0.0005 ? `−${percent(gapShare)} · ` : ""}every venue Coingecko tracks</div></div>
  <div class="figure${onchainGapShare > 0.0005 ? " gap" : ""}"><div class="label">Onchain pools only (Bursar estimate)</div><div class="value">${usd(onchainExit)}</div><div class="sub">${onchainGapShare > 0.0005 ? `−${percent(onchainGapShare)} · ` : ""}what a multisig can sell by itself</div></div>
</div>
<p class="small attribution">Balances, prices, pool data and volumes: powered by <a href="https://www.coingecko.com/en/api/" rel="noopener">Coingecko API</a>. The two exit values are Bursar's estimates, not Coingecko figures.</p>

<h2>Policy check</h2>
${
      extras.ownPolicy
        ? `<p class="small">Checked against <b>${esc(policy.name)}</b>, this treasury's own written policy, with declared spending of ${usd(policy.monthlyBurnUsd)} a month. <a href="/agent">Bursar's agent watches this treasury against it.</a></p>`
        : `<p class="small">Checked against <b>${esc(policy.name)}</b> with spending of ${usd(policy.monthlyBurnUsd)} a month. This is an example; a real team writes its own.</p>
<form class="burn" method="get" action="/report/${esc(valuation.address)}">
  <label for="burn">This treasury's monthly spending, in USD</label>
  <input id="burn" name="burn" type="number" min="1" step="any" inputmode="decimal" value="${esc(policy.monthlyBurnUsd)}" required>
  <button type="submit">Check again</button>
</form>`
    }
<span class="verdict ${check.passed ? "pass" : "fail"}">${check.passed ? "Within policy" : "Outside policy"}</span>
<p class="small">Runway on paper: <b>${months(check.paperRunwayMonths)}</b>. Runway at exit value: <b>${months(check.exitRunwayMonths)}</b>.</p>
<ul class="rules">${check.results.map(ruleItem).join("")}</ul>

${renderProposal(report)}

<h2>Holdings</h2>
<div class="legend"><span><i style="background:var(--paper)"></i>Paper value</span><span><i style="background:var(--exit)"></i>Exit value</span></div>
<div class="tablewrap">
<table>
<thead><tr><th>Asset</th><th>Paper</th><th>Exit (est.)</th><th>Haircut</th><th>Onchain only</th><th></th><th>Basis</th><th>Sources</th></tr></thead>
<tbody>${shown.map((row) => holdingRow(row, largestPaper)).join("")}</tbody>
</table>
</div>
${hidden > 0 ? `<p class="small">${hidden} smaller holding${hidden === 1 ? "" : "s"} not shown.</p>` : ""}
${valuation.notAssessedUsd > 0 ? `<p class="small">${usd(valuation.notAssessedUsd)} of holdings were over the lookup limit and are counted as zero at exit.</p>` : ""}
<p class="small"><b>Exit value</b> is the larger of two estimates: what the token's onchain pools would return, and, for a coin Coingecko lists, ${percent(valuation.options.volumeShare)} of its daily traded volume on all venues for each of the ${valuation.options.horizonDays} days. <b>Onchain only</b> counts the pools alone. That is what a multisig can sell without opening an exchange account, and it is the figure Bursar's agent sizes its proposals with.</p>
<p class="small">Powered by <a href="https://www.coingecko.com/en/api/" rel="noopener">Coingecko API</a>. Valued at ${esc(valuation.valuedAt)}${cached ? " (served from a 5-minute cache)" : ""}.</p>

<h2>Sources</h2>
<p class="small">Every figure above comes from these ${evidence.length} Coingecko API calls. The ids match the Sources column.</p>
<ol class="sources">${evidence.map(sourceItem).join("")}</ol>

<h2>Value another treasury</h2>
<div class="card">${lookupForm()}</div>`,
  );
}

export function renderMessage(title: string, message: string): string {
  return layout(title, `<h1>${esc(title)}</h1><p class="lead">${esc(message)}</p><div class="card">${lookupForm()}</div>`);
}
