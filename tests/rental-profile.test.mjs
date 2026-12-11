import assert from 'node:assert/strict';
import test from 'node:test';
import { latestAdultBirthDate, missingRentalProfileFields } from '../src/scripts/rental-profile.ts';

const limit = '2008-12-11';
const complete = { username: 'Membre', phone: '612345678', birthDate: limit };
const missing = (action, overrides) => missingRentalProfileFields(action, { ...complete, ...overrides }, limit);

test('les coordonnées existantes restent utilisables dans leurs formats historiques', () => {
  for (const phone of ['612345678', '06 12 34 56 78', '+33 (0)6 12 34 56 78', '+1-202-555-0100', '0032470123456']) {
    assert.deepEqual(missing('PUBLISH', { phone }), []);
  }
});

test('seuls les éléments manquants ou invalides sont demandés', () => {
  for (const phone of [null, '', 'google-123456789', 'apple-123456789', 'facebook-123456789', 'deleted-1',
    '1234567', '33612345678', '012345678', '+0123456789', '+1234567890123456', '00-123456']) {
    assert.deepEqual(missing('PUBLISH', { phone }), ['phone'], String(phone));
    assert.deepEqual(missing('BOOK', { phone }), []);
  }
  for (const birthDate of [null, '', '2008-12-12', '2005-02-31', 'date inconnue']) {
    assert.deepEqual(missing('PUBLISH', { birthDate }), ['birthDate']);
    assert.deepEqual(missing('BOOK', { birthDate }), ['birthDate']);
  }
  assert.deepEqual(missingRentalProfileFields('PUBLISH', {}, limit), ['username', 'phone', 'birthDate']);
  assert.deepEqual(missingRentalProfileFields('BOOK', {}, limit), ['username', 'birthDate']);
  for (const action of ['PUBLISH', 'BOOK']) {
    assert.deepEqual(missing(action, { needsUsername: true }), ['username']);
    assert.deepEqual(missing(action, { username: ' ' }), ['username']);
  }
});

test('la majorité utilise le jour civil, y compris les années bissextiles', () => {
  assert.equal(latestAdultBirthDate(new Date(2026, 11, 11, 0, 1)), limit);
  assert.equal(latestAdultBirthDate(new Date(2024, 1, 29)), '2006-02-28');
});
