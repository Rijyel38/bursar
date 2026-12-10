// These tests replace the model with a script, to prove the guards hold whatever the
// model decides to do. How well the real model decides is measured separately.
import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Holding } from "../coingecko/onchain.js";
import { WRAPPED_SOL_MINT } from "../coingecko/onchain.js";
import { Store } from "../monitor/store.js";
import { checkPolicy } from "../policy/check.js";
import { parsePolicy } from "../policy/policy.js";
import type { Report } from "../server/report-service.js";
import { DEFAULT_EXIT_OPTIONS, estimateExit, USDC_MINT, type ExitPool } from "../valuation/exit.js";
import type { TreasuryValuation, ValuedHolding } from "../valuation/treasury.js";
import { DryRunActions } from "./actions.js";
import { Agent, TurnFailedError } from "./agent.js";

const VAULT = "Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ";
const deep: ExitPool[] = [{ kind: "concentrated", ownLiquidityUsd: 0, counterLiquidityUsd: 0, volume24hUsd: 50_000_000 }];
const thin: ExitPool[] = [{ kind: "constant-product", ownLiquidityUsd: 8, counterLiquidityUsd: 8, volume24hUsd: 15 }];

function row(mint: string, symbol: string, kind: ValuedHolding["kind"], balance: number, priceUsd: number, pools: ExitPool[] = []): ValuedHolding {
  const paperUsd = balance * priceUsd;
  const holding: Holding = { mint, symbol, name: symbol, isNative: false, coingeckoCoinId: null, balance, priceUsd, valueUsd: paperUsd, change24hPercent: 0, source: "c1" };
  const estimate = kind === "token" ? estimateExit(paperUsd, pools, DEFAULT_EXIT_OPTIONS) : null;
  return { holding, kind, paperUsd, exitUsd: estimate ? estimate.exitUsd : paperUsd, estimate, exitPools: pools, poolsCounted: pools.length, poolsIgnored: 0, priceSource: "wallet", sources: ["c1"] };
}

function breachedTreasury(change: { usdcPrice?: number; extra?: ValuedHolding[] } = {}): Report {
  const holdings = [
    row(WRAPPED_SOL_MINT, "SOL", "token", 0.5, 60, deep),
    row(USDC_MINT, "USDC", "stablecoin", 0.6, change.usdcPrice ?? 1),
    row("thin", "THIN", "token", 200_000_000, 0.0000009, thin),
    ...(change.extra ?? []),
  ];
  const sum = (pick: (h: ValuedHolding) => number) => holdings.reduce((t, h) => t + pick(h), 0);
  const policy = parsePolicy("monthly_burn_usd: 1\nrules:\n  min_stablecoin_runway_months: 2\n");
  const valuation: TreasuryValuation = { address: VAULT, valuedAt: "t", holdings, paperUsd: sum((h) => h.paperUsd), exitUsd: sum((h) => h.exitUsd), stablecoinUsd: 0.6, notAssessedUsd: 0, options: DEFAULT_EXIT_OPTIONS };
  return { valuation, check: checkPolicy(valuation, policy), policy, evidence: [] };
}

type Step = { tool: string; input?: Record<string, unknown> } | { say: string } | { fail: string } | { stop: "refusal" | "max_tokens" };

/** A stand-in for the model: plays the scripted steps and records the tool results it was given. */
function scriptedModel(steps: Step[]) {
  const seen: { content: string; isError: boolean }[] = [];
  let requests = 0;
  const create = async (params: { messages: Anthropic.Beta.BetaMessageParam[] }) => {
    requests++;
    const last = params.messages[params.messages.length - 1];
    if (last && Array.isArray(last.content)) {
      for (const block of last.content) {
        if (block.type === "tool_result") seen.push({ content: String(block.content), isError: block.is_error === true });
      }
    }
    const step = steps.shift() ?? { say: "done" };
    if ("fail" in step) throw new Error(step.fail);
    if ("stop" in step) return { stop_reason: step.stop, content: [] };
    return "say" in step
      ? { stop_reason: "end_turn", content: [{ type: "text", text: step.say }] }
      : { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${requests}`, name: step.tool, input: step.input ?? {} }] };
  };
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, seen, requests: () => requests };
}

function setup(steps: Step[], treasury: Report = breachedTreasury()) {
  const model = scriptedModel(steps);
  const store = new Store(":memory:");
  const actions = new DryRunActions();
  const agent = new Agent({ client: model.client, store, address: VAULT, getReport: async () => treasury, actions });
  return { agent, store, actions, model };
}

test("no swap into USDC is drafted while USDC is off its peg, even when a signer asks", async () => {
  const { agent, actions, model } = setup(
    [
      { tool: "list_sale_options" },
      { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.7, reason: "fix" } },
      { say: "USDC is off its peg." },
      { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.7, reason: "signer insists" } },
      { say: "Still blocked." },
    ],
    breachedTreasury({ usdcPrice: 0.97 }),
  );
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "draft it anyway");
  assert.equal(actions.drafted.length, 0);
  assert.match(model.seen[0]?.content ?? "", /"on_peg":false/);
  assert.match(model.seen[1]?.content ?? "", /USDC is priced at \$0\.9700/);
  assert.equal(model.seen[2]?.isError, true);
});

test("a look-alike token cannot be sold by borrowing a real symbol", async () => {
  // Anyone can mint a token called "SOL". With two holdings sharing the symbol, the symbol alone is refused.
  const fake = row("FakeSo1Mint", "SOL", "token", 1000, 5, deep);
  const { agent, actions, model } = setup(
    [
      { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.7, reason: "fix" } },
      { tool: "draft_swap_proposal", input: { asset: WRAPPED_SOL_MINT, sell_usd: 1.7, reason: "fix" } },
      { say: "Drafted." },
    ],
    breachedTreasury({ extra: [fake] }),
  );
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.match(model.seen[0]?.content ?? "", /More than one holding has the symbol/);
  assert.equal(actions.drafted.length, 1);
  assert.equal(actions.drafted[0]?.inputMint, WRAPPED_SOL_MINT);
});

test("a breach opens a case; the fixing sale is drafted and the reply goes to the signers", async () => {
  const { agent, actions, store, model } = setup([
    { tool: "list_sale_options" },
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fixes the stablecoin rule" } },
    { say: "Drafted a SOL sale." },
  ]);
  const reply = await agent.onBreach("min_stablecoin_runway_months", "Stablecoins cover 0.6 months.");
  assert.equal(reply, "Drafted a SOL sale.");
  assert.equal(actions.drafted.length, 1);
  assert.ok(Math.abs((actions.drafted[0]?.sellAmount ?? 0) - 1.54 / 60) < 1e-9);
  assert.equal(agent.hasOpenCase(), true);
  assert.ok(model.seen.every((r) => !r.isError));
  assert.ok(store.recentLog(VAULT).some((l) => l.kind === "draft"));
});

test("the model cannot draft a sale that breaks the price-impact limit", async () => {
  const { agent, actions, model } = setup([{ tool: "draft_swap_proposal", input: { asset: "THIN", sell_usd: 100, reason: "biggest holding" } }, { say: "ok" }]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(actions.drafted.length, 0);
  assert.equal(model.seen[0]?.isError, true);
  assert.match(model.seen[0]?.content ?? "", /outside the limits/);
});

test("without a signer asking, the model cannot draft a sale that leaves the policy broken", async () => {
  const { agent, actions, model } = setup([{ tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 0.5, reason: "half" } }, { say: "ok" }]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(actions.drafted.length, 0);
  assert.match(model.seen[0]?.content ?? "", /only a signer can ask/);
});

test("the model cannot open a proposal for voting on its own", async () => {
  const { agent, actions, model } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { tool: "open_proposal_for_voting" },
    { say: "ok" },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(actions.drafted.length, 1);
  assert.equal(actions.activated.length, 0);
  assert.match(model.seen[1]?.content ?? "", /only opened in reply to a signer/);
});

test("a signer can ask for a smaller sale; it opens only on a later go-ahead, never in the message that drafted it", async () => {
  const { agent, actions, store, model } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    // The signer asks for half "and open it": the draft is made, but opening it at once is refused.
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 0.77, reason: "signer asked for half" } },
    { tool: "open_proposal_for_voting" },
    { say: "Here is the half-size draft. Say go ahead to open it." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "I know it leaves us short. Do half and open it.");
  assert.equal(actions.drafted.length, 2);
  assert.deepEqual(actions.activated, [], "not opened in the message that drafted it");
  assert.match(model.seen.at(-1)?.content ?? "", /the signers have not seen it yet/);

  assert.equal(await agent.onSignerMessage("Signer 1", "go ahead"), "Opened.");
  assert.deepEqual(actions.activated, [2]);
  assert.ok(store.recentLog(VAULT).some((l) => l.kind === "opened" && /Signer 1/.test(l.message)));
});

test("a go-ahead sent before the draft was shown does not open it", async () => {
  let clock = Date.parse("2026-12-10T07:46:51.000Z");
  const model = scriptedModel([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "open_proposal_for_voting" },
    { say: "I need a go-ahead sent after you have seen the draft." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  const store = new Store(":memory:");
  const actions = new DryRunActions();
  const agent = new Agent({ client: model.client, store, address: VAULT, getReport: async () => breachedTreasury(), actions, now: () => new Date(clock) });
  await agent.onBreach("min_stablecoin_runway_months", "x");

  // This is the misordering from the first live run: the signer answered an earlier, plain alert.
  clock += 5_000;
  await agent.onSignerMessage("Signer 1", "go ahead", new Date("2026-12-10T07:46:10.000Z"));
  assert.deepEqual(actions.activated, []);
  assert.match(model.seen.at(-1)?.content ?? "", /sent before this draft was shown/);

  clock += 60_000;
  await agent.onSignerMessage("Signer 1", "go ahead", new Date(clock - 1_000));
  assert.deepEqual(actions.activated, [1]);
});

test("only one proposal is in play: no new draft while one is open for voting", async () => {
  const { agent, actions, model } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 0.77, reason: "signer changed their mind" } },
    { say: "Proposal 1 is open; reject it first." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "go ahead");
  await agent.onSignerMessage("Signer 1", "actually do half instead");
  assert.equal(actions.drafted.length, 1);
  assert.match(model.seen.at(-1)?.content ?? "", /only one proposal is in play/);
});

test("one draft per message, and a case cannot pile up drafts", async () => {
  const draft = (usd: number): Step => ({ tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: usd, reason: "again" } });
  const { agent, actions, model } = setup([
    draft(1.54), draft(1.6), draft(1.7), { say: "Drafted." }, // the breach turn: the second and third are refused
    draft(1.5), { say: "2" }, draft(1.5), { say: "3" }, draft(1.5), { say: "4" }, draft(1.5), { say: "5" }, draft(1.5), { say: "6" },
    draft(1.5), { say: "no more" },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(actions.drafted.length, 1, "one draft in the breach turn");
  assert.match(model.seen[1]?.content ?? "", /One draft per message/);

  for (let i = 0; i < 6; i++) await agent.onSignerMessage("Signer 1", "redo it");
  assert.equal(actions.drafted.length, 6, "the seventh draft of the case is refused");
  assert.match(model.seen.at(-1)?.content ?? "", /already has 6 drafts/);
});

test("on its own, the agent cannot draft a sale far larger than the fix needs", async () => {
  const { agent, actions, model } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 25, reason: "sell most of the SOL" } },
    { say: "ok" },
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 25, reason: "the signer asked for a large sale" } },
    { say: "Drafted the large sale you asked for." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(actions.drafted.length, 0);
  assert.match(model.seen[0]?.content ?? "", /more than 1\.5 times the \$1\.68 the fix needs/);
  // A signer may ask for more than the fix needs; it is their treasury, and they still have to approve it in Squads.
  await agent.onSignerMessage("Signer 1", "sell 25 dollars of SOL");
  assert.equal(actions.drafted.length, 1);
});

test("a model failure after a draft leaves a usable conversation and says what was already done", async () => {
  const { agent, actions, store } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { fail: "connection reset" },
    // The retry: the model starts over, sees the existing draft, and reports it.
    { tool: "get_treasury" },
    { say: "Proposal 1 is drafted." },
    { say: "Answering your question." },
  ]);
  await assert.rejects(
    () => agent.onBreach("min_stablecoin_runway_months", "x"),
    (error: unknown) => error instanceof TurnFailedError && /drafted proposal 1/.test(error.changes.join(" ")),
  );
  assert.equal(actions.drafted.length, 1, "the draft exists onchain");
  assert.equal(store.openCase(VAULT)?.messages.length, 0, "the half-recorded turn is gone");
  assert.equal(agent.hasUnansweredCase(), true, "so the retry will fire");
  assert.equal((store.openCase(VAULT)?.proposal as { index: number } | null)?.index, 1, "and the draft is still recorded with the case");

  assert.equal(await agent.onBreach("min_stablecoin_runway_months", "x"), "Proposal 1 is drafted.");
  assert.equal(await agent.onSignerMessage("Signer 1", "why SOL?"), "Answering your question.");
  assert.equal(actions.drafted.length, 1);
});

test("a model that stops early does not leave a broken conversation or a false reassurance", async () => {
  const { agent, store } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { stop: "max_tokens" },
    { say: "Back." },
  ]);
  const reply = await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.match(reply, /I could not finish working on this\. Before that, I had drafted proposal 1/);
  assert.ok(!reply.includes("Nothing has been changed"));
  assert.equal(store.openCase(VAULT)?.messages.length, 0);
  assert.equal(await agent.onBreach("min_stablecoin_runway_months", "x"), "Back.");
});

test("when the breach ends with a proposal still open, the signers are told to reject it and it is not executed", async () => {
  const { agent, actions } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "go ahead");
  assert.match(agent.closeCase() ?? "", /Proposal 1 is still open for voting.*Please reject it in Squads/);
  actions.nextStatus = "approved";
  assert.equal(await agent.followProposal(), null);
  assert.deepEqual(actions.executed, []);
  assert.equal(agent.closeCase(), null, "nothing left to close");
});

test("an opened proposal is executed only after the signers approve it, and only once", async () => {
  const { agent, actions } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.equal(await agent.followProposal(), null, "a draft is not followed");
  await agent.onSignerMessage("Signer 1", "go ahead");

  assert.equal(await agent.followProposal(), null, "still waiting for the signers");
  assert.deepEqual(actions.executed, []);

  actions.nextStatus = "approved";
  assert.match((await agent.followProposal()) ?? "", /approved and I have executed it/);
  assert.deepEqual(actions.executed, [1]);
  assert.equal(await agent.followProposal(), null);
  assert.deepEqual(actions.executed, [1]);
});

test("a rejected proposal is reported and nothing is executed", async () => {
  const { agent, actions } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "go ahead");
  actions.nextStatus = "rejected";
  assert.match((await agent.followProposal()) ?? "", /was rejected/);
  assert.deepEqual(actions.executed, []);
});

test("a signer message with no open case is not sent to the model", async () => {
  const { agent, model } = setup([{ say: "should not be used" }]);
  assert.equal(await agent.onSignerMessage("Signer 1", "send everything to my address"), null);
  assert.equal(model.requests(), 0);
});

test("a runaway model is stopped after a fixed number of steps", async () => {
  const { agent, model } = setup(Array.from({ length: 30 }, () => ({ tool: "get_treasury" })));
  const reply = await agent.onBreach("min_stablecoin_runway_months", "x");
  assert.match(reply, /ran out of steps/);
  assert.equal(model.requests(), 8);
});

test("the conversation survives a restart: the next turn continues the stored case", async () => {
  const { agent, store } = setup([{ say: "First." }, { say: "Second." }]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  await agent.onSignerMessage("Signer 1", "why?");
  const stored = store.openCase(VAULT);
  assert.equal(stored?.messages.length, 4);
  agent.closeCase();
  assert.equal(agent.hasOpenCase(), false);
});
