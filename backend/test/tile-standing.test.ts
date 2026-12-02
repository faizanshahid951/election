const assert = require('assert');
const { constituencyTile, voteSummary } = require('../src/results/tile-standing');

const own = 'own';
const other = 'other';
const third = 'third';

function station(entries, verificationStatus = null) {
  return { verificationStatus: verificationStatus || null, entries };
}

const none = constituencyTile(own, []);
assert.deepStrictEqual(none, { standing: 'waiting', percentage: null, rank: null });

const first = constituencyTile(own, [station([{ contestantId: own, votes: 40 }])]);
assert.deepStrictEqual(first, { standing: 'ahead', percentage: '100', rank: '1st' });

const incremented = constituencyTile(own, [station([{ contestantId: own, votes: 55 }])]);
assert.deepStrictEqual(incremented, { standing: 'ahead', percentage: '100', rank: '1st' });

const opponentLeads = constituencyTile(own, [station([
  { contestantId: own, votes: 30 },
  { contestantId: other, votes: 45 },
])]);
assert.deepStrictEqual(opponentLeads, { standing: 'behind', percentage: '40', rank: '2nd' });

const regained = constituencyTile(own, [station([
  { contestantId: own, votes: 60 },
  { contestantId: other, votes: 45 },
])]);
assert.deepStrictEqual(regained, { standing: 'ahead', percentage: '57.1', rank: '1st' });

const tied = constituencyTile(own, [station([
  { contestantId: own, votes: 45 },
  { contestantId: other, votes: 45 },
])]);
assert.deepStrictEqual(tied, { standing: 'tied', percentage: '50', rank: '=1st' });

const aheadOfEach = constituencyTile(own, [station([
  { contestantId: own, votes: 10 },
  { contestantId: other, votes: 4 },
  { contestantId: third, votes: 6 },
])]);
assert.deepStrictEqual(aheadOfEach, { standing: 'ahead', percentage: '50', rank: '1st' });

const missingIsNotZero = constituencyTile(own, [station([{ contestantId: own, votes: 12 }])]);
assert.strictEqual(missingIsNotZero.standing, 'ahead');
assert.notStrictEqual(missingIsNotZero.percentage, '0');

const supersededIgnored = constituencyTile(own, [
  station([{ contestantId: own, votes: 70 }, { contestantId: other, votes: 20 }]),
]);
assert.deepStrictEqual(supersededIgnored, { standing: 'ahead', percentage: '77.8', rank: '1st' });

const twoStations = constituencyTile(own, [
  station([{ contestantId: own, votes: 10 }]),
  station([{ contestantId: own, votes: 5 }, { contestantId: other, votes: 20 }]),
]);
assert.deepStrictEqual(twoStations, { standing: 'behind', percentage: '42.9', rank: '2nd' });

const disputed = constituencyTile(own, [
  station([{ contestantId: own, votes: 10 }], 'DISPUTED'),
]);
assert.deepStrictEqual(disputed, { standing: 'disputed', percentage: '100', rank: '1st' });

const noOwn = constituencyTile(own, [station([{ contestantId: other, votes: 8 }])]);
assert.deepStrictEqual(noOwn, { standing: 'waiting', percentage: null, rank: null });

const tiedSecond = constituencyTile(own, [station([
  { contestantId: own, votes: 8 },
  { contestantId: other, votes: 10 },
  { contestantId: third, votes: 8 },
])]);
assert.deepStrictEqual(tiedSecond, { standing: 'behind', percentage: '30.8', rank: '=2nd' });

const thirdPlace = constituencyTile(own, [station([
  { contestantId: own, votes: 5 },
  { contestantId: other, votes: 10 },
  { contestantId: third, votes: 10 },
])]);
assert.strictEqual(thirdPlace.rank, '3rd');

const suffixes = [11, 12, 13, 21].map((place) => {
  const entries = [{ contestantId: own, votes: 1 }];
  for (let index = 0; index < place - 1; index += 1) entries.push({ contestantId: `higher-${index}`, votes: 2 });
  return constituencyTile(own, [station(entries)]).rank;
});
assert.deepStrictEqual(suffixes, ['11th', '12th', '13th', '21st']);

const summary = voteSummary(own, [
  station([{ contestantId: own, votes: 10 }, { contestantId: other, votes: 4 }]),
  station([{ contestantId: own, votes: 3 }, { contestantId: third, votes: 7 }]),
], { [other]: 'Nearest', [third]: 'Other' });
assert.deepStrictEqual(summary, {
  ownVotes: 13,
  strongestOpponentVotes: 7,
  strongestOpponentName: 'Other',
  margin: 6,
  totalVotes: 24,
});

const firstStation = [station([{ contestantId: own, votes: 10 }, { contestantId: other, votes: 20 }, { contestantId: third, votes: 5 }])];
const afterFirst = voteSummary(own, firstStation, { [other]: 'Opponent A', [third]: 'Opponent B' });
assert.strictEqual(afterFirst.strongestOpponentName, 'Opponent A');
assert.strictEqual(afterFirst.margin, -10);
const afterSecond = voteSummary(own, [
  ...firstStation,
  station([{ contestantId: own, votes: 5 }, { contestantId: other, votes: 0 }, { contestantId: third, votes: 30 }]),
], { [other]: 'Opponent A', [third]: 'Opponent B' });
assert.strictEqual(afterSecond.strongestOpponentName, 'Opponent B');
assert.strictEqual(afterSecond.strongestOpponentVotes, 35);
assert.strictEqual(afterSecond.ownVotes, 15);
assert.strictEqual(afterSecond.margin, -20);
assert.strictEqual(afterSecond.totalVotes, 70);
assert.strictEqual(constituencyTile(own, [
  ...firstStation,
  station([{ contestantId: own, votes: 5 }, { contestantId: other, votes: 0 }, { contestantId: third, votes: 30 }]),
]).rank, '3rd');

const combinedShare = constituencyTile(own, [
  station([{ contestantId: own, votes: 10 }, { contestantId: other, votes: 10 }]),
  station([{ contestantId: own, votes: 0 }, { contestantId: other, votes: 10 }]),
]);
assert.strictEqual(combinedShare.percentage, '33.3');

const missingOwn = voteSummary(own, [station([{ contestantId: other, votes: 4 }])], { [other]: 'Nearest' });
assert.strictEqual(missingOwn.ownVotes, null);
assert.strictEqual(missingOwn.margin, null);
assert.strictEqual(missingOwn.strongestOpponentVotes, 4);
assert.strictEqual(missingOwn.totalVotes, 4);

const explicitZero = voteSummary(own, [station([{ contestantId: own, votes: 0 }, { contestantId: other, votes: 0 }])]);
assert.strictEqual(explicitZero.ownVotes, 0);
assert.strictEqual(explicitZero.margin, 0);
assert.strictEqual(explicitZero.totalVotes, 0);

console.log('tile standing checks passed');
