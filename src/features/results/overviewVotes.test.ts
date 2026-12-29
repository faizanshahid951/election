import assert from "node:assert/strict";
import { formatTileMargin, formatVoteShare, liveVoteTotals, performanceStanding, shareOfRegisteredVoters } from "./candidateOverviewMath.ts";

const oneElection = liveVoteTotals([
  { electionId: "ge", constituencyId: "a", registeredVoters: 1000, ownVotes: 10, totalReportedVotes: 40 },
  { electionId: "ge", constituencyId: "b", registeredVoters: 500, ownVotes: 5, totalReportedVotes: 10 },
  { electionId: "ge", constituencyId: "c", registeredVoters: 250, ownVotes: null, totalReportedVotes: null },
  { electionId: "ge", constituencyId: "a", registeredVoters: 1000, ownVotes: 99, totalReportedVotes: 99 },
]);
assert.equal(oneElection.registeredVoters, 1750);
assert.equal(oneElection.ownVotes, 15);
assert.equal(oneElection.totalVotes, 50);
assert.equal(oneElection.share, "30%");

const missing = liveVoteTotals([{ electionId: "ge", constituencyId: "a", registeredVoters: null, ownVotes: null, totalReportedVotes: null }]);
assert.equal(missing.registeredVoters, null);
assert.equal(missing.ownVotes, null);
assert.equal(missing.totalVotes, null);
assert.equal(missing.share, null);

const zeroTotal = liveVoteTotals([{ electionId: "ge", constituencyId: "a", registeredVoters: 0, ownVotes: 0, totalReportedVotes: 0 }]);
assert.equal(zeroTotal.registeredVoters, 0);
assert.equal(zeroTotal.ownVotes, 0);
assert.equal(zeroTotal.totalVotes, 0);
assert.equal(zeroTotal.share, null);

const explicitZero = liveVoteTotals([{ electionId: "ge", ownVotes: 0, totalReportedVotes: 8 }]);
assert.equal(explicitZero.share, "0%");
assert.equal(formatVoteShare(10, 30), "33.3%");

const mixedElections = liveVoteTotals([
  { electionId: "ge", ownVotes: 10, totalReportedVotes: 20 },
  { electionId: "be", ownVotes: 4, totalReportedVotes: 8 },
]);
assert.equal(mixedElections.registeredVoters, null);
assert.equal(mixedElections.ownVotes, null);
assert.equal(mixedElections.totalVotes, null);
assert.equal(mixedElections.share, null);

assert.equal(performanceStanding("disputed", "1st"), "disputed");
assert.equal(performanceStanding("disputed", "=1st"), "disputed");
assert.equal(performanceStanding("disputed", "2nd"), "disputed");
assert.equal(performanceStanding("disputed", null), "disputed");
assert.equal(performanceStanding("ahead", "1st"), "ahead");
assert.equal(performanceStanding("behind", "2nd"), "behind");
assert.equal(performanceStanding("tied", "=1st"), "tied");
assert.equal(performanceStanding("waiting", null), "waiting");

assert.equal(formatTileMargin(4820, "ahead"), "+4,820");
assert.equal(formatTileMargin(-1250, "behind"), "−1,250");
assert.equal(formatTileMargin(0, "tied"), "0");
assert.equal(formatTileMargin(null, "waiting"), "—");
assert.equal(formatTileMargin(null, "ahead"), "—");
assert.equal(formatTileMargin(4820, "disputed"), "+4,820");
assert.equal(formatTileMargin(null, "disputed"), "—");

assert.equal(shareOfRegisteredVoters(12, 241598), "0.005%");
assert.equal(shareOfRegisteredVoters(0, 1000), "0%");
assert.equal(shareOfRegisteredVoters(10, 0), "—");
assert.equal(shareOfRegisteredVoters(10, null), "—");
assert.equal(shareOfRegisteredVoters(null, 1000), "—");

console.log("overview vote checks passed");
