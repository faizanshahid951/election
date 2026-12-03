const assert = require("assert");
const { assignmentError, capacityExceeded, districtAllowed } = require("../src/stations/station-assignment");

export {};

const contest = {
  electionId: "11111111-1111-4111-8111-111111111111",
  electionTypeId: "22222222-2222-4222-8222-222222222222",
  constituencyId: "33333333-3333-4333-8333-333333333333",
};

const match = {
  electionId: contest.electionId,
  electionTypeId: contest.electionTypeId,
  constituencyId: contest.constituencyId,
};

assert.strictEqual(assignmentError(contest, {}), null);
assert.strictEqual(assignmentError(contest, match), null);
assert.strictEqual(
  assignmentError(contest, { electionId: contest.electionId }),
  "Election, election type, and constituency are required.",
);
assert.strictEqual(
  assignmentError(contest, { ...match, constituencyId: "44444444-4444-4444-8444-444444444444" }),
  "The election, election type, and constituency do not match.",
);
assert.strictEqual(
  assignmentError(contest, { ...match, electionTypeId: "55555555-5555-4555-8555-555555555555" }),
  "The election, election type, and constituency do not match.",
);
assert.strictEqual(districtAllowed(["Lahore", "Kasur"], "Kasur"), true);
assert.strictEqual(districtAllowed(["Lahore", "Kasur"], "Karachi"), false);
assert.strictEqual(capacityExceeded(40, 10, 100), false);
assert.strictEqual(capacityExceeded(40, 61, 100), true);
assert.strictEqual(capacityExceeded(100, 0, 100), false);
console.log("station assignment validation passed");
