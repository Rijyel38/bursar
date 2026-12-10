// Server-rendered HTML for the public report page. No client framework: the page is
// a document, and it must load fast and work everywhere.
//
// Token names and symbols come from onchain metadata that anyone can set, so every
// value that reaches the page goes through `esc`.
import type { Evidence } from "../coingecko/client.js";
import type { RuleResult } from "../policy/check.js";
import type { ValuedHolding } from "../valuation/treasury.js";
import type { Report } from "./report-service.js";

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
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:14px}
ul.presets{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:6px}
ul.presets a{font:14px var(--mono)}
@media (max-width:640px){.figures{grid-template-columns:1fr}.bars{width:90px}}
`;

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

export function renderHome(options: { presets: Preset[]; error?: string; address?: string; agent?: boolean }): string {
  const presets = options.presets.length
    ? `<p class="hint">Or try one of these public addresses:</p>
<ul class="presets">${options.presets
        .map((p) => `<li><a href="/report/${esc(p.address)}">${esc(shortAddress(p.address))}</a> <span class="small">${esc(p.label)}</span></li>`)
        .join("")}</ul>`
    : "";
  return layout(
    "Bursar: what is a treasury really worth?",
    `<h1>What could this treasury actually be sold for?</h1>
<p class="lead">A dashboard says a treasury holds millions. Much of that can be a thinly traded token nobody could sell at that price. Paste any Solana address to see its paper value next to its exit value.</p>
${options.error ? `<p class="error" role="alert">${esc(options.error)}</p>` : ""}
<div class="card">
${lookupForm(options.address)}
<p class="hint">Read-only. Nothing is signed and no wallet is connected. A large wallet can take up to 30 seconds the first time.</p>
${presets}
</div>
${options.agent ? `<h2>The agent</h2>
<p class="small">Bursar also acts on what it finds. It watches a live Squads multisig against a written policy, drafts the fixing proposal when the policy breaks, and negotiates it with the signers. It can never vote. <a href="/agent">See the agent's decision log</a>.</p>` : ""}
<h2>How the estimate works</h2>
<p class="small">For each holding, Bursar looks up the token's pools through the Coingecko API and counts only what a seller would really receive: liquidity in USDC, USDT or SOL. Pools with a fixed price curve are valued from their balances. Concentrated pools are valued from traded volume over the selling period. The result is checked against an example policy.</p>`,
  );
}

function holdingRow(row: ValuedHolding, largestPaper: number): string {
  const paperWidth = largestPaper > 0 ? Math.max(1, (row.paperUsd / largestPaper) * 100) : 0;
  const exitWidth = largestPaper > 0 ? (row.exitUsd / largestPaper) * 100 : 0;
  const assessed = row.kind === "token" || row.kind === "stablecoin";
  const haircut = row.paperUsd > 0 ? 1 - row.exitUsd / row.paperUsd : 0;
  const note =
    row.kind === "stablecoin"
      ? "counted as cash"
      : row.kind === "unpriced"
        ? "no price available"
        : row.kind === "dust"
          ? "under $1, not assessed"
          : row.kind === "not-assessed"
            ? "not assessed"
            : `${row.poolsCounted} of ${row.poolsCounted + row.poolsIgnored} pools counted${row.priceSource === "pool" ? "; priced from its pool" : ""}`;
  const sources = row.sources.map((id) => `<a href="#${esc(id)}">${esc(id)}</a>`).join("");
  return `<tr>
  <td class="sym">${esc(row.holding.symbol)}</td>
  <td>${usd(row.paperUsd)}</td>
  <td>${assessed ? usd(row.exitUsd) : "n/a"}</td>
  <td>${assessed && haircut > 0.0005 ? `<span class="cut">−${percent(haircut)}</span>` : assessed ? "0%" : ""}</td>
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

export function renderReport(report: Report, cached: boolean): string {
  const { valuation, check, policy, evidence } = report;
  const gap = valuation.paperUsd - valuation.exitUsd;
  const gapShare = valuation.paperUsd > 0 ? gap / valuation.paperUsd : 0;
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
        : `Selling over ${valuation.options.horizonDays} days through onchain pools, an estimated ${percent(gapShare)} of the paper value could not be realised.`
    }</p>
<div class="figures">
  <div class="figure"><div class="label">Paper value</div><div class="value">${usd(valuation.paperUsd)}</div><div class="sub">balance × price</div></div>
  <div class="figure exit"><div class="label">Exit value (Bursar estimate)</div><div class="value">${usd(valuation.exitUsd)}</div><div class="sub">what pools could absorb</div></div>
  <div class="figure gap"><div class="label">Gap</div><div class="value">${gap > 0 ? "−" : ""}${usd(gap)}</div><div class="sub">${percent(gapShare)} of paper value</div></div>
</div>

<h2>Policy check</h2>
<p class="small">Checked against <b>${esc(policy.name)}</b>, with a declared burn of ${usd(policy.monthlyBurnUsd)} a month. This is an example; a real team writes its own.</p>
<span class="verdict ${check.passed ? "pass" : "fail"}">${check.passed ? "Within policy" : "Outside policy"}</span>
<p class="small">Runway on paper: <b>${months(check.paperRunwayMonths)}</b>. Runway at exit value: <b>${months(check.exitRunwayMonths)}</b>.</p>
<ul class="rules">${check.results.map(ruleItem).join("")}</ul>

<h2>Holdings</h2>
<div class="legend"><span><i style="background:var(--paper)"></i>Paper value</span><span><i style="background:var(--exit)"></i>Exit value</span></div>
<div class="tablewrap">
<table>
<thead><tr><th>Asset</th><th>Paper</th><th>Exit (est.)</th><th>Haircut</th><th></th><th>Basis</th><th>Sources</th></tr></thead>
<tbody>${shown.map((row) => holdingRow(row, largestPaper)).join("")}</tbody>
</table>
</div>
${hidden > 0 ? `<p class="small">${hidden} smaller holding${hidden === 1 ? "" : "s"} not shown.</p>` : ""}
${valuation.notAssessedUsd > 0 ? `<p class="small">${usd(valuation.notAssessedUsd)} of holdings were over the lookup limit and are counted as zero at exit.</p>` : ""}
<p class="small">Exit value counts onchain pool liquidity only. Tokens that also trade on centralised exchanges may be easier to sell than shown.</p>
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
