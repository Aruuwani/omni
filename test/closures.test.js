import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveIdentity } from '../src/auth.js';
import {
  addClosure,
  isLocationClosedOnInstant,
  ValidationError as ClosuresValidationError,
  ForbiddenError,
} from '../src/closures.js';
import { create, LocationClosedError, ValidationError } from '../src/requests.js';
import { AmbiguousLocalTime } from '../src/time.js';
import { makeFakeStore } from './helpers/fake-store.js';

// No seeded user has role `owner`, so one is added through the helper's
// `users` override (the helper itself is not edited).
function makeStore() {
  return makeFakeStore({
    users: [
      { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] },
      { id: 'manager-a1', tenant: 'A', role: 'manager', locations: ['A1'], notification_enabled: true },
      { id: 'manager-a2', tenant: 'A', role: 'manager', locations: ['A2'], notification_enabled: false },
      { id: 'manager-a3', tenant: 'A', role: 'manager', locations: ['A3'], notification_enabled: true },
      { id: 'owner-a1', tenant: 'A', role: 'owner', locations: ['A1'] },
      { id: 'manager-b', tenant: 'B', role: 'manager', locations: ['B1'], notification_enabled: true },
    ],
  });
}

const as = (store, id) => resolveIdentity(store, id);
const loc = (store, id) => store.getLocation(id);

// --- storage -------------------------------------------------------------

test('isLocationClosedOnInstant on a store with no closures key is false and initialises it', () => {
  const store = makeStore();
  assert.equal(store.closures, undefined);
  assert.equal(isLocationClosedOnInstant(store, loc(store, 'A1'), '2026-12-25T10:00:00Z'), false);
  assert.deepEqual(store.closures, []);
});

// --- addClosure: who and what --------------------------------------------

test('a manager can mark a date; tenant and created_by come from the identity', () => {
  const store = makeStore();
  const row = addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25', reason: ' Christmas ' });

  assert.equal(row.tenant, 'A');
  assert.equal(row.location, 'A1');
  assert.equal(row.date, '2026-12-25');
  assert.equal(row.reason, 'Christmas');
  assert.equal(row.created_by, 'manager-a1');
});

test('an owner can mark a date', () => {
  const store = makeStore();
  const row = addClosure(store, as(store, 'owner-a1'), 'A1', { date: '2026-12-25' });
  assert.equal(row.created_by, 'owner-a1');
  assert.equal(row.reason, null);
});

test('staff cannot mark a closure', () => {
  const store = makeStore();
  assert.throws(() => addClosure(store, as(store, 'staff-a'), 'A1', { date: '2026-12-25' }), ForbiddenError);
});

test('cross-tenant: manager-b cannot close an Ember Table location', () => {
  const store = makeStore();
  assert.throws(() => addClosure(store, as(store, 'manager-b'), 'A1', { date: '2026-12-25' }), ForbiddenError);
});

test('same tenant but unassigned location is forbidden', () => {
  const store = makeStore();
  assert.throws(() => addClosure(store, as(store, 'manager-a3'), 'A1', { date: '2026-12-25' }), ForbiddenError);
});

test('unknown location is a validation error', () => {
  const store = makeStore();
  assert.throws(
    () => addClosure(store, as(store, 'manager-a1'), 'NOPE', { date: '2026-12-25' }),
    ClosuresValidationError,
  );
});

test('tenant/location/created_by are never taken from the body', () => {
  const store = makeStore();
  const row = addClosure(store, as(store, 'manager-a1'), 'A1', {
    date: '2026-12-25', tenant: 'B', location: 'B1', created_by: 'manager-b',
  });
  assert.equal(row.tenant, 'A');
  assert.equal(row.location, 'A1');
  assert.equal(row.created_by, 'manager-a1');
});

test('malformed dates are rejected and store nothing', () => {
  const store = makeStore();
  const manager = as(store, 'manager-a1');
  const bad = ['25-12-2026', '2026-2-3', '2026-13-01', '2026-02-30', '', undefined, new Date(), 20261225];

  for (const date of bad) {
    assert.throws(() => addClosure(store, manager, 'A1', { date }), ClosuresValidationError, `date ${String(date)}`);
  }
  assert.throws(() => addClosure(store, manager, 'A1', undefined), ClosuresValidationError);
  assert.throws(() => addClosure(store, manager, 'A1', { date: '2026-12-25', reason: '  ' }), ClosuresValidationError);
  assert.deepEqual(store.closures, []);
});

test('marking the same date twice is idempotent', () => {
  const store = makeStore();
  const a = addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });
  const b = addClosure(store, as(store, 'owner-a1'), 'A1', { date: '2026-12-25' });
  assert.equal(a.id, b.id);
  assert.equal(store.closures.length, 1);
});

// --- isLocationClosedOnInstant: the date is read in the LOCATION's zone ---

test('zone shift east: 19:00Z on 24 Dec is already 25 Dec in Kolkata', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });
  const a1 = loc(store, 'A1'); // Asia/Kolkata, UTC+05:30

  assert.equal(isLocationClosedOnInstant(store, a1, '2026-12-24T19:00:00Z'), true);
  assert.equal(isLocationClosedOnInstant(store, a1, '2026-12-24T18:29:59Z'), false);
  assert.equal(isLocationClosedOnInstant(store, a1, '2026-12-25T18:29:59Z'), true);
  assert.equal(isLocationClosedOnInstant(store, a1, '2026-12-25T18:30:00Z'), false);
});

test('zone shift west: 02:00Z on 25 Dec is still 24 Dec in New York', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-12-24' });
  const a2 = loc(store, 'A2'); // America/New_York, UTC-05:00 in December

  assert.equal(isLocationClosedOnInstant(store, a2, '2026-12-25T02:00:00Z'), true);
  assert.equal(isLocationClosedOnInstant(store, a2, '2026-12-25T05:00:00Z'), false);
});

test('DST fall-back day is read off real zone data, not a fixed offset', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-11-01' });
  const a2 = loc(store, 'A2'); // fall-back 2026-11-01 06:00Z; 25-hour local day

  assert.equal(isLocationClosedOnInstant(store, a2, '2026-11-01T03:59:00Z'), false); // 31 Oct 23:59 EDT
  assert.equal(isLocationClosedOnInstant(store, a2, '2026-11-01T04:00:00Z'), true);  // 00:00 EDT
  assert.equal(isLocationClosedOnInstant(store, a2, '2026-11-02T04:59:00Z'), true);  // 23:59 EST
  assert.equal(isLocationClosedOnInstant(store, a2, '2026-11-02T05:00:00Z'), false); // 00:00 EST, 2 Nov
});

test('closures do not leak to a sibling location or another tenant', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  // A2 (New York) at 12:00Z on 25 Dec is also 25 Dec locally, yet still open.
  assert.equal(isLocationClosedOnInstant(store, loc(store, 'A2'), '2026-12-25T12:00:00Z'), false);
  assert.equal(isLocationClosedOnInstant(store, loc(store, 'B1'), '2026-12-25T12:00:00Z'), false);
});

test('with a closure on file, a bad instant or a zoneless/unknown-zone location is a validation error, not a server-zone guess', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });
  store.closures.push({ id: 'C-X', tenant: 'A', location: 'X', date: '2026-12-25', reason: null, created_by: 'x', seq: 99 });

  assert.throws(() => isLocationClosedOnInstant(store, loc(store, 'A1'), 'not a date'), ClosuresValidationError);
  assert.throws(() => isLocationClosedOnInstant(store, { id: 'X', tenant: 'A' }, '2026-12-25T00:00:00Z'), ClosuresValidationError);
  assert.throws(() => isLocationClosedOnInstant(store, { id: 'X', tenant: 'A', zone: 'Mars/Olympus' }, '2026-12-25T00:00:00Z'), ClosuresValidationError);
});

test('with no closures at the location the zone is not needed, so the answer is simply false', () => {
  const store = makeStore();
  assert.equal(isLocationClosedOnInstant(store, { id: 'X', tenant: 'A' }, '2026-12-25T00:00:00Z'), false);
});

// --- enforcement in requests.create() ---------------------------------------

function booking(overrides = {}) {
  return {
    location: 'A1',
    local_time: '2026-12-25 09:00',
    zone: 'Asia/Kolkata',
    offset: '+05:30',
    ...overrides,
  };
}

test('create() refuses a booking on a closed date: clear error, no row, no notification', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25', reason: 'Christmas' });

  let err;
  try {
    create(store, as(store, 'staff-a'), booking());
  } catch (e) {
    err = e;
  }

  assert.ok(err instanceof LocationClosedError);
  assert.ok(err instanceof ValidationError, 'must stay a ValidationError so app.js maps it to 400');
  assert.match(err.message, /A1/);
  assert.match(err.message, /2026-12-25/);
  assert.match(err.message, /Asia\/Kolkata/);
  assert.match(err.message, /Christmas/);
  assert.equal(store.requests.length, 0);
  assert.equal(store.deliveries.length, 0);
});

test('create() on an open date still succeeds', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  const request = create(store, as(store, 'staff-a'), booking({ local_time: '2026-12-26 09:00' }));
  assert.equal(request.status, 'pending');
  assert.equal(store.requests.length, 1);
});

test('the date is the location\'s, not the booking body\'s zone', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  // 24 Dec 20:00 in New York is 25 Dec 06:30 in Kolkata: open by the body's
  // calendar, closed by the location's.
  assert.throws(
    () => create(store, as(store, 'staff-a'), booking({
      local_time: '2026-12-24 20:00', zone: 'America/New_York', offset: '-05:00',
    })),
    LocationClosedError,
  );
  assert.equal(store.requests.length, 0);
});

test('an ambiguous local time still raises AmbiguousLocalTime first', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-11-01' });

  assert.throws(
    () => create(store, as(store, 'staff-a'), {
      location: 'A2', local_time: '2026-11-01 01:30', zone: 'America/New_York',
    }),
    AmbiguousLocalTime,
  );
});

// --- additional edge cases ---------------------------------------------------

test('leap day: 2028-02-29 is a real date, 2026-02-29 is not', () => {
  const store = makeStore();
  const manager = as(store, 'manager-a1');

  assert.equal(addClosure(store, manager, 'A1', { date: '2028-02-29' }).date, '2028-02-29');
  assert.throws(() => addClosure(store, manager, 'A1', { date: '2026-02-29' }), ClosuresValidationError);
  assert.equal(store.closures.length, 1);
});

test('reason: null is accepted, a non-string reason is rejected', () => {
  const store = makeStore();
  const manager = as(store, 'manager-a1');

  assert.equal(addClosure(store, manager, 'A1', { date: '2026-12-25', reason: null }).reason, null);
  assert.throws(() => addClosure(store, manager, 'A1', { date: '2026-12-26', reason: 5 }), ClosuresValidationError);
});

test('different dates at one location are stored as separate rows with rising ids', () => {
  const store = makeStore();
  const manager = as(store, 'manager-a1');

  const a = addClosure(store, manager, 'A1', { date: '2026-12-25' });
  const b = addClosure(store, manager, 'A1', { date: '2026-12-26' });

  assert.notEqual(a.id, b.id);
  assert.ok(a.seq < b.seq);
  assert.equal(store.closures.length, 2);
});

test('the same date at two locations is two independent closures', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-12-25' });

  assert.equal(store.closures.length, 2);
});

test('Europe/London in summer: 23:30Z is already the next day under BST', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a3'), 'A3', { date: '2026-07-02' });
  const a3 = loc(store, 'A3');

  assert.equal(isLocationClosedOnInstant(store, a3, '2026-07-01T23:30:00Z'), true);
  assert.equal(isLocationClosedOnInstant(store, a3, '2026-07-01T22:59:00Z'), false);
});

test('spring-forward day (London, 29 Mar 2026) keeps its boundaries on real zone data', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a3'), 'A3', { date: '2026-03-29' });
  const a3 = loc(store, 'A3'); // GMT until 01:00Z, then BST

  assert.equal(isLocationClosedOnInstant(store, a3, '2026-03-28T23:59:00Z'), false);
  assert.equal(isLocationClosedOnInstant(store, a3, '2026-03-29T00:00:00Z'), true);
  assert.equal(isLocationClosedOnInstant(store, a3, '2026-03-29T22:59:00Z'), true); // 23:59 BST
  assert.equal(isLocationClosedOnInstant(store, a3, '2026-03-29T23:00:00Z'), false); // 00:00 BST, 30 Mar
});

test('an ISO string with an explicit offset is read as the same instant', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  assert.equal(isLocationClosedOnInstant(store, loc(store, 'A1'), '2026-12-25T00:30:00+05:30'), true);
  assert.equal(isLocationClosedOnInstant(store, loc(store, 'A1'), '2026-12-24T23:59:00+05:30'), false);
});

test('addClosure works against a store that has no getLocation function', () => {
  const store = makeStore();
  delete store.getLocation;

  assert.equal(addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' }).location, 'A1');
});

test('create() is unaffected by a closure at a different location or on a different date', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-12-25' }); // A2, not A1
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-24' }); // A1, other date

  const request = create(store, as(store, 'staff-a'), booking());
  assert.equal(request.location, 'A1');
});

test('create() with no offset resolves through the zone, then is refused on a closed date', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a2'), 'A2', { date: '2026-12-25' });

  assert.throws(
    () => create(store, as(store, 'staff-a'), {
      location: 'A2', local_time: '2026-12-25 10:00', zone: 'America/New_York',
    }),
    LocationClosedError,
  );
  assert.equal(store.requests.length, 0);
});

test('the refusal message has no trailing reason when none was recorded', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  assert.throws(
    () => create(store, as(store, 'staff-a'), booking()),
    (err) => err instanceof LocationClosedError
      && err.message === 'Location A1 is closed on 2026-12-25 (Asia/Kolkata)',
  );
});

test('after a refusal the next valid booking is accepted and is the only stored request', () => {
  const store = makeStore();
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });
  const staff = as(store, 'staff-a');

  assert.throws(() => create(store, staff, booking()), LocationClosedError);
  const ok = create(store, staff, booking({ local_time: '2026-12-27 09:00' }));

  assert.deepEqual(store.requests.map((r) => r.id), [ok.id]);
});

test('a closure marked after a booking exists does not change that booking', () => {
  const store = makeStore();
  const request = create(store, as(store, 'staff-a'), booking());

  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  assert.equal(store.requests[0].id, request.id);
  assert.equal(store.requests[0].status, 'pending');
});

// --- fixes from code review ----------------------------------------------------

test('re-marking a closed date with a corrected reason updates it; omitting it keeps the old one', () => {
  const store = makeStore();
  const manager = as(store, 'manager-a1');

  const first = addClosure(store, manager, 'A1', { date: '2026-12-25', reason: 'Staff party' });
  addClosure(store, manager, 'A1', { date: '2026-12-25' });
  assert.equal(first.reason, 'Staff party');

  const again = addClosure(store, manager, 'A1', { date: '2026-12-25', reason: 'Flooding' });
  assert.equal(again.id, first.id);
  assert.equal(again.reason, 'Flooding');
  assert.equal(store.closures.length, 1);
});

test('years below 0100 are valid calendar dates', () => {
  const store = makeStore();
  assert.equal(addClosure(store, as(store, 'manager-a1'), 'A1', { date: '0050-01-01' }).date, '0050-01-01');
});

test('a location with an unusable zone still accepts bookings when it has no closures', () => {
  const store = makeFakeStore({
    locations: [{ id: 'A1', tenant: 'A' }], // no zone
  });
  const request = create(store, as(store, 'staff-a'), booking());
  assert.equal(request.status, 'pending');
});

test('an unusable zone with a closure on file is a 400-class ValidationError from create(), not a raw closures error', () => {
  const store = makeFakeStore({
    locations: [{ id: 'A1', tenant: 'A', zone: 'Mars/Olympus' }],
  });
  addClosure(store, as(store, 'manager-a1'), 'A1', { date: '2026-12-25' });

  assert.throws(
    () => create(store, as(store, 'staff-a'), booking()),
    (err) => err instanceof ValidationError && !(err instanceof LocationClosedError),
  );
  assert.equal(store.requests.length, 0);
});
