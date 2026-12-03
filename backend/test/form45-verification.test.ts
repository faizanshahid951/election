const assert = require("assert");
const { verificationBlockReason } = require("../src/results/station-standing");

export {};

const ready = {
  latestFinal: true,
  countingCompleted: true,
  evidenceCount: 2,
  status: "VERIFIED",
  reason: "",
};

assert.strictEqual(verificationBlockReason(ready), null);
assert.match(verificationBlockReason({ ...ready, countingCompleted: false }) || "", /Counting must be completed/);
assert.match(verificationBlockReason({ ...ready, evidenceCount: 0 }) || "", /Form-45 attachment/);
assert.match(verificationBlockReason({ ...ready, latestFinal: false }) || "", /current completed station result/);
assert.match(verificationBlockReason({ ...ready, status: "DISPUTED", reason: " " }) || "", /reason is required/);
assert.strictEqual(verificationBlockReason({ ...ready, status: "DISPUTED", reason: "Totals do not match the photo." }), null);

console.log("form45 verification rules passed");
