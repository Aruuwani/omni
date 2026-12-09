import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveIdentity } from '../src/auth.js';
import { create, decide, ForbiddenError } from '../src/requests.js';
import { makeFakeStore } from './helpers/fake-store.js';

function createPendingRequest(store) {
  const staff = resolveIdentity(store, 'staff-a');
  return create(store, staff, {
    location: 'A1',
    local_time: '2026-11-15 09:00',
    zone: 'Asia/Kolkata',
    offset: '+05:30',
  });
}

test('happy path: create -> approve -> notifies requester', () => {
  const store = makeFakeStore();
  const request = createPendingRequest(store);
  assert.equal(request.status, 'pending');

  const manager = resolveIdentity(store, 'manager-a1');
  const decided = decide(store, manager, request.id, 'approve');

  assert.equal(decided.status, 'approved');

  const decidedDeliveries = store.deliveries.filter((d) => d.kind === 'request_decided');
  assert.equal(decidedDeliveries.length, 1);
  assert.equal(decidedDeliveries[0].recipient, 'staff-a');
  assert.equal(decidedDeliveries[0].status, 'sent');
});

test('staff cannot decide a request', () => {
  const store = makeFakeStore();
  const request = createPendingRequest(store);

  const otherStaff = resolveIdentity(store, 'staff-a');
  assert.throws(
    () => decide(store, otherStaff, request.id, 'approve'),
    ForbiddenError,
  );
});

test('manager at the wrong location cannot decide', () => {
  const store = makeFakeStore();
  const request = createPendingRequest(store); // location A1

  const wrongManager = resolveIdentity(store, 'manager-a3'); // only A3
  assert.throws(
    () => decide(store, wrongManager, request.id, 'approve'),
    ForbiddenError,
  );
});

test('repeat approve is a no-op and does not duplicate the delivery row', () => {
  const store = makeFakeStore();
  const request = createPendingRequest(store);
  const manager = resolveIdentity(store, 'manager-a1');

  decide(store, manager, request.id, 'approve');
  const afterFirst = store.deliveries.filter((d) => d.kind === 'request_decided');
  assert.equal(afterFirst.length, 1);
  assert.equal(afterFirst[0].attempts, 1);

  const second = decide(store, manager, request.id, 'approve');
  assert.equal(second.status, 'approved');

  const afterSecond = store.deliveries.filter((d) => d.kind === 'request_decided');
  assert.equal(afterSecond.length, 1, 'must not create a second delivery row');
  assert.equal(afterSecond[0].attempts, 1, 'must not re-dispatch on a no-op decide');
});

test('cross-tenant: manager-b (Cedar Cafe) cannot decide an Ember Table request', () => {
  const store = makeFakeStore();
  const request = createPendingRequest(store); // tenant A

  const cedarManager = resolveIdentity(store, 'manager-b');
  assert.throws(
    () => decide(store, cedarManager, request.id, 'approve'),
    ForbiddenError,
  );
});
