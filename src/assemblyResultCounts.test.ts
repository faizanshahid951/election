import assert from "node:assert/strict";
import test from "node:test";
import { assemblyResultSummary } from "./assemblyResultCounts";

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
