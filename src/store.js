// In-memory store built from seed data.
//
// Nothing here is a static/fallback list of recipients or identities:
// listManagersFor always recomputes from the current `users` array.

/**
 * @typedef {{ id: string, tenant: string, name?: string }} Tenant
 * @typedef {{ id: string, tenant: string, zone?: string }} Location
 * @typedef {{ id: string, tenant: string, role: string, locations: string[] }} User
 * @typedef {{ id: string, tenant: string, location: string, status: string }} Req
 */

/**
 * Build a store from a seed object.
 *
 * @param {{ tenants?: Tenant[], locations?: Location[], users?: User[], requests?: Req[] }} seed
 */
export function createStore(seed) {
  if (!seed || typeof seed !== 'object') {
    throw new Error('createStore: seed must be an object');
  }

  const tenants = Array.isArray(seed.tenants) ? seed.tenants : [];
  const locations = Array.isArray(seed.locations) ? seed.locations : [];
  const users = Array.isArray(seed.users) ? seed.users : [];
  const requests = Array.isArray(seed.requests) ? seed.requests : [];

  const usersById = new Map(users.map((u) => [u.id, u]));
  const locationsById = new Map(locations.map((l) => [l.id, l]));

  function getUser(id) {
    return usersById.get(id);
  }

  function getLocation(id) {
    return locationsById.get(id);
  }

  /**
   * Compute, from the current `users` array, the ids of users who are
   * managers in exactly `tenant`, with `locationId` among their assigned
   * locations. No static/fallback list is consulted.
   */
  function listManagersFor(tenant, locationId) {
    return users
      .filter(
        (u) =>
          u.role === 'manager' &&
          u.tenant === tenant &&
          Array.isArray(u.locations) &&
          u.locations.includes(locationId)
      )
      .map((u) => u.id);
  }

  return {
    tenants,
    locations,
    users,
    requests,
    getUser,
    getLocation,
    listManagersFor,
  };
}
