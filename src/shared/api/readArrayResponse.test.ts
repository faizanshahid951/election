import assert from "node:assert/strict";
import test from "node:test";
import { readArrayResponse, readNamedArray, readNamedRecordArray, readRecordArray, UNEXPECTED_LIST_RESPONSE } from "./readArrayResponse.ts";

test("a valid empty list stays empty", () => {
  assert.deepEqual(readArrayResponse([]), []);
  assert.deepEqual(readNamedArray({ stations: [] }, "stations"), []);
});

test("a valid populated list is returned unchanged", () => {
  const rows = [{ id: "1" }, { id: "2" }];
  assert.equal(readArrayResponse(rows), rows);
  assert.equal(readNamedArray({ stations: rows }, "stations"), rows);
});

test("a malformed or missing list is rejected", () => {
  assert.throws(() => readArrayResponse({ items: [] }), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readArrayResponse(null), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readArrayResponse(undefined), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readNamedArray({ stations: {} }, "stations"), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readNamedArray({}, "stations"), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readNamedArray(null, "stations"), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readNamedArray(undefined, "stations"), { message: UNEXPECTED_LIST_RESPONSE });
});

test("null or non-object records are rejected", () => {
  assert.throws(() => readRecordArray([null]), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readRecordArray(["NA-100"]), { message: UNEXPECTED_LIST_RESPONSE });
  assert.throws(() => readNamedRecordArray({ stations: [null] }, "stations"), { message: UNEXPECTED_LIST_RESPONSE });
  assert.deepEqual(readRecordArray([{ id: "1" }]), [{ id: "1" }]);
});
