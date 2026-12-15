// src/waitlist.test.js
//
// Unit tests for src/waitlist.js.
//
// The store double is local to this file rather than imported from
// test/helpers/fake-store.js: that helper's own header marks it a throwaway
// double, and test/** belongs to the `qa` package, while this package owns
// only src/waitlist.js and src/waitlist.test.js. The shape below mirrors
// fixtures/solution-architect/seed.json so the assertions mean the same thing
// against the real store.js.
//
// Note: package.json's test script globs test/*.test.js, so this suite is not
// picked up by `npm test`. Run it with:  node --test src/waitlist.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveIdentity } from './auth.js';
import {
  addParty,
  listWaitlist,
  updatePartyStatus,
  ValidationError,
  ForbiddenError,
  NotFoundError,
} from './waitlist.js';

function makeStore() {
  const users = [
    { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] },
    { id: 'manager-a1', tenant: 'A', role: 'manager', locations: ['A1'] },
    { id: 'manager-a3', tenant: 'A', role: 'manager', locations: ['A3'] },
    { id: 'manager-b', tenant: 'B', role: 'manager', locations: ['B1'] },
  ];

  const locations = [
    { id: 'A1', tenant: 'A', zone: 'Asia/Kolkata' },
    { id: 'A2', tenant: 'A', zone: 'America/New_York' },
    { id: 'A3', tenant: 'A', zone: 'Europe/London' },
    { id: 'B1', tenant: 'B', zone: 'Asia/Kolkata' },
  ];

  // Deliberately no `waitlist` key: the module must create it lazily.
  return {
    users,
    locations,
    requests: [],
    getUser(id) {
      return this.users.find((u) => u.id === id);
    },
    getLocation(id) {
      return this.locations.find((l) => l.id === id);
    },
  };
}

// --- storage ---------------------------------------------------------------

test('listWaitlist on a store with no waitlist key returns [] and initialises it', () => {
  const store = makeStore();
  assert.equal(store.waitlist, undefined);

  const staff = resolveIdentity(store, 'staff-a');
  assert.deepEqual(listWaitlist(store, staff, 'A1'), []);
  assert.deepEqual(store.waitlist, []);
});

// --- add + list --------------------------------------------------------------

test('happy path: two parties are listed in arrival order', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  const first = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });
  const second = addParty(store, staff, 'A1', { name: 'Iyer', party_size: 4 });

  assert.equal(first.status, 'waiting');
  assert.equal(first.tenant, 'A');
  assert.equal(first.location, 'A1');
  assert.equal(first.party_size, 2);
  assert.equal(first.added_by, 'staff-a');

  const list = listWaitlist(store, staff, 'A1');
  assert.deepEqual(list.map((e) => e.name), ['Rao', 'Iyer']);
  assert.deepEqual(list.map((e) => e.id), [first.id, second.id]);
});

test('arrival order per location survives interleaved adds at another location', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });
  addParty(store, staff, 'A2', { name: 'Diaz', party_size: 6 });
  addParty(store, staff, 'A1', { name: 'Iyer', party_size: 4 });

  assert.deepEqual(
    listWaitlist(store, staff, 'A1').map((e) => e.name),
    ['Rao', 'Iyer'],
  );
  assert.deepEqual(
    listWaitlist(store, staff, 'A2').map((e) => e.name),
    ['Diaz'],
  );
});

test('partySize is accepted as an input alias and persisted as party_size', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  const entry = addParty(store, staff, 'A1', { name: 'Rao', partySize: 3 });
  assert.equal(entry.party_size, 3);
});

test('name is trimmed before it is stored', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  assert.equal(addParty(store, staff, 'A1', { name: '  Rao  ', party_size: 2 }).name, 'Rao');
});

test('listWaitlist returns a copy, so callers cannot mutate stored state', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  const list = listWaitlist(store, staff, 'A1');
  list.pop();

  assert.equal(store.waitlist.length, 1);
});

// --- authorization -----------------------------------------------------------

test('cross-tenant: manager-b (Cedar Cafe) cannot add to or list an Ember Table waitlist', () => {
  const store = makeStore();
  const cedarManager = resolveIdentity(store, 'manager-b');

  assert.throws(
    () => addParty(store, cedarManager, 'A1', { name: 'Rao', party_size: 2 }),
    ForbiddenError,
  );
  assert.throws(() => listWaitlist(store, cedarManager, 'A1'), ForbiddenError);
});

test('same tenant but unassigned location is still forbidden', () => {
  const store = makeStore();
  const managerA3 = resolveIdentity(store, 'manager-a3'); // only A3

  assert.throws(
    () => addParty(store, managerA3, 'A1', { name: 'Rao', party_size: 2 }),
    ForbiddenError,
  );
  assert.throws(() => listWaitlist(store, managerA3, 'A1'), ForbiddenError);
});

test('unknown location is a validation error', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  assert.throws(
    () => addParty(store, staff, 'NOPE', { name: 'Rao', party_size: 2 }),
    ValidationError,
  );
  assert.throws(() => listWaitlist(store, staff, ''), ValidationError);
});

test('tenant/location/added_by come from the identity, never from the body', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  const entry = addParty(store, staff, 'A1', {
    name: 'Rao',
    party_size: 2,
    tenant: 'B',
    location: 'B1',
    added_by: 'manager-b',
    status: 'seated',
  });

  assert.equal(entry.tenant, 'A');
  assert.equal(entry.location, 'A1');
  assert.equal(entry.added_by, 'staff-a');
  assert.equal(entry.status, 'waiting');

  // And it is not visible to the tenant the body claimed.
  const cedarManager = resolveIdentity(store, 'manager-b');
  assert.deepEqual(listWaitlist(store, cedarManager, 'B1'), []);
});

// --- validation --------------------------------------------------------------

test('invalid name or party_size is rejected and stores nothing', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  const badBodies = [
    undefined,
    {},
    { party_size: 2 },
    { name: '', party_size: 2 },
    { name: '   ', party_size: 2 },
    { name: 42, party_size: 2 },
    { name: 'Rao' },
    { name: 'Rao', party_size: 0 },
    { name: 'Rao', party_size: -1 },
    { name: 'Rao', party_size: 2.5 },
    { name: 'Rao', party_size: '4' },
    { name: 'Rao', party_size: NaN },
    { name: 'Rao', party_size: null },
  ];

  for (const body of badBodies) {
    assert.throws(
      () => addParty(store, staff, 'A1', body),
      ValidationError,
      `expected ValidationError for ${JSON.stringify(body)}`,
    );
  }

  assert.deepEqual(store.waitlist, [], 'no entry may be stored for a rejected body');
});

// --- status transitions --------------------------------------------------------

test('a waiting party can be marked seated', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  const updated = updatePartyStatus(store, staff, 'A1', entry.id, 'seated');

  assert.equal(updated.status, 'seated');
  assert.equal(listWaitlist(store, staff, 'A1')[0].status, 'seated');
});

test('a waiting party can be marked left', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  assert.equal(updatePartyStatus(store, staff, 'A1', entry.id, 'left').status, 'left');
});

test('re-marking a seated party is a no-op rather than an error', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  updatePartyStatus(store, staff, 'A1', entry.id, 'seated');
  const second = updatePartyStatus(store, staff, 'A1', entry.id, 'left');

  assert.equal(second.status, 'seated', 'a terminal status must not be overwritten');
  assert.equal(store.waitlist.length, 1);
});

test('an unsupported status is rejected', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  for (const status of ['cancelled', 'waiting', undefined, null, 'SEATED']) {
    assert.throws(
      () => updatePartyStatus(store, staff, 'A1', entry.id, status),
      ValidationError,
      `expected ValidationError for status ${String(status)}`,
    );
  }

  assert.equal(entry.status, 'waiting');
});

test('an unknown entry id is not found', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  assert.throws(
    () => updatePartyStatus(store, staff, 'A1', 'W-999', 'seated'),
    NotFoundError,
  );
});

test('an entry cannot be updated through another location or by another tenant', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  // staff-a is assigned to A2, but the entry lives at A1.
  assert.throws(
    () => updatePartyStatus(store, staff, 'A2', entry.id, 'seated'),
    NotFoundError,
  );

  const cedarManager = resolveIdentity(store, 'manager-b');
  assert.throws(
    () => updatePartyStatus(store, cedarManager, 'A1', entry.id, 'seated'),
    ForbiddenError,
  );

  assert.equal(entry.status, 'waiting');
});

// --- additional edge cases -----------------------------------------------------

test('party_size boundary: 1 is accepted, Infinity and a numeric string are not', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  assert.equal(addParty(store, staff, 'A1', { name: 'Solo', party_size: 1 }).party_size, 1);
  assert.throws(() => addParty(store, staff, 'A1', { name: 'X', party_size: Infinity }), ValidationError);
  assert.throws(() => addParty(store, staff, 'A1', { name: 'X', partySize: '3' }), ValidationError);
  assert.equal(store.waitlist.length, 1);
});

test('ids are unique and sequence numbers rise across locations and tenants', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const cedarManager = resolveIdentity(store, 'manager-b');

  const a = addParty(store, staff, 'A1', { name: 'One', party_size: 2 });
  const b = addParty(store, cedarManager, 'B1', { name: 'Two', party_size: 2 });
  const c = addParty(store, staff, 'A2', { name: 'Three', party_size: 2 });

  assert.equal(new Set([a.id, b.id, c.id]).size, 3);
  assert.ok(a.seq < b.seq && b.seq < c.seq);
});

test('two tenants keep separate waitlists', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const cedarManager = resolveIdentity(store, 'manager-b');

  addParty(store, staff, 'A1', { name: 'Ember guest', party_size: 2 });
  addParty(store, cedarManager, 'B1', { name: 'Cedar guest', party_size: 3 });

  assert.deepEqual(listWaitlist(store, staff, 'A1').map((e) => e.name), ['Ember guest']);
  assert.deepEqual(listWaitlist(store, cedarManager, 'B1').map((e) => e.name), ['Cedar guest']);
});

test('seating a middle party keeps every party listed in arrival order', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  addParty(store, staff, 'A1', { name: 'First', party_size: 2 });
  const middle = addParty(store, staff, 'A1', { name: 'Second', party_size: 2 });
  addParty(store, staff, 'A1', { name: 'Third', party_size: 2 });

  updatePartyStatus(store, staff, 'A1', middle.id, 'seated');

  const list = listWaitlist(store, staff, 'A1');
  assert.deepEqual(list.map((e) => e.name), ['First', 'Second', 'Third']);
  assert.deepEqual(list.map((e) => e.status), ['waiting', 'seated', 'waiting']);
});

test('a party that left cannot then be seated', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  updatePartyStatus(store, staff, 'A1', entry.id, 'left');
  assert.equal(updatePartyStatus(store, staff, 'A1', entry.id, 'seated').status, 'left');
});

test('updatePartyStatus rejects an unknown location, an unassigned location and a non-string id', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const managerA3 = resolveIdentity(store, 'manager-a3');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  assert.throws(() => updatePartyStatus(store, staff, 'NOPE', entry.id, 'seated'), ValidationError);
  assert.throws(() => updatePartyStatus(store, managerA3, 'A1', entry.id, 'seated'), ForbiddenError);
  assert.throws(() => updatePartyStatus(store, staff, 'A1', undefined, 'seated'), NotFoundError);
  assert.throws(() => updatePartyStatus(store, staff, 'A1', 7, 'seated'), NotFoundError);
  assert.equal(entry.status, 'waiting');
});

test('works against a store that has no getLocation function', () => {
  const store = makeStore();
  delete store.getLocation;
  const staff = resolveIdentity(store, 'staff-a');

  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });
  assert.equal(listWaitlist(store, staff, 'A1')[0].id, entry.id);
});

// --- cross-tenant 404 -------------------------------------------------------------

test('a user from another tenant gets NotFoundError (not Forbidden) for another tenant\'s entry id', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const cedarManager = resolveIdentity(store, 'manager-b');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  // The Cedar Cafe manager acts through a location they DO own (B1) but names
  // an Ember Table entry id. The lookup is scoped to tenant + location, so the
  // entry is simply not found: a 404, not a 403 that would confirm it exists.
  let err;
  try {
    updatePartyStatus(store, cedarManager, 'B1', entry.id, 'seated');
  } catch (e) {
    err = e;
  }

  assert.ok(err instanceof NotFoundError, `expected NotFoundError, got ${err?.name}`);
  assert.ok(!(err instanceof ForbiddenError));
  assert.equal(entry.status, 'waiting');
});

// --- fixes from code review ----------------------------------------------------

test('returned entries are copies: editing one cannot change stored state', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');

  const added = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });
  added.status = 'seated';
  added.tenant = 'B';
  assert.equal(store.waitlist[0].status, 'waiting');
  assert.equal(store.waitlist[0].tenant, 'A');

  const listed = listWaitlist(store, staff, 'A1')[0];
  listed.status = 'left';
  assert.equal(store.waitlist[0].status, 'waiting');

  const updated = updatePartyStatus(store, staff, 'A1', added.id, 'seated');
  updated.status = 'waiting';
  assert.equal(store.waitlist[0].status, 'seated');
});

test('an unauthorized caller gets Forbidden even for an invalid status', () => {
  const store = makeStore();
  const staff = resolveIdentity(store, 'staff-a');
  const cedarManager = resolveIdentity(store, 'manager-b');
  const entry = addParty(store, staff, 'A1', { name: 'Rao', party_size: 2 });

  for (const status of ['seated', 'bogus']) {
    assert.throws(() => updatePartyStatus(store, cedarManager, 'A1', entry.id, status), ForbiddenError);
  }
});

test('waitlist errors are the same classes requests.js exports', async () => {
  const requests = await import('./requests.js');
  assert.equal(ValidationError, requests.ValidationError);
  assert.equal(ForbiddenError, requests.ForbiddenError);
  assert.equal(NotFoundError, requests.NotFoundError);
});
