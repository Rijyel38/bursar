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
import { Agent } from "./agent.js";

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

type Step = { tool: string; input?: Record<string, unknown> } | { say: string };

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

test("in reply to a signer, a smaller sale can be drafted and the draft opened", async () => {
  const { agent, actions, store } = setup([
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 1.54, reason: "fix" } },
    { say: "Drafted." },
    { tool: "draft_swap_proposal", input: { asset: "SOL", sell_usd: 0.77, reason: "signer asked for half" } },
    { tool: "open_proposal_for_voting" },
    { say: "Opened." },
  ]);
  await agent.onBreach("min_stablecoin_runway_months", "x");
  const reply = await agent.onSignerMessage("Signer 1", "I know it leaves us short. Do half and open it.");
  assert.equal(reply, "Opened.");
  assert.equal(actions.drafted.length, 2);
  assert.deepEqual(actions.activated, [2]);
  assert.ok(store.recentLog(VAULT).some((l) => l.kind === "opened" && /Signer 1/.test(l.message)));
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
