import { test } from "node:test";
import assert from "node:assert/strict";
import type { MonitorEvent } from "../monitor/monitor.js";
import { parsePolicy } from "../policy/policy.js";
import type { Report } from "../server/report-service.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import { TurnFailedError, type Agent } from "../agent/agent.js";
import { Bot } from "./bot.js";
import { TelegramClient, type IncomingMessage } from "./client.js";
import { parseSigners } from "./signers.js";

const VAULT = "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
const S1 = "F2oFq81Z7nBmQJ7b8UJJrCHJWpajvRNtTGBCm4Z39ntF";
const S2 = "2ngp4fCYUT2HV8Jk91c5xXBWZb1gn6KjmH9kxNN9nvfy";
const policy = parsePolicy("monthly_burn_usd: 1\nrules:\n  min_stablecoin_runway_months: 2\n");

const result = {
  rule: "min_stablecoin_runway_months" as const,
  passed: false,
  actual: 1.1,
  limit: 2,
  summary: "Stablecoins cover 1.1 months of spending; the policy asks for at least 2.",
  sources: ["c1"],
};

const report: Report = {
  valuation: { address: VAULT, valuedAt: "t", holdings: [], paperUsd: 190.7, exitUsd: 16.01, stablecoinUsd: 1.1, notAssessedUsd: 0, options: DEFAULT_EXIT_OPTIONS },
  check: { policyName: policy.name, passed: false, results: [result], paperRunwayMonths: 190.7, exitRunwayMonths: 16.01 },
  policy,
  evidence: [],
};

const event: MonitorEvent = {
  type: "breach-confirmed",
  result,
  report,
  breach: {
    id: 1, address: VAULT, key: result.rule, status: "confirmed", openedAt: "t", lastSeenAt: "t", confirmedAt: "t", resolvedAt: null,
    failures: 2, passes: 0, summary: result.summary, actual: 1.1, limit: 2,
  },
};

/** A Telegram client whose network is replaced; records what would be sent. */
function fakeTelegram(failFor: number[] = []) {
  const sent: { chatId: number; text: string }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    assert.ok(String(url).endsWith("/sendMessage"));
    const body = JSON.parse(String(init?.body)) as { chat_id: number; text: string };
    if (failFor.includes(body.chat_id)) return new Response(JSON.stringify({ ok: false, description: "blocked" }), { status: 403 });
    sent.push({ chatId: body.chat_id, text: body.text });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  }) as typeof fetch;
  return { telegram: new TelegramClient("123:secret-token", impl), sent };
}

const message = (fromId: number, text: string, isPrivateChat = true): IncomingMessage => ({
  updateId: 1, chatId: fromId, fromId, fromName: "x", isPrivateChat, text, sentAt: new Date(),
});

test("the signer list is parsed strictly", () => {
  const signers = parseSigners(`111|Signer 1|${S1}; 222|Signer 2|${S2}`);
  assert.deepEqual(signers.map((s) => s.telegramId), [111, 222]);
  assert.deepEqual(parseSigners(""), []);
  assert.throws(() => parseSigners(`abc|Signer 1|${S1}`), /numeric Telegram user id/);
  assert.throws(() => parseSigners("111|Signer 1|not-an-address"), /valid Solana address/);
});

test("a breach is announced to each signer once, with paper and sellable value", async () => {
  const { telegram, sent } = fakeTelegram();
  // One person holding both signer roles gets one message.
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1};111|Signer 2|${S2};222|Other|${S2}`), latestReport: () => report });
  await bot.announce(event);
  assert.deepEqual(sent.map((s) => s.chatId), [111, 222]);
  assert.match(sent[0]?.text ?? "", /Stablecoins cover 1\.1 months/);
  assert.match(sent[0]?.text ?? "", /On paper: \$190\.70/);
  assert.match(sent[0]?.text ?? "", /Sellable: \$16\.01/);
  assert.match(sent[0]?.text ?? "", /Nothing has been proposed or signed/);
  assert.match(sent[0]?.text ?? "", /Coingecko API/);
});

test("one signer who cannot be reached does not stop the others, and the token never reaches the log", async () => {
  const { telegram, sent } = fakeTelegram([111]);
  const logged: string[] = [];
  const bot = new Bot({
    telegram,
    signers: parseSigners(`111|Signer 1|${S1};222|Signer 2|${S2}`),
    latestReport: () => report,
    log: (entry) => logged.push(entry.message),
  });
  await bot.announce(event);
  assert.deepEqual(sent.map((s) => s.chatId), [222]);
  assert.ok(logged.some((m) => /Could not deliver/.test(m)));
  assert.ok(!logged.join(" ").includes("secret-token"));
});

test("someone who is not a signer is refused and learns nothing about the treasury", async () => {
  const { telegram } = fakeTelegram();
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1}`), latestReport: () => report });
  const reply = await bot.handle(message(999, "/status"));
  assert.match(reply ?? "", /only take instructions from this treasury's signers/);
  assert.ok(!(reply ?? "").includes("$"));
});

test("a signer gets the current position; group chats are ignored", async () => {
  const { telegram, sent } = fakeTelegram();
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1}`), latestReport: () => report, reportUrl: "https://bursar.example/report/x" });
  const reply = await bot.handle(message(111, "/status"));
  assert.match(reply ?? "", /outside policy/);
  assert.match(reply ?? "", /https:\/\/bursar\.example\/report\/x/);
  assert.equal(await bot.handle(message(111, "/status", false)), null);
  assert.equal(sent.length, 1);
});

// A stand-in for the agent, to test what the bot does with its answers.
function stubAgent(behaviour: Partial<Record<"onSignerMessage" | "onBreach" | "followProposal" | "closeCase", () => unknown>>) {
  return {
    hasOpenCase: () => true,
    hasUnansweredCase: () => false,
    onBreach: async () => behaviour.onBreach?.() ?? "x",
    onSignerMessage: async () => behaviour.onSignerMessage?.() ?? null,
    followProposal: async () => behaviour.followProposal?.() ?? null,
    closeCase: () => behaviour.closeCase?.() ?? null,
  } as unknown as Agent;
}

test("the agent's replies and its execution notice carry the attribution", async () => {
  const { telegram, sent } = fakeTelegram();
  const agent = stubAgent({ onSignerMessage: () => "Half would leave 1.82 months [c1].", followProposal: () => "Proposal 5 was approved and I have executed it." });
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1}`), latestReport: () => report, agent });
  await bot.handle(message(111, "do half"));
  await bot.followOnce();
  assert.equal(sent.length, 2);
  for (const delivered of sent) assert.match(delivered.text, /Powered by Coingecko API/);
});

test("when a turn fails after acting, the signer is told what was done, not that nothing changed", async () => {
  const { telegram } = fakeTelegram();
  const failing = stubAgent({
    onSignerMessage: () => {
      throw new TurnFailedError("API 529", ["drafted proposal 6 (a sale of 0.007 SOL, not open for voting)"]);
    },
  });
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1}`), latestReport: () => report, agent: failing });
  const reply = await bot.handle(message(111, "do half")) ?? "";
  assert.match(reply, /Before it failed, I had drafted proposal 6/);
  assert.ok(!/Nothing (was|has been) changed/.test(reply));
});

test("when a breach ends with a proposal still open, the resolution message says to reject it", async () => {
  const { telegram, sent } = fakeTelegram();
  const agent = stubAgent({ closeCase: () => "Proposal 5 is still open for voting, but the treasury is back within policy without it. Please reject it in Squads. I will not execute it." });
  const bot = new Bot({ telegram, signers: parseSigners(`111|Signer 1|${S1}`), latestReport: () => report, agent });
  await bot.announce({ type: "breach-resolved", breach: { ...event.breach, status: "resolved" }, report });
  assert.match(sent[0]?.text ?? "", /Back within policy/);
  assert.match(sent[0]?.text ?? "", /Please reject it in Squads/);
});

test("the client reports each message's time and remembers its place in the queue", async () => {
  const stored: number[] = [];
  const impl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const asked = JSON.parse(String(init?.body)) as { offset: number };
    const updates = asked.offset <= 41 ? [{ update_id: 41, message: { from: { id: 111, is_bot: false }, chat: { id: 111, type: "private" }, date: 1796888811, text: "go ahead" } }] : [];
    return new Response(JSON.stringify({ ok: true, result: updates }), { status: 200 });
  }) as typeof fetch;
  const client = new TelegramClient("123:secret", { fetchImpl: impl, initialOffset: 41, onOffset: (offset) => stored.push(offset) });
  const first = await client.nextMessages(0);
  assert.equal(first[0]?.sentAt.toISOString(), "2026-12-10T07:46:51.000Z");
  assert.deepEqual(stored, [42]);
  assert.deepEqual(await client.nextMessages(0), [], "the same message is not delivered twice");

  // After a restart, a client started from the stored place skips it too.
  const restarted = new TelegramClient("123:secret", { fetchImpl: impl, initialOffset: stored.at(-1) });
  assert.deepEqual(await restarted.nextMessages(0), []);
});
