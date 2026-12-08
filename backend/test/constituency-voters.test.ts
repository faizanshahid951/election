const assert = require('assert');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const { SeatEdit, SeatInput } = require('../src/registry/registry.dto');
const { constituencyPrefixProblem, constituencyVoterProblem, canonicalProvince } = require('../src/registry/constituency-rules');

export {};

const base = {
  electionId: '4f5b6c7d-8e9f-4a1b-8c2d-3e4f5a6b7c8d',
  code: 'NA-1',
  name: 'Sample Halqa',
  electionTypeId: '8a9b0c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d',
  province: 'Punjab',
  district: 'Lahore',
};

async function messages(cls, body) {
  const errors = await validate(plainToInstance(cls, body));
  return errors.flatMap((error) => Object.values(error.constraints || {}));
}

(async () => {
  assert.deepStrictEqual(await messages(SeatInput, { ...base, registeredVoters: 2500 }), []);
  assert.ok((await messages(SeatInput, base)).length > 0, 'missing voters should fail');
  assert.ok((await messages(SeatInput, { ...base, registeredVoters: 0 })).length > 0, 'zero voters should fail');
  for (const registeredVoters of [-4, 1.5, '12a']) {
    assert.ok((await messages(SeatInput, { ...base, registeredVoters })).length > 0, String(registeredVoters));
  }
  assert.deepStrictEqual(await messages(SeatEdit, { district: 'Lahore' }), []);
  assert.ok((await messages(SeatEdit, { registeredVoters: 0 })).length > 0, 'edit cannot save zero voters');
  assert.ok((await messages(SeatEdit, { registeredVoters: -1 })).length > 0);
  assert.ok((await messages(SeatEdit, { registeredVoters: 2.2 })).length > 0);
  assert.deepStrictEqual(await messages(SeatInput, { ...base, registeredVoters: 100, maleRegisteredVoters: 40, femaleRegisteredVoters: 60 }), []);
  assert.deepStrictEqual(await messages(SeatInput, { ...base, registeredVoters: 100, maleRegisteredVoters: null, femaleRegisteredVoters: null, extentOfConstituency: null }), []);
  assert.ok((await messages(SeatInput, { ...base, registeredVoters: 100, maleRegisteredVoters: -1 })).length > 0);
  assert.strictEqual(constituencyVoterProblem(100, 40, 60), null);
  assert.strictEqual(constituencyVoterProblem(100, 40, null), null);
  assert.ok(constituencyVoterProblem(100, 40, 50));
  assert.ok(constituencyVoterProblem(100, 1.5, 0));
  assert.ok(constituencyVoterProblem(0, 0, 0));
  assert.strictEqual(constituencyVoterProblem(1, 0, 1), null);
  assert.strictEqual(canonicalProvince('KP'), 'Khyber Pakhtunkhwa');
  assert.strictEqual(canonicalProvince('KPK'), canonicalProvince('Khyber Pakhtunkhwa'));
  assert.strictEqual(canonicalProvince('Khyber-Pakhtunkhwa'), canonicalProvince('K.P.K.'));
  assert.strictEqual(constituencyPrefixProblem('PK-7', 'KP', 'Provincial Assembly'), null);
  assert.strictEqual(constituencyPrefixProblem('PK-7', 'KPK', 'Provincial'), null);
  assert.strictEqual(constituencyPrefixProblem('PK-7', 'Khyber Pakhtunkhwa', 'Provincial Assembly'), null);
  assert.strictEqual(constituencyPrefixProblem('PP-7', 'Punjab', 'Provincial Assembly'), null);
  assert.strictEqual(constituencyPrefixProblem('PS-1', 'Sindh', 'Provincial'), null);
  assert.ok(constituencyPrefixProblem('PS-1', 'KP', 'Provincial'));
  assert.ok(constituencyPrefixProblem('PP-7', 'Sindh', 'Provincial Assembly'));
  assert.ok(constituencyPrefixProblem('NA-1', 'Punjab', 'Provincial Assembly'));
  assert.ok(constituencyPrefixProblem('PP-7', 'Punjab', 'National Assembly'));
  assert.strictEqual(constituencyPrefixProblem('UC-12', 'Sindh', 'Local Government'), null);
  console.log('constituency voter validation passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
