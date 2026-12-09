import { test } from "node:test";
import assert from "node:assert/strict";
import { deviationPercent } from "./price.js";

test("deviation is zero when the quote matches the reference", () => {
  assert.equal(deviationPercent(100, 100), 0);
});

test("deviation is negative when the quote is worse than the reference", () => {
  assert.equal(deviationPercent(98, 100), -2);
});

test("deviation is positive when the quote is better than the reference", () => {
  assert.equal(deviationPercent(101, 100), 1);
});
