import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingFunnel } from '../src/scripts/booking-funnel.ts';
import { validQuote, identityLink } from '../src/scripts/booking-checkout.ts';

test('un départ puis un retour garde la tentative, une double fermeture ne la recompte pas', () => {
  const records = [];
  const flow = bookingFunnel((name, data) => records.push({ name, ...data }));
  flow.move('dates'); flow.move('dates'); flow.move('card');
  flow.interrupt('page_exit'); flow.interrupt('idle'); flow.activity();
  flow.end('close'); flow.end('close');
  assert.deepEqual(records.map(e => e.name), ['booking_step', 'booking_step', 'booking_interrupted', 'booking_step', 'booking_abandoned']);
  assert.equal(new Set(records.map(e => e.attempt_id)).size, 1);
  assert.equal(records.at(-1).booking_step, 'card');
  flow.move('dates'); flow.end('pending');
  assert.notEqual(records.at(-1).attempt_id, records[0].attempt_id);
  assert.equal(records.at(-1).name, 'booking_result');
});

test('un devis incohérent et une URL de vérification non fiable sont refusés', () => {
  const valid = { rentCents: 1000, feeCents: 50, totalCents: 1050, depositCents: 15000,
    manualAcceptance: false, publishableKey: 'pk_test_example' };
  assert.ok(validQuote(valid));
  for (const changes of [{ totalCents: 16050 }, { feeCents: 50.5 }, { depositCents: -1 },
    { manualAcceptance: 'false' }, { publishableKey: 'sk_test_no' }]) {
    assert.equal(validQuote({ ...valid, ...changes }), false);
  }
  for (const url of ['http://verify.stripe.com/', 'https://verify.stripe.com.evil.invalid/', 'javascript:alert(1)']) {
    assert.equal(identityLink(url), undefined);
  }
});

import { bookingReport } from '../scripts/booking-report.mjs';
test('le bilan déduplique et sépare abandons, reprises, refus et paiements incertains', () => {
  const now = Date.now();
  function event(id, step, name, reason, age = 45) {
    return { event_timestamp: (now - age * 60000) * 1000, event_name: name,
      event_params: Object.entries({ booking_step: step, attempt_id: id.repeat(32), reason })
        .map(([key, string_value]) => ({ key, value: { string_value } })) };
  }
  assert.deepEqual(bookingReport([
    event('1', 'card', 'booking_abandoned', 'close'),
    event('1', 'card', 'booking_abandoned', 'close'),
    event('2', 'payment', 'booking_interrupted', 'page_exit'),
    event('3', 'deposit', 'booking_abandoned', 'declined'),
    event('4', 'confirmation', 'booking_result', 'accepted', 1),
    event('4', 'card', 'booking_interrupted', 'idle'),
    event('5', 'login', 'booking_step', undefined),
    event('6', 'dates', 'booking_step', undefined, 1),
    event('7', 'card', 'booking_interrupted', 'idle', 1),
  ], now), { card: { abandoned: 1, interrupted: 1 }, payment: { pending: 1 }, deposit: { declined: 1 },
    confirmation: { accepted: 1 }, login: { interrupted: 1 }, dates: { active: 1 } });
});
