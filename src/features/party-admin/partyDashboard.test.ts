import assert from "node:assert/strict";
import test from "node:test";
import { UNEXPECTED_LIST_RESPONSE } from "../../shared/api/readArrayResponse.ts";
import { readDashboardRows } from "./partyDashboardRows.ts";

test("valid dashboard rows are returned unchanged", () => {
  const rows = [{ contestId: "c1" }, { contestId: "c2" }];
  assert.equal(readDashboardRows({ rows }), rows);
});

test("a valid empty dashboard stays empty", () => {
  assert.deepEqual(readDashboardRows({ rows: [] }), []);
});

test("malformed dashboard payloads are rejected", () => {
  assert.throws(() => readDashboardRows(null), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows(undefined), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows({}), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows({ rows: {} }), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows([]), { message: UNEXPECTED_LIST_RESPONSE });
});

test("null or incomplete dashboard records are rejected", () => {
  assert.throws(() => readDashboardRows({ rows: [null] }), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows({ rows: [{ contestId: 1 }] }), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readDashboardRows({ rows: [{ election: "GE-2024" }] }), { message: UNEXPECTED_LIST_RESPONSE });
});
