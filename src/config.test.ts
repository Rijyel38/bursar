import { test } from "node:test";
import assert from "node:assert/strict";
import { mask } from "./config.js";

test("mask hides all but the last four characters", () => {
  assert.equal(mask("abcdefgh1234"), "****1234");
});

test("mask handles missing and short values", () => {
  assert.equal(mask(undefined), "(not set)");
  assert.equal(mask("abc"), "****");
});
