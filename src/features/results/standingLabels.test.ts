import assert from "node:assert/strict";
import { test } from "node:test";
import { standingDisplayLabel } from "./standingLabels.ts";

test("comparison standing strings map to Ahead, Behind, and Equal", () => {
  assert.equal(standingDisplayLabel("Leading in Reported Votes"), "Ahead");
  assert.equal(standingDisplayLabel("Trailing in Reported Votes"), "Behind");
  assert.equal(standingDisplayLabel("Tied in Reported Votes"), "Equal");
});

test("pending and incomplete stay distinct from standing words", () => {
  assert.equal(standingDisplayLabel("Pending"), "Pending");
  assert.equal(standingDisplayLabel("Incomplete"), "Incomplete");
});
