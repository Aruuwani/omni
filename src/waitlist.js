// src/waitlist.js
//
// Walk-in waitlist: front-desk staff add a party (name, party size) to a
// location's waitlist, read it back in arrival order, and mark a party
// seated or left.
//
// All authorization is based on the `actor` identity object that callers must
// have already produced via auth.resolveIdentity — never on tenant/role/
// location fields taken from a request body. See AGENT-RULES.md: "The acting
// tenant/role/locations always come from resolving the caller's test identity
// through auth.js."
//
// Nothing here reads or writes anything under seed `config`.

// These three error classes intentionally duplicate the ones in
// src/requests.js. requests.js declares its own set rather than importing a
// shared module, and notify.js independently re-declares ValidationError, so
// there is no shared errors module to import; this package owns only
// src/waitlist.js and may not add or edit one. Duplication is the ownership
// boundary, not copy-paste drift.
//
// Consequence worth flagging: app.js's statusForError maps 4xx via
// `instanceof` against the requests.js classes, so these would fall through to
// 500 there. Moot today — the waitlist has no HTTP routes yet (out of scope).

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ForbiddenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/** Statuses a party may be moved to after being added. */
const TERMINAL_STATUSES = new Set(['seated', 'left']);

/**
 * Entries are stored lazily on the store, matching notify.js's
 * `store.deliveries = store.deliveries ?? []`. Called at the top of every
 * export so a store that was never seeded with a `waitlist` key (neither
 * store.js's createStore() nor the test doubles seed one) still lists cleanly
 * as empty rather than throwing.
 */
function entries(store) {
  store.waitlist = store.waitlist ?? [];
  return store.waitlist;
}

/**
 * Resolve `locationId` and confirm the actor may act on it.
 *
 * Mirrors the checks in requests.create(): the location must exist, belong to
 * the acting identity's tenant, and be one the actor is assigned to. Shared by
 * all three exports so the rule lives in exactly one place.
 *
 * @returns {{id:string, tenant:string}} the resolved location record
 */
function authorizeLocation(store, actor, locationId) {
  if (typeof locationId !== 'string' || locationId === '') {
    throw new ValidationError('locationId is required');
  }

  const location = typeof store.getLocation === 'function'
    ? store.getLocation(locationId)
    : (store.locations ?? []).find((l) => l.id === locationId);

  if (!location) throw new ValidationError(`Unknown location: ${locationId}`);

  // Acting tenant comes only from the resolved identity, never the body.
  if (location.tenant !== actor.tenant) {
    throw new ForbiddenError('Location does not belong to your tenant');
  }

  if (!actor.locations.includes(location.id)) {
    throw new ForbiddenError('You are not assigned to this location');
  }

  return location;
}

/**
 * Next arrival-order sequence number, one past the highest already issued.
 *
 * Deliberately not requests.js's `R-${length+1}-${Date.now()}` shape: arrival
 * order is the whole point of a waitlist, and a clock-derived id is neither a
 * usable sort key nor tie-free when two parties are added in the same
 * millisecond. A monotonic integer, read from the entries themselves rather
 * than from `length`, also survives any future removal from the array without
 * reissuing an id.
 */
function nextSeq(store) {
  return entries(store).reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
}

/**
 * Add a walk-in party to a location's waitlist.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 *   - resolved identity from auth.resolveIdentity. NEVER trust
 *     body.tenant/body.role/body.location for authorization.
 * @param {string} locationId
 * @param {{name:string, party_size?:number, partySize?:number}} body
 * @returns {object} the stored waitlist entry
 */
export function addParty(store, actor, locationId, body) {
  const list = entries(store);
  const location = authorizeLocation(store, actor, locationId);

  if (!body || typeof body !== 'object') {
    throw new ValidationError('name and party_size are required');
  }

  if (typeof body.name !== 'string' || body.name.trim() === '') {
    throw new ValidationError('name is required');
  }
  const name = body.name.trim();

  // `party_size` matches the seed's snake_case convention (local_time,
  // notification_enabled); `partySize` is accepted as an input alias but the
  // stored field is always party_size.
  const rawSize = body.party_size ?? body.partySize;
  if (!Number.isInteger(rawSize) || rawSize < 1) {
    throw new ValidationError('party_size must be an integer of at least 1');
  }

  const seq = nextSeq(store);

  const entry = {
    id: `W-${seq}`,
    tenant: actor.tenant,
    location: location.id,
    name,
    party_size: rawSize,
    status: 'waiting',
    added_by: actor.id,
    seq,
  };

  list.push(entry);

  return entry;
}

/**
 * List a location's waitlist in arrival order.
 *
 * Returns every entry regardless of status; filtering by status was not asked
 * for and is left out per AGENT-RULES.md's scope rule.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 * @param {string} locationId
 * @returns {object[]} a new array, ascending by arrival
 */
export function listWaitlist(store, actor, locationId) {
  const list = entries(store);
  const location = authorizeLocation(store, actor, locationId);

  // Scoped on tenant AND location, so an entry can never surface across
  // tenants even if two tenants somehow shared a location id.
  return list
    .filter((e) => e.tenant === actor.tenant && e.location === location.id)
    .sort((a, b) => a.seq - b.seq);
}

/**
 * Mark a waiting party seated or left.
 *
 * Re-marking a party that already reached a terminal status is a no-op that
 * returns the entry unchanged, matching requests.decide()'s treatment of an
 * already-decided request.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 * @param {string} locationId
 * @param {string} entryId
 * @param {'seated'|'left'} status
 * @returns {object} the waitlist entry
 */
export function updatePartyStatus(store, actor, locationId, entryId, status) {
  const list = entries(store);

  if (!TERMINAL_STATUSES.has(status)) {
    throw new ValidationError(`Invalid status: ${String(status)}`);
  }

  const location = authorizeLocation(store, actor, locationId);

  // Looked up within the authorized tenant+location rather than globally by
  // id: a global lookup followed by a tenant check would reveal, through the
  // difference between 404 and 403, that another tenant's entry exists.
  const entry = list.find(
    (e) => e.id === entryId
      && e.tenant === actor.tenant
      && e.location === location.id,
  );

  if (!entry) throw new NotFoundError(`Unknown waitlist entry: ${String(entryId)}`);

  if (TERMINAL_STATUSES.has(entry.status)) {
    // Already seated or left: no-op, so a double tap at the front desk is safe.
    return entry;
  }

  entry.status = status;

  return entry;
}
