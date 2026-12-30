import assert from "node:assert/strict";
import { stationCandidatePlace } from "./stationTiles.ts";

const lines = [
  { votes: 300, isOwn: true },
  { votes: 70, isOwn: false },
  { votes: 20, isOwn: false },
  { votes: 10, isOwn: false },
];

const first = stationCandidatePlace(lines, false);
assert.equal(first.kind, "leading");
assert.equal(first.rank, "1st");
assert.equal(first.votes, 300);
assert.equal(first.margin, 230);
assert.equal(first.share, "75%");

const tiedFirst = stationCandidatePlace(
  [
    { votes: 40, isOwn: true },
    { votes: 40, isOwn: false },
    { votes: 10, isOwn: false },
  ],
  false,
);
assert.equal(tiedFirst.kind, "tied");
assert.equal(tiedFirst.rank, "=1st");

const tiedSecond = stationCandidatePlace(
  [
    { votes: 20, isOwn: true },
    { votes: 50, isOwn: false },
    { votes: 20, isOwn: false },
  ],
  false,
);
assert.equal(tiedSecond.kind, "trailing");
assert.equal(tiedSecond.rank, "=2nd");
assert.equal(tiedSecond.share, "22.2%");

const third = stationCandidatePlace(
  [
    { votes: 5, isOwn: true },
    { votes: 9, isOwn: false },
    { votes: 8, isOwn: false },
  ],
  false,
);
assert.equal(third.kind, "trailing");
assert.equal(third.rank, "3rd");

const waiting = stationCandidatePlace([{ votes: null, isOwn: true }], false);
assert.equal(waiting.kind, "unreported");
assert.equal(waiting.rank, null);
assert.equal(waiting.margin, null);

const solo = stationCandidatePlace([{ votes: 55, isOwn: true }], false);
assert.equal(solo.kind, "leading");
assert.equal(solo.margin, null);

const tiedMargin = stationCandidatePlace(
  [
    { votes: 12, isOwn: true },
    { votes: 12, isOwn: false },
  ],
  false,
);
assert.equal(tiedMargin.margin, 0);

const disputed = stationCandidatePlace(lines, true);
assert.equal(disputed.kind, "disputed");
assert.equal(disputed.rank, "1st");
assert.equal(disputed.votes, 300);
assert.equal(disputed.margin, 230);

const corrected = stationCandidatePlace(
  lines.map((row) => (row.isOwn ? { ...row, votes: 290 } : row)),
  false,
);
assert.equal(corrected.votes, 290);
assert.equal(corrected.rank, "1st");
assert.equal(corrected.share, "74.4%");

console.log("station tile ranking passed");
