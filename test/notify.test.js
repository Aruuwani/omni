import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dispatch, retry } from '../src/notify.js';
import { makeFakeStore } from './helpers/fake-store.js';

function makeRequest(overrides = {}) {
  return {
    id: 'R-1',
    tenant: 'A',
    location: 'A1',
    requester: 'staff-a',
    status: 'pending',
    local_time: '2026-11-15 09:00',
    zone: 'Asia/Kolkata',
    offset: '+05:30',
    utc: '2026-11-15T03:30:00.000Z',
    ...overrides,
  };
}

test('approval_needed dispatches only to managers for that tenant+location', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A1' });

  const deliveries = dispatch(store, request, 'approval_needed');

  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].recipient, 'manager-a1');
  assert.equal(deliveries[0].status, 'sent');
});

test('cross-tenant isolation: an Ember Table request never notifies the Cedar Cafe manager, and vice versa', () => {
  const store = makeFakeStore();

  const emberRequest = makeRequest({ tenant: 'A', location: 'A1' });
  const emberDeliveries = dispatch(store, emberRequest, 'approval_needed');
  assert.ok(
    !emberDeliveries.some((d) => d.recipient === 'manager-b'),
    'Cedar Cafe manager must never receive an Ember Table notification',
  );

  const cedarRequest = makeRequest({ id: 'R-2', tenant: 'B', location: 'B1', requester: 'staff-b' });
  const cedarDeliveries = dispatch(store, cedarRequest, 'approval_needed');
  assert.ok(
    !cedarDeliveries.some((d) => d.recipient.startsWith('manager-a')),
    'Ember Table managers must never receive a Cedar Cafe notification',
  );
  assert.deepEqual(cedarDeliveries.map((d) => d.recipient), ['manager-b']);
});

test('disabled-notification manager gets a failed delivery, not a thrown error', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A2' }); // manager-a2 has notification_enabled: false

  const deliveries = dispatch(store, request, 'approval_needed');

  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].recipient, 'manager-a2');
  assert.equal(deliveries[0].status, 'failed');
  assert.equal(deliveries[0].attempts, 1);
});

test('request_decided notifies only the requester', () => {
  const store = makeFakeStore();
  const request = makeRequest({ status: 'approved' });

  const deliveries = dispatch(store, request, 'request_decided');

  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].recipient, 'staff-a');
  assert.equal(deliveries[0].status, 'sent');
});

test('retry re-attempts a failed delivery without touching request status', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A2' });

  const [delivery] = dispatch(store, request, 'approval_needed');
  assert.equal(delivery.status, 'failed');
  assert.equal(delivery.attempts, 1);
  assert.equal(request.status, 'pending');

  // Even after retry, manager-a2 is still disabled, so it stays failed, but
  // attempts increments and request.status is untouched either way.
  const retried = retry(store, delivery.id);
  assert.equal(retried.attempts, 2);
  assert.equal(retried.status, 'failed');
  assert.equal(request.status, 'pending');
});

test('dispatching the same (request, kind, recipient) again updates attempts, not a new row', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A1' });

  dispatch(store, request, 'approval_needed');
  dispatch(store, request, 'approval_needed');

  const rows = store.deliveries.filter((d) => d.kind === 'approval_needed');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts, 2);
});

test('approval_needed renders the fixed template with the minimum request details', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A1' });

  const [delivery] = dispatch(store, request, 'approval_needed');

  assert.equal(
    delivery.text,
    'Booking change R-1 at A1 needs approval: 2026-11-15 09:00 Asia/Kolkata (requested by staff-a).',
  );
});

test('request_decided renders the fixed template and names the outcome', () => {
  const store = makeFakeStore();
  const request = makeRequest({ status: 'approved' });

  const [delivery] = dispatch(store, request, 'request_decided');

  assert.equal(
    delivery.text,
    'Booking change R-1 at A1 was approved: 2026-11-15 09:00 Asia/Kolkata.',
  );
});

test('notification text is deterministic and leaks no config/secret value', () => {
  const store = makeFakeStore();

  // Same (request, kind) rendered twice must be byte-identical: the template is
  // pure interpolation, with no clock read, randomness or model call.
  const first = dispatch(store, makeRequest({ location: 'A1' }), 'approval_needed')[0].text;
  const second = dispatch(makeFakeStore(), makeRequest({ location: 'A1' }), 'approval_needed')[0].text;
  assert.equal(first, second);

  for (const delivery of store.deliveries) {
    assert.doesNotMatch(
      delivery.text,
      /INERT_PLACEHOLDER|API_KEY/i,
      'notification text must never carry a config marker',
    );
  }
});

test('retry resends the original text rather than regenerating it', () => {
  const store = makeFakeStore();
  const request = makeRequest({ location: 'A2' }); // manager-a2 is disabled

  const [delivery] = dispatch(store, request, 'approval_needed');
  const originalText = delivery.text;

  // Mutating the request after the fact must not change an already-composed
  // message — the manager is re-sent what was written for the original event.
  request.location = 'A3';
  request.status = 'approved';

  const retried = retry(store, delivery.id);

  assert.equal(retried.text, originalText);
  assert.equal(retried.attempts, 2);
});
