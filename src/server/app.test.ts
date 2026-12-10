import { test } from "node:test";
import assert from "node:assert/strict";
import type { Holding } from "../coingecko/onchain.js";
import { checkPolicy } from "../policy/check.js";
import { parsePolicy } from "../policy/policy.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import type { TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";
import { createApp } from "./app.js";
import { ReportService, type Report } from "./report-service.js";

const VAULT = "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
const OTHER = "F2oFq81Z7nBmQJ7b8UJJrCHJWpajvRNtTGBCm4Z39ntF";
const THIRD = "2ngp4fCYUT2HV8Jk91c5xXBWZb1gn6KjmH9kxNN9nvfy";
const policy = parsePolicy("name: Test policy\nmonthly_burn_usd: 10\nrules:\n  min_runway_months: 12\n");

function row(symbol: string, kind: ValuedHolding["kind"], paperUsd: number, exitUsd: number): ValuedHolding {
  const holding: Holding = {
    mint: "mint",
    symbol,
    name: symbol,
    isNative: false,
    coingeckoCoinId: null,
    balance: 1,
    priceUsd: paperUsd,
    valueUsd: paperUsd,
    change24hPercent: 0,
    source: "c1",
  };
  return { holding, kind, paperUsd, exitUsd, estimate: null, poolsCounted: 1, poolsIgnored: 0, priceSource: "wallet", sources: ["c1"] };
}

function report(address: string, holdings: ValuedHolding[]): Report {
  const valuation: TreasuryValuation = {
    address,
    valuedAt: "2026-12-10T00:00:00.000Z",
    holdings,
    paperUsd: holdings.reduce((t, h) => t + h.paperUsd, 0),
    exitUsd: holdings.reduce((t, h) => t + h.exitUsd, 0),
    onchainExitUsd: holdings.reduce((t, h) => t + (h.onchainExitUsd ?? h.exitUsd), 0),
    stablecoinUsd: 0,
    notAssessedUsd: 0,
    options: DEFAULT_EXIT_OPTIONS,
  };
  return {
    valuation,
    check: checkPolicy(valuation, policy),
    policy,
    evidence: [{ id: "c1", path: "/onchain/wallets/x/balances?networks=solana", status: 200, fetchedAt: "2026-12-10T00:00:00.000Z", replayed: false }],
  };
}

function appWith(holdings: ValuedHolding[], rateLimit = { limit: 100, windowMs: 60_000 }) {
  let computed = 0;
  const reports = new ReportService({
    apiKey: "k",
    policy,
    compute: async (address) => (computed++, report(address, holdings)),
  });
  return { app: createApp({ reports, rateLimit }), computed: () => computed };
}

test("the home page loads and carries the attribution", async () => {
  const { app } = appWith([]);
  const response = await app.request("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Powered by .*Coingecko API/);
  assert.match(html, /name="address"/);
});

test("the form redirects a valid address to its shareable report URL", async () => {
  const { app } = appWith([]);
  const response = await app.request(`/report?address=${VAULT}`);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `/report/${VAULT}`);
});

test("an invalid address gets a 400 and is not echoed as HTML", async () => {
  const { app, computed } = appWith([]);
  const response = await app.request(`/report?address=${encodeURIComponent('"><script>alert(1)</script>')}`);
  assert.equal(response.status, 400);
  const html = await response.text();
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.equal((await app.request("/report/not-an-address")).status, 400);
  assert.equal(computed(), 0);
});

test("the report shows paper value, exit value, the policy verdict and its sources", async () => {
  const { app } = appWith([row("USDC", "stablecoin", 20, 20), row("TEST", "token", 1000, 4)]);
  const response = await app.request(`/report/${VAULT}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /On paper \$1020\.00\. Sellable \$24\.00\./);
  assert.match(html, /Outside policy/);
  assert.match(html, /id="c1"/);
  assert.match(html, /Bursar estimate/);
});

test("a treasury with its own policy is checked against it, and says so", async () => {
  const reports = new ReportService({ apiKey: "k", policy, compute: async (address) => report(address, [row("USDC", "stablecoin", 20, 20)]) });
  const own = parsePolicy("name: Vault policy\nmonthly_burn_usd: 1\nrules:\n  min_runway_months: 8\n");
  const app = createApp({ reports, ownPolicies: { [VAULT]: own } });

  const mine = await (await app.request(`/report/${VAULT}`)).text();
  assert.match(mine, /Within policy/);
  assert.match(mine, /Vault policy<\/b>, this treasury's own written policy/);
  assert.ok(!mine.includes('name="burn"'), "the spending figure of a treasury with its own policy cannot be overridden");
  assert.match(await (await app.request(`/report/${VAULT}?burn=999999`)).text(), /Within policy/);

  // Any other address gets the example policy: $20 against $10 a month is 2 months, short of 12.
  assert.match(await (await app.request(`/report/${OTHER}`)).text(), /Outside policy/);
});

test("a visitor can check an address against their own monthly spending", async () => {
  const { app } = appWith([row("USDC", "stablecoin", 20, 20)]);
  assert.match(await (await app.request(`/report/${VAULT}`)).text(), /Outside policy/);
  const cheaper = await (await app.request(`/report/${VAULT}?burn=1`)).text();
  assert.match(cheaper, /Within policy/);
  assert.match(cheaper, /name="burn"[^>]*value="1"/);
  // Nonsense is ignored and the example figure is used.
  for (const bad of ["abc", "-5", "0", "1e99"]) {
    assert.match(await (await app.request(`/report/${VAULT}?burn=${bad}`)).text(), /Outside policy/, bad);
  }
  const body = (await (await app.request(`/api/report/${VAULT}?burn=1`)).json()) as { check: { passed: boolean } };
  assert.equal(body.check.passed, true);
});

test("a report that includes the test token carries its disclosure", async () => {
  const withToken = row("DONOTBUY", "token", 183, 6);
  withToken.holding.mint = "JDjEMAZy2c7UfaBqjfwAE9Lm1MSzNZpU96jvKqPVuMdb";
  const { app } = appWith([withToken]);
  assert.match(await (await app.request(`/report/${VAULT}`)).text(), /a test token created for Bursar&#39;s demo/);
  const body = (await (await app.request(`/api/report/${VAULT}`)).json()) as { disclosure?: string };
  assert.match(body.disclosure ?? "", /no value and is not for sale/);

  const { app: plain } = appWith([row("USDC", "stablecoin", 20, 20)]);
  assert.ok(!(await (await plain.request(`/report/${VAULT}`)).text()).includes("test token created"));
});

test("onchain-only value is shown beside the all-venues exit value", async () => {
  const listed = row("JTO", "token", 400_000, 400_000);
  listed.onchainExitUsd = 91_000;
  listed.venueVolume24hUsd = 12_200_000;
  const { app } = appWith([listed]);
  const html = await (await app.request(`/report/${VAULT}`)).text();
  assert.match(html, /On paper \$400,000\. Sellable \$400,000\./);
  assert.match(html, /Through onchain pools alone, without an exchange account, 77\.3% could not/);
  assert.match(html, /trades \$12\.20M a day on all venues/);
});

test("token names from onchain metadata are escaped", async () => {
  const { app } = appWith([row('<img src=x onerror="alert(1)">', "token", 50, 10)]);
  const html = await (await app.request(`/report/${VAULT}`)).text();
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;img src=x"));
});

test("the JSON API returns the same report with attribution", async () => {
  const { app } = appWith([row("USDC", "stablecoin", 20, 20)]);
  const response = await app.request(`/api/report/${VAULT}`);
  assert.equal(response.status, 200);
  const body = (await response.json()) as { valuation: { paperUsd: number }; attribution: string; cached: boolean };
  assert.equal(body.valuation.paperUsd, 20);
  assert.match(body.attribution, /Coingecko API/);
});

test("new reports are rate limited per visitor, but cached ones are always served", async () => {
  const { app } = appWith([row("USDC", "stablecoin", 20, 20)], { limit: 2, windowMs: 60_000 });
  assert.equal((await app.request(`/report/${VAULT}`)).status, 200);
  assert.equal((await app.request(`/report/${OTHER}`)).status, 200);
  assert.equal((await app.request(`/report/${THIRD}`)).status, 429);
  assert.equal((await app.request(`/report/${VAULT}`)).status, 200);
});

test("the test token metadata says plainly that it is a test and not for sale", async () => {
  const { app } = appWith([]);
  const response = await app.request("/test-token.json", {
    headers: { host: "bursar.example", "x-forwarded-proto": "https" },
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as { name: string; symbol: string; description: string; image: string };
  assert.match(body.name, /TEST-DO-NOT-BUY/);
  assert.ok(body.name.length <= 32 && body.symbol.length <= 10, "must fit the onchain metadata limits");
  assert.match(body.description, /no value/);
  assert.equal(body.image, "https://bursar.example/test-token.svg");
  const image = await app.request("/test-token.svg");
  assert.equal(image.headers.get("content-type"), "image/svg+xml");
});

test("the agent page shows the decision log, escapes free text, and is absent without a monitor", async () => {
  const reports = new ReportService({ apiKey: "k", policy, compute: async (address) => report(address, []) });
  const status = () => ({
    address: VAULT,
    policy,
    intervalMinutes: 5,
    agent: "live: creates real proposals; cannot vote",
    telegram: "on",
    openBreaches: [],
    recentBreaches: [],
    recentChecks: [{ id: 1, address: VAULT, at: "2026-12-10T07:51:11.000Z", ok: true, paperUsd: 188, exitUsd: 11.7, stablecoinUsd: 2.03, passed: true, failedRules: [], error: null }],
    log: [
      { id: 3, at: "2026-12-10T07:49:01.000Z", address: VAULT, kind: "executed", message: "Executed proposal 5 after the signers approved it.", data: null },
      { id: 2, at: "2026-12-10T07:47:00.000Z", address: VAULT, kind: "signer", message: 'Signer 1: <script>alert("x")</script> do half', data: null },
      { id: 1, at: "2026-12-10T07:46:40.000Z", address: VAULT, kind: "tool", message: "price_sale", data: { input: { symbol: "SOL", sell_usd: 0.22 } } },
    ],
    proposal: null,
  });
  const app = createApp({ reports, monitorStatus: status });
  const response = await app.request("/agent");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Within policy/);
  assert.match(html, /Executed proposal 5/);
  assert.match(html, /Priced a specific sale/);
  assert.ok(!html.includes('<script>alert("x")</script>'));
  assert.match(html, /It cannot vote, approve or transfer/);
  assert.match(await (await app.request("/")).text(), /href="\/agent"/);

  const { app: bare } = appWith([]);
  assert.equal((await bare.request("/agent")).status, 404);
});

test("the agent page groups the log into cases, with the outcome and transaction links; the home page leads with it", async () => {
  const reports = new ReportService({ apiKey: "k", policy, compute: async (address) => report(address, []) });
  const tx = "https://solscan.io/tx/3UfU1zFRuFoYx5YpCevwNfefN5BUQP3MzzDWatTcyV5mSAxALenY11BvfEsDRoNvVHY3SiTsS6mW37FaavJhcQZo";
  const entry = (id: number, at: string, kind: string, message: string, data: unknown = null) => ({ id, at: `2026-12-10T${at}.000Z`, address: VAULT, kind, message, data });
  const status = () => ({
    address: VAULT,
    policy,
    intervalMinutes: 5,
    agent: "live: creates real proposals; cannot vote",
    telegram: "on",
    openBreaches: [],
    recentBreaches: [],
    recentChecks: [],
    cases: [
      {
        id: 1,
        breachKey: "min_stablecoin_runway_months",
        status: "closed" as const,
        openedAt: "2026-12-10T07:39:12.000Z",
        updatedAt: "2026-12-10T07:56:11.000Z",
        proposal: { index: 5, status: "executed", symbol: "SOL", sellAmount: 0.00702, quotedProceedsUsd: 0.426, url: tx, dryRun: false },
      },
    ],
    log: [
      entry(9, "09:00:00", "refused", "A message from someone who is not a signer was refused."),
      entry(8, "07:56:11", "breach-resolved", "Back within policy: min_stablecoin_runway_months."),
      entry(7, "07:49:01", "executed", "Executed proposal 5 after the signers approved it.", { transaction: tx }),
      entry(6, "07:47:18", "opened", "Opened proposal 5 for voting, on Signer 1's go-ahead.", { transaction: "javascript:alert(1)" }),
      entry(5, "07:46:43", "draft", "Drafted proposal 5: sell 0.007020 SOL."),
      entry(4, "07:46:40", "evidence", "Valued the treasury from 5 Coingecko API calls.", { calls: [{ id: "c1", path: "/onchain/wallets/x/balances", fetchedAt: "2026-12-10T07:46:39.000Z" }] }),
      entry(3, "07:39:11", "breach-confirmed", "Stablecoins cover 1.6 months of spending; the policy asks for at least 2."),
      entry(2, "07:34:11", "breach-seen", "Stablecoins cover 1.6 months of spending; the policy asks for at least 2."),
    ],
    proposal: null,
  });
  const app = createApp({ reports, monitorStatus: status });
  const html = await (await app.request("/agent")).text();

  assert.match(html, /Case 1: Stablecoin cover fell below the policy/);
  assert.match(html, /<b>Proposal 5 executed:<\/b> sold 0\.007020 SOL for about \$0\.4260 of USDC/);
  assert.equal(html.split(tx).length - 1, 2, "the execution is linked from the case outcome and from its log entry");
  assert.ok(!html.includes("javascript:alert"), "only explorer links become links");
  assert.match(html, /<b>c1<\/b> GET \/onchain\/wallets\/x\/balances/);
  // The case runs from the first sighting of the breach to its resolution; the stranger's message is outside it.
  const caseHtml = html.slice(html.indexOf('<section class="case">'), html.indexOf("</section>"));
  assert.ok(caseHtml.indexOf("Breach seen") < caseHtml.indexOf("Drafted proposal") && caseHtml.indexOf("Drafted proposal") < caseHtml.indexOf("Back within policy"));
  assert.ok(!caseHtml.includes("not a signer"));
  assert.match(html, /Other log entries[\s\S]*not a signer/);
  assert.match(html, /powered by <a href="https:\/\/www\.coingecko\.com\/en\/api\/"/);

  const home = await (await app.request("/")).text();
  assert.match(home, /<h1>A treasury agent for Solana multisigs<\/h1>/);
  assert.match(home, /Latest case:<\/span> Stablecoin cover fell below the policy on 2026-12-10\. <b>Proposal 5 executed:/);
  assert.match(home, /See every case, message and transaction/);
});

test("unknown pages return 404 and the health check answers", async () => {
  const { app } = appWith([]);
  assert.equal((await app.request("/nope")).status, 404);
  assert.equal((await app.request("/health")).status, 200);
});

test("the report shows what Bursar would propose, from the agent's own sizing code", async () => {
  const proposalPolicy = parsePolicy("name: P\nmonthly_burn_usd: 1\nrules:\n  min_stablecoin_runway_months: 2\n");
  const sol = row("SOL", "token", 3.7, 3.7);
  sol.holding.mint = "So11111111111111111111111111111111111111112";
  sol.holding.priceUsd = 61.4;
  sol.holding.balance = 3.7 / 61.4;
  sol.exitPools = [{ kind: "concentrated", ownLiquidityUsd: 0, counterLiquidityUsd: 0, volume24hUsd: 50_000_000 }];
  const usdc = row("USDC", "stablecoin", 1.6, 1.6);
  const reports = new ReportService({ apiKey: "k", policy: proposalPolicy, compute: async (address) => {
    const r = report(address, [sol, usdc]);
    const valuation = { ...r.valuation, stablecoinUsd: 1.6 };
    return { ...r, valuation, policy: proposalPolicy, check: checkPolicy(valuation, proposalPolicy) };
  } });
  const html = await (await createApp({ reports }).request(`/report/${VAULT}`)).text();
  assert.match(html, /What Bursar would propose/);
  assert.match(html, /It would draft:<\/b> sell [\d.]+ SOL/);
  assert.match(html, /no model is involved/);
});
