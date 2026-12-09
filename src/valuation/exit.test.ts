import { test } from "node:test";
import assert from "node:assert/strict";
import { constantProductProceeds, estimateExit, poolKind, type ExitPool } from "./exit.js";

const close = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);

test("pool kind comes from the DEX id, and unknown DEXes are treated as concentrated", () => {
  assert.equal(poolKind("raydium"), "constant-product");
  assert.equal(poolKind("pumpswap"), "constant-product");
  assert.equal(poolKind("raydium-clmm"), "concentrated");
  assert.equal(poolKind("orca"), "concentrated");
  assert.equal(poolKind("some-new-dex"), "concentrated");
});

test("a small sale into a constant-product pool loses almost nothing", () => {
  close(constantProductProceeds(1, 1000, 1000), 0.999, 1e-3);
});

test("a sale equal to the pool's own side returns half the counter side", () => {
  close(constantProductProceeds(1000, 1000, 1000), 500);
});

test("a huge sale can never take out more than the counter side", () => {
  const proceeds = constantProductProceeds(1_000_000, 10, 10);
  assert.ok(proceeds < 10);
  assert.ok(proceeds > 9.99);
});

test("thin constant-product pool: paper value is large, exit value is capped by pool depth", () => {
  // The demo situation: a vault holds $1,000 on paper of a token whose only pool has $6 a side.
  const pool: ExitPool = { kind: "constant-product", ownLiquidityUsd: 6, counterLiquidityUsd: 6, volume24hUsd: 0 };
  const estimate = estimateExit(1000, [pool]);
  assert.ok(estimate.exitUsd < 6);
  assert.ok(estimate.haircut > 0.99);
  assert.equal(estimate.viaConcentratedUsd, 0);
  assert.equal(estimate.daysToExit, null);
});

test("zero volume does not zero out a deep constant-product pool", () => {
  // A quiet token with a deep pool must not be valued at nothing.
  const pool: ExitPool = { kind: "constant-product", ownLiquidityUsd: 1_000_000, counterLiquidityUsd: 1_000_000, volume24hUsd: 0 };
  const estimate = estimateExit(1000, [pool]);
  close(estimate.exitUsd, 999.000999, 1e-3);
});

test("withdrawing liquidity lowers the exit value with no change in price", () => {
  const before = estimateExit(1000, [{ kind: "constant-product", ownLiquidityUsd: 10, counterLiquidityUsd: 10, volume24hUsd: 0 }]);
  const after = estimateExit(1000, [{ kind: "constant-product", ownLiquidityUsd: 5, counterLiquidityUsd: 5, volume24hUsd: 0 }]);
  assert.ok(after.exitUsd < before.exitUsd);
});

test("concentrated pools use volume over the horizon, not balances", () => {
  const pool: ExitPool = { kind: "concentrated", ownLiquidityUsd: 1, counterLiquidityUsd: 1, volume24hUsd: 1000 };
  // 10% of $1,000 a day for 30 days = $3,000 of capacity.
  assert.equal(estimateExit(2000, [pool]).exitUsd, 2000);
  assert.equal(estimateExit(5000, [pool]).exitUsd, 3000);
  assert.equal(estimateExit(5000, [pool]).daysToExit, 50);
});

test("a holding larger than concentrated capacity sends the rest to constant-product pools", () => {
  const pools: ExitPool[] = [
    { kind: "concentrated", ownLiquidityUsd: 0, counterLiquidityUsd: 0, volume24hUsd: 100 }, // $300 capacity
    { kind: "constant-product", ownLiquidityUsd: 700, counterLiquidityUsd: 700, volume24hUsd: 0 },
  ];
  const estimate = estimateExit(1000, pools);
  assert.equal(estimate.viaConcentratedUsd, 300);
  assert.equal(estimate.soldIntoConstantProductUsd, 700);
  close(estimate.viaConstantProductUsd, 350);
  close(estimate.exitUsd, 650);
});

test("exit value never exceeds paper value, and no pools means no exit", () => {
  const deep: ExitPool = { kind: "concentrated", ownLiquidityUsd: 0, counterLiquidityUsd: 0, volume24hUsd: 1e9 };
  assert.equal(estimateExit(100, [deep]).exitUsd, 100);
  assert.equal(estimateExit(100, [deep]).haircut, 0);
  assert.equal(estimateExit(100, []).exitUsd, 0);
  assert.equal(estimateExit(0, [deep]).exitUsd, 0);
});
