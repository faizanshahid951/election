import assert from "node:assert/strict";
import { defaultPartyElectionId, resolvePartyOverviewElection, type PartyElectionChoice } from "./partyElectionDefault.ts";

const now = new Date(2026, 11, 13, 15, 0, 0);

function byTitle(rows: Array<PartyElectionChoice & { title: string }>) {
  return [...rows].sort((left, right) => left.title.localeCompare(right.title));
}

const numbered = byTitle([
  { id: "e1", title: "Election 1", status: "ARCHIVED", date: "2026-01-01T00:00:00.000Z" },
  { id: "e2", title: "Election 2", status: "DRAFT", date: "2026-12-01T00:00:00.000Z" },
  { id: "e3", title: "Election 3", status: "POLLING_CONCLUDED", date: "2026-11-01T00:00:00.000Z" },
  { id: "e4", title: "Election 4", status: "POLLING_ACTIVE", date: "2026-12-04T00:00:00.000Z" },
  { id: "e5", title: "Election 5", status: "SCHEDULED", date: "2026-12-18T00:00:00.000Z" },
  { id: "e6", title: "Election 6", status: "SCHEDULED", date: "2026-12-28T00:00:00.000Z" },
  { id: "e7", title: "Election 7", status: "ARCHIVED", date: "2026-08-01T00:00:00.000Z" },
  { id: "e8", title: "Election 8", status: "DRAFT", date: "2026-12-13T00:00:00.000Z" },
  { id: "e9", title: "Election 9", status: "POLLING_CONCLUDED", date: "2026-10-01T00:00:00.000Z" },
  { id: "e10", title: "Election 10", status: "SCHEDULED", date: "2026-12-20T00:00:00.000Z" },
]);

assert.equal(numbered[0].id, "e1");
assert.equal(defaultPartyElectionId(numbered, now), "e4");
assert.equal(resolvePartyOverviewElection("", numbered, now), "e4");
assert.equal(resolvePartyOverviewElection(undefined, numbered, now), "e4");
assert.equal(resolvePartyOverviewElection("all", numbered, now), "all");
assert.equal(resolvePartyOverviewElection("e9", numbered, now), "e9");
assert.equal(resolvePartyOverviewElection("missing", numbered, now), "e4");
assert.equal(resolvePartyOverviewElection("missing", [], now), "all");
assert.equal(resolvePartyOverviewElection("e9", [], now), "all");

const severalPolling = byTitle([
  { id: "e4", title: "Election 4", status: "POLLING_ACTIVE", date: "2026-12-01T00:00:00.000Z" },
  { id: "e7", title: "Election 7", status: "POLLING_ACTIVE", date: "2026-12-12T00:00:00.000Z" },
  { id: "e1", title: "Election 1", status: "SCHEDULED", date: "2026-12-13T00:00:00.000Z" },
]);
assert.equal(defaultPartyElectionId(severalPolling, now), "e7");

const upcoming = [
  { id: "e2", status: "SCHEDULED", date: "2026-12-01T00:00:00.000Z" },
  { id: "e4", status: "SCHEDULED", date: "2026-12-20T00:00:00.000Z" },
  { id: "e6", status: "SCHEDULED", date: "2026-12-15T00:00:00.000Z" },
  { id: "e1", status: "DRAFT", date: "2026-12-14T00:00:00.000Z" },
  { id: "e3", status: "ARCHIVED", date: "2026-12-13T00:00:00.000Z" },
];
assert.equal(defaultPartyElectionId(upcoming, now), "e6");

const todayScheduled = [
  { id: "e8", status: "SCHEDULED", date: "2026-12-20T00:00:00.000Z" },
  { id: "e4", status: "SCHEDULED", date: "2026-12-13T00:00:00.000Z" },
];
assert.equal(defaultPartyElectionId(todayScheduled, now), "e4");

const pastScheduled = [
  { id: "e4", status: "SCHEDULED", date: "2026-11-01T00:00:00.000Z" },
  { id: "e6", status: "SCHEDULED", date: "2026-12-01T00:00:00.000Z" },
  { id: "e1", status: "POLLING_CONCLUDED", date: "2026-12-12T00:00:00.000Z" },
];
assert.equal(defaultPartyElectionId(pastScheduled, now), "e6");

const closedOnly = byTitle([
  { id: "e4", title: "Election 4", status: "POLLING_CONCLUDED", date: "2026-12-04T00:00:00.000Z" },
  { id: "e1", title: "Election 1", status: "ARCHIVED", date: "2026-01-01T00:00:00.000Z" },
]);
assert.equal(closedOnly[0].id, "e1");
assert.equal(defaultPartyElectionId(closedOnly, now), "e1");
assert.equal(defaultPartyElectionId([], now), "all");

const undatedPolling = [
  { id: "e1", status: "SCHEDULED", date: "2026-12-13T00:00:00.000Z" },
  { id: "e4", status: "POLLING_ACTIVE", date: null },
];
assert.equal(defaultPartyElectionId(undatedPolling, now), "e4");

console.log("party election default checks passed");
