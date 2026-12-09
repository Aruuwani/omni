// src/auth.js
//
// STUB TEST-IDENTITY MECHANISM — THIS IS NOT REAL AUTHENTICATION.
//
// For this local take-home exercise there is no login, no session, and no
// cryptographic verification of anything. The caller identifies themselves
// by sending a header (e.g. `x-test-identity: manager-a1`) whose value is
// looked up directly against the seeded `store.users` list. Anyone who can
// set an HTTP header can claim to be anyone in the seed data. This is only
// acceptable because the whole service runs locally against synthetic
// fixture data for evaluation purposes — a real deployment would replace
// this module with real authentication (sessions, tokens, SSO, etc.) and
// nothing downstream of `resolveIdentity` should need to change.
//
// The important property this module DOES provide for the rest of the app:
// every authorization decision (tenant, role, locations) is derived here,
// from current store state, and never from anything the caller claims in a
// request body. Downstream code must call `resolveIdentity` and use only
// the object it returns for permission checks.

export class UnknownIdentity extends Error {
  constructor(idHeader) {
    super(`Unknown identity: ${String(idHeader)}`);
    this.name = 'UnknownIdentity';
  }
}

/**
 * Resolve a caller's test identity header into the identity fields used for
 * every authorization decision in the app: { id, tenant, role, locations }.
 *
 * @param {object} store - store object matching src/store.js's createStore() shape
 * @param {string} idHeader - raw header value, expected to be a user id
 */
export function resolveIdentity(store, idHeader) {
  if (!idHeader) throw new UnknownIdentity(idHeader);

  const user = typeof store.getUser === 'function'
    ? store.getUser(idHeader)
    : (store.users ?? []).find((u) => u.id === idHeader);

  if (!user) throw new UnknownIdentity(idHeader);

  return {
    id: user.id,
    tenant: user.tenant,
    role: user.role,
    locations: Array.isArray(user.locations) ? [...user.locations] : [],
  };
}
