import assert from "node:assert/strict";
import test from "node:test";
import { assemblyResultKind, assemblyResultSummary } from "./assemblyResultCounts.ts";

test("assembly result summary follows the constituency standing", () => {
  const counts = assemblyResultSummary([
    { state: "ahead" },
    { state: "ahead" },
    { state: "behind" },
    { state: "tied" },
    { state: "disputed" },
    { state: "waiting" },
    { state: "waiting" },
  ]);

  assert.deepEqual(counts, { ahead: 2, behind: 1, equal: 1, incomplete: 2, disputed: 1 });
  assert.equal(counts.ahead + counts.behind + counts.equal + counts.incomplete + counts.disputed, 7);
});

test("assembly result cards highlight the same tiles they count", () => {
  assert.equal(assemblyResultKind("ahead"), "ahead");
  assert.equal(assemblyResultKind("behind"), "behind");
  assert.equal(assemblyResultKind("tied"), "equal");
  assert.equal(assemblyResultKind("waiting"), "incomplete");
  assert.equal(assemblyResultKind("disputed"), "disputed");
});
