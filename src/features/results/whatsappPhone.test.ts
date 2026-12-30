import assert from "node:assert/strict";
import { test } from "node:test";
import { whatsappNumber } from "./whatsappPhone";

test("Pakistan numbers become the international WhatsApp form", () => {
  assert.equal(whatsappNumber("03001234567"), "923001234567");
  assert.equal(whatsappNumber("0300-123-4567"), "923001234567");
  assert.equal(whatsappNumber("+923001234567"), "923001234567");
  assert.equal(whatsappNumber("+92 300 1234567"), "923001234567");
  assert.equal(whatsappNumber("00923001234567"), "923001234567");
  assert.equal(whatsappNumber("923001234567"), "923001234567");
});

test("foreign numbers keep their own country code", () => {
  assert.equal(whatsappNumber("+1 415 555 2671"), "14155552671");
  assert.equal(whatsappNumber("00442079460958"), "442079460958");
  assert.equal(whatsappNumber("+971501234567"), "971501234567");
});

test("missing and invalid numbers do not open WhatsApp", () => {
  assert.equal(whatsappNumber(null), null);
  assert.equal(whatsappNumber(""), null);
  assert.equal(whatsappNumber("   "), null);
  assert.equal(whatsappNumber("abc"), null);
  assert.equal(whatsappNumber("12345"), null);
  assert.equal(whatsappNumber("0300123"), null);
});
