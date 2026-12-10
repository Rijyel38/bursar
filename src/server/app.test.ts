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

test("unknown pages return 404 and the health check answers", async () => {
  const { app } = appWith([]);
  assert.equal((await app.request("/nope")).status, 404);
  assert.equal((await app.request("/health")).status, 200);
});
