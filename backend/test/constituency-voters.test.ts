const assert = require('assert');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const { SeatEdit, SeatInput } = require('../src/registry/registry.dto');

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
  for (const registeredVoters of [0, -4, 1.5, '12a']) {
    assert.ok((await messages(SeatInput, { ...base, registeredVoters })).length > 0, String(registeredVoters));
  }
  assert.deepStrictEqual(await messages(SeatEdit, { district: 'Lahore' }), []);
  assert.deepStrictEqual(await messages(SeatEdit, { registeredVoters: 0 }), []);
  assert.ok((await messages(SeatEdit, { registeredVoters: -1 })).length > 0);
  assert.ok((await messages(SeatEdit, { registeredVoters: 2.2 })).length > 0);
  console.log('constituency voter validation passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
