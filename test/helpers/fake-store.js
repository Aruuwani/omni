// test/helpers/fake-store.js
//
// THROWAWAY TEST DOUBLE — not the real src/store.js (owned by another
// agent on a separate branch, not yet present in this worktree). This
// implements just enough of the documented interface
// (createStore(seed) -> {users, locations, requests, getUser, getLocation,
// listManagersFor}) for requests.js/notify.js unit tests to run in
// isolation. It should be replaced by importing the real src/store.js
// once branches are merged.

export function makeFakeStore(overrides = {}) {
  const users = overrides.users ?? [
    { id: 'staff-a', tenant: 'A', role: 'staff', locations: ['A1', 'A2'] },
    { id: 'manager-a1', tenant: 'A', role: 'manager', locations: ['A1'], notification_enabled: true },
    { id: 'manager-a2', tenant: 'A', role: 'manager', locations: ['A2'], notification_enabled: false },
    { id: 'manager-a3', tenant: 'A', role: 'manager', locations: ['A3'], notification_enabled: true },
    { id: 'manager-b', tenant: 'B', role: 'manager', locations: ['B1'], notification_enabled: true },
  ];

  const locations = overrides.locations ?? [
    { id: 'A1', tenant: 'A', zone: 'Asia/Kolkata' },
    { id: 'A2', tenant: 'A', zone: 'America/New_York' },
    { id: 'A3', tenant: 'A', zone: 'Europe/London' },
    { id: 'B1', tenant: 'B', zone: 'Asia/Kolkata' },
  ];

  const store = {
    users,
    locations,
    requests: overrides.requests ?? [],
    deliveries: [],
    getUser(id) {
      return this.users.find((u) => u.id === id);
    },
    getLocation(id) {
      return this.locations.find((l) => l.id === id);
    },
    listManagersFor(tenant, locationId) {
      return this.users
        .filter((u) => u.role === 'manager' && u.tenant === tenant && u.locations.includes(locationId))
        .map((u) => u.id);
    },
  };

  return store;
}
