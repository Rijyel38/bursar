import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPath, CoingeckoClient, CoingeckoError } from "./client.js";

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; key: string | null }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(url), key: headers.get("x-cg-pro-api-key") });
    const next = responses.shift();
    if (!next) throw new Error("unexpected call");
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  return { impl, calls };
}

test("buildPath sorts parameters and drops empty ones", () => {
  assert.equal(buildPath("/x", { b: 2, a: "one", skip: undefined, empty: "" }), "/x?a=one&b=2");
  assert.equal(buildPath("/x"), "/x");
});

test("a live call records evidence without the API key", async () => {
  const { impl, calls } = fakeFetch([{ status: 200, body: { ok: true } }]);
  const client = new CoingeckoClient({ apiKey: "secret-key", fetchImpl: impl, minIntervalMs: 0 });
  const result = await client.get<{ ok: boolean }>("/simple/price", { ids: "solana", vs_currencies: "usd" });

  assert.deepEqual(result, { id: "c1", data: { ok: true } });
  assert.equal(calls[0]?.key, "secret-key");
  assert.equal(client.evidence.length, 1);
  assert.equal(client.evidence[0]?.path, "/simple/price?ids=solana&vs_currencies=usd");
  assert.ok(!JSON.stringify(client.evidence).includes("secret-key"));
});

test("a rate-limited call is retried", async () => {
  const { impl, calls } = fakeFetch([
    { status: 429, body: {} },
    { status: 200, body: { ok: true } },
  ]);
  const client = new CoingeckoClient({ apiKey: "k", fetchImpl: impl, minIntervalMs: 0 });
  const result = await client.get<{ ok: boolean }>("/x");
  assert.equal(result.data.ok, true);
  assert.equal(calls.length, 2);
});

test("a client error throws with its status", async () => {
  const { impl } = fakeFetch([{ status: 401, body: { error: "bad key" } }]);
  const client = new CoingeckoClient({ apiKey: "k", fetchImpl: impl, minIntervalMs: 0 });
  await assert.rejects(client.get("/x"), (error: unknown) => error instanceof CoingeckoError && error.status === 401);
});

test("a recorded call replays without the network or a key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bursar-rec-"));
  const { impl } = fakeFetch([{ status: 200, body: { price: 61.4 } }]);
  const recorder = new CoingeckoClient({ apiKey: "k", mode: "record", recordingDir: dir, fetchImpl: impl, minIntervalMs: 0 });
  await recorder.get("/simple/price", { ids: "solana" });

  const never = (async () => {
    throw new Error("replay must not touch the network");
  }) as unknown as typeof fetch;
  const replayer = new CoingeckoClient({ mode: "replay", recordingDir: dir, fetchImpl: never });
  const result = await replayer.get<{ price: number }>("/simple/price", { ids: "solana" });

  assert.equal(result.data.price, 61.4);
  assert.equal(replayer.evidence[0]?.replayed, true);
  await assert.rejects(replayer.get("/not/recorded"), /No recording/);
});
