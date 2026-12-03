const assert = require("assert");
const { stationForm45Attachment } = require("../src/results/station-standing");

export {};

const party = {
  id: "party-report",
  evidenceStatus: "EVIDENCE_PENDING",
  evidenceFiles: [],
  verificationStatus: "UNVERIFIED",
};
const finalResult = {
  id: "final-result",
  evidenceStatus: "EVIDENCE_ATTACHED",
  evidenceFiles: [{ id: "photo-1", createdAt: "2026-12-03T00:00:00.000Z" }],
  verificationStatus: "UNVERIFIED",
  form45ValidVotes: null,
  stationDiscrepancy: false,
};

const attached = stationForm45Attachment({ party, finalResult });
assert.strictEqual(attached.form45EvidenceStatus, "Form-45 Attached");
assert.strictEqual(attached.evidenceReviewStatus, "Attached");
assert.strictEqual(attached.evidenceFiles[0].submissionId, "final-result");
assert.strictEqual(attached.evidenceFiles[0].id, "photo-1");

const pending = stationForm45Attachment({
  party,
  finalResult: { id: "final-result", evidenceStatus: "EVIDENCE_PENDING", evidenceFiles: [] },
});
assert.strictEqual(pending.form45EvidenceStatus, "Form-45 Pending");
assert.strictEqual(pending.evidenceReviewStatus, "Pending");
assert.deepStrictEqual(pending.evidenceFiles, []);

const verified = stationForm45Attachment({
  party,
  finalResult: { ...finalResult, verificationStatus: "VERIFIED" },
});
assert.strictEqual(verified.evidenceReviewStatus, "Verified");
assert.strictEqual(verified.form45EvidenceStatus, "Form-45 Attached");

const disputed = stationForm45Attachment({
  party,
  finalResult: { ...finalResult, verificationStatus: "DISPUTED" },
});
assert.strictEqual(disputed.evidenceReviewStatus, "Attached");

console.log("form45 attachment status passed");
