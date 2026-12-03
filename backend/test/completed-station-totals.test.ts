const assert = require("assert");
const { completedStationVoteTotals } = require("../src/results/station-standing");

export {};

const provisional = [
  { contestCandidateId: "a", votesReceived: 10 },
  { contestCandidateId: "b", votesReceived: 20 },
  { contestCandidateId: "c", votesReceived: 70 },
  { contestCandidateId: "d", votesReceived: 300 },
];
const corrected = [
  { contestCandidateId: "a", votesReceived: 10 },
  { contestCandidateId: "b", votesReceived: 20 },
  { contestCandidateId: "c", votesReceived: 70 },
  { contestCandidateId: "d", votesReceived: 290 },
];

const open = completedStationVoteTotals({
  countingCompleted: false,
  finalEntries: corrected,
  provisionalEntries: provisional,
});
assert.strictEqual(open.useFinal, false);
assert.strictEqual(open.totalReportedVotes, 400);
assert.strictEqual(open.votesByContestant.get("d"), 300);

const completed = completedStationVoteTotals({
  countingCompleted: true,
  finalEntries: corrected,
  provisionalEntries: provisional,
});
assert.strictEqual(completed.useFinal, true);
assert.strictEqual(completed.totalReportedVotes, 390);
assert.strictEqual(completed.votesByContestant.get("d"), 290);
assert.strictEqual(completed.votesByContestant.get("a"), 10);

const unchanged = completedStationVoteTotals({
  countingCompleted: true,
  finalEntries: [],
  provisionalEntries: provisional,
});
assert.strictEqual(unchanged.useFinal, false);
assert.strictEqual(unchanged.totalReportedVotes, 400);

console.log("completed station totals passed");
