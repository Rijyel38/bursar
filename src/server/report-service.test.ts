import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePolicy } from "../policy/policy.js";
import { BusyError, InvalidAddressError, isSolanaAddress, RateLimiter, ReportService, type Report } from "./report-service.js";

const VAULT = "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
const OTHER = "F2oFq81Z7nBmQJ7b8UJJrCHJWpajvRNtTGBCm4Z39ntF";
const THIRD = "2ngp4fCYUT2HV8Jk91c5xXBWZb1gn6KjmH9kxNN9nvfy";
const policy = parsePolicy("monthly_burn_usd: 10\n");
const fakeReport = (address: string) => ({ valuation: { address } }) as unknown as Report;

test("address validation accepts real addresses and rejects everything else", () => {
  assert.equal(isSolanaAddress(VAULT), true);
  assert.equal(isSolanaAddress("not-an-address"), false);
  assert.equal(isSolanaAddress(""), false);
  assert.equal(isSolanaAddress("<script>alert(1)</script>"), false);
});

test("an invalid address is refused before any work is done", async () => {
  let calls = 0;
  const service = new ReportService({ apiKey: "k", policy, compute: async (a) => (calls++, fakeReport(a)) });
  await assert.rejects(service.get("nope"), InvalidAddressError);
  assert.equal(calls, 0);
});

test("a repeated address is served from the cache", async () => {
  let calls = 0;
  const service = new ReportService({ apiKey: "k", policy, compute: async (a) => (calls++, fakeReport(a)) });
  await service.get(VAULT);
  await service.get(VAULT);
  assert.equal(calls, 1);
  assert.equal(service.isCached(VAULT), true);
});

test("two requests for the same address at once share one computation", async () => {
  let calls = 0;
  const service = new ReportService({
    apiKey: "k",
    policy,
    compute: async (a) => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return fakeReport(a);
    },
  });
  await Promise.all([service.get(VAULT), service.get(VAULT)]);
  assert.equal(calls, 1);
});

test("requests beyond the concurrency limit are told to retry", async () => {
  const service = new ReportService({
    apiKey: "k",
    policy,
    maxConcurrent: 2,
    compute: async (a) => {
      await new Promise((r) => setTimeout(r, 30));
      return fakeReport(a);
    },
  });
  const first = service.get(VAULT);
  const second = service.get(OTHER);
  await assert.rejects(service.get(THIRD), BusyError);
  await Promise.all([first, second]);
});

test("a failed computation is not cached", async () => {
  let calls = 0;
  const service = new ReportService({
    apiKey: "k",
    policy,
    compute: async (a) => {
      if (calls++ === 0) throw new Error("upstream failed");
      return fakeReport(a);
    },
  });
  await assert.rejects(service.get(VAULT), /upstream failed/);
  await service.get(VAULT);
  assert.equal(calls, 2);
});

test("the rate limiter allows a burst up to the limit, then refuses until the window passes", () => {
  const limiter = new RateLimiter(2, 1000);
  assert.equal(limiter.allow("ip", 0), true);
  assert.equal(limiter.allow("ip", 10), true);
  assert.equal(limiter.allow("ip", 20), false);
  assert.equal(limiter.allow("other", 20), true);
  assert.equal(limiter.allow("ip", 1500), true);
});

test("new reports stop when the day's data budget is spent, and start again the next day", async () => {
  let clock = Date.UTC(2026, 11, 10, 12, 0, 0);
  const costly = (address: string) => ({ valuation: { address }, evidence: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}` })) }) as unknown as Report;
  const service = new ReportService({ apiKey: "k", policy, compute: async (a) => costly(a), dailyCallBudget: 70, now: () => new Date(clock) });
  await service.get(VAULT); // 40 calls spent
  await service.get(OTHER); // 80 spent: the budget is checked before a report, not after
  await assert.rejects(service.get(THIRD), BusyError);
  await service.get(VAULT); // already loaded, so it still opens
  clock += 24 * 3600_000;
  await service.get(THIRD);
});
