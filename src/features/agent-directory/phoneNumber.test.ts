import assert from "node:assert/strict";
import test from "node:test";
import { agentPhoneError, normalizeAgentPhone } from "./phoneNumber";

test("Pakistani numbers normalize to E.164", () => {
  assert.equal(normalizeAgentPhone("03001234567"), "+923001234567");
  assert.equal(normalizeAgentPhone("0300-123-4567"), "+923001234567");
  assert.equal(normalizeAgentPhone("+92 300 1234567"), "+923001234567");
  assert.equal(normalizeAgentPhone("00923001234567"), "+923001234567");
  assert.equal(normalizeAgentPhone("923001234567"), "+923001234567");
});

test("international numbers keep their country code", () => {
  assert.equal(normalizeAgentPhone("+1 415 555 2671"), "+14155552671");
  assert.equal(normalizeAgentPhone("00442079460958"), "+442079460958");
  assert.equal(normalizeAgentPhone("+971501234567"), "+971501234567");
});

test("empty, alphabetic, and malformed numbers are rejected", () => {
  for (const value of ["", "   ", "abc", "0300abc1234567", "12345", "0300123", "+999123456789", "++923001234567"]) {
    assert.equal(typeof agentPhoneError(value), "string");
  }
});
