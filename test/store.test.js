import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';

function makeSeed() {
  return {
    tenants: [
      { id: 'A', name: 'Ember Table' },
      { id: 'B', name: 'Cedar Cafe' },
    ],
    locations: [
      { id: 'A1', tenant: 'A' },
      { id: 'A2', tenant: 'A' },
      { id: 'B1', tenant: 'B' },
    ],
    users: [
      { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] },
      { id: 'manager-a1', tenant: 'A', role: 'manager', locations: ['A1'] },
      { id: 'manager-a2', tenant: 'A', role: 'manager', locations: ['A2'] },
      { id: 'manager-b', tenant: 'B', role: 'manager', locations: ['B1'] },
    ],
    requests: [],
  };
}

test('listManagersFor returns only the manager for that tenant+location', () => {
  const store = createStore(makeSeed());
  assert.deepEqual(store.listManagersFor('A', 'A1'), ['manager-a1']);
});

test('listManagersFor is scoped by tenant even when location id string collides', () => {
  // "A1" is a real location id (tenant A's), but tenant B has no manager
  // assigned to a location called "A1". Querying tenant B for "A1" must not
  // pick up manager-a1 just because the location id string matches.
  const store = createStore(makeSeed());
  assert.deepEqual(store.listManagersFor('B', 'A1'), []);
});

test('listManagersFor excludes staff and other locations', () => {
  const store = createStore(makeSeed());
  const managersA2 = store.listManagersFor('A', 'A2');
  assert.deepEqual(managersA2, ['manager-a2']);
});

test('listManagersFor recomputes from current users array (no static list)', () => {
  const seed = makeSeed();
  const store = createStore(seed);
  // Mutate the live users array the store was built from.
  store.users.push({ id: 'manager-a1-extra', tenant: 'A', role: 'manager', locations: ['A1'] });
  const managers = store.listManagersFor('A', 'A1');
  assert.ok(managers.includes('manager-a1'));
  assert.ok(managers.includes('manager-a1-extra'));
});

test('getUser returns the user or undefined', () => {
  const store = createStore(makeSeed());
  assert.equal(store.getUser('staff-a').role, 'staff');
  assert.equal(store.getUser('does-not-exist'), undefined);
});

test('getLocation returns the location or undefined', () => {
  const store = createStore(makeSeed());
  assert.equal(store.getLocation('A1').tenant, 'A');
  assert.equal(store.getLocation('nope'), undefined);
});
