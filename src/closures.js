// src/closures.js
//
// Location closure dates: an owner or manager marks a calendar date on which
// a location is closed, and bookings that land on that date are refused (the
// enforcement itself lives in requests.create()).
//
// The date is always read in the LOCATION's own IANA time zone — never the
// requester's zone, a request body's zone, or the server's zone.
//
// All authorization is based on the `actor` identity object that callers must
// have already produced via auth.resolveIdentity — never on tenant/role/
// location fields taken from a request body. Nothing here reads or writes
// anything under seed `config`.

// These error classes intentionally duplicate the ones in src/requests.js
// (as src/notify.js also re-declares its own). They are NOT imported from
// requests.js because requests.js imports THIS module: `class X extends Y`
// across an ESM import cycle evaluates `Y` while it is still uninitialised
// and fails at load time. Keeping the dependency one-directional
// (requests.js -> closures.js, never back) avoids the cycle.
//
// Consequence: app.js's statusForError matches `instanceof` against the
// requests.js classes, so errors thrown directly by addClosure would map to
// 500 there. Moot today — addClosure has no HTTP route (out of scope).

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

/** Roles allowed to mark a location closed. */
const CLOSURE_ROLES = new Set(['owner', 'manager']);

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Closures are stored lazily on the store, matching notify.js's
 * `store.deliveries = store.deliveries ?? []`. Called at the top of every
 * export so a store never seeded with a `closures` key reads as "nothing
 * closed" rather than throwing.
 */
function entries(store) {
  store.closures = store.closures ?? [];
  return store.closures;
}

/**
 * True only for a real calendar date in strict YYYY-MM-DD form. Round-trips
 * through Date.UTC so "2026-02-30" is rejected rather than silently rolling
 * over to 2 March.
 */
function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day); // unlike Date.UTC, keeps years 0-99
  return (
    d.getUTCFullYear() === year
    && d.getUTCMonth() === month - 1
    && d.getUTCDate() === day
  );
}

// NOTE: this duplicates the zone-formatting approach of src/time.js's private
// getPartsFormatter/wallTimeInZone. time.js exports neither and is not owned
// by this package, so the calendar date is derived here with the same
// technique (Intl against real zone data, no fixed-offset tables). The right
// follow-up is for time.js to export a `dateInZone` helper and for this to be
// deleted.
const dateFormatterCache = new Map();

function getDateFormatter(zone) {
  let fmt = dateFormatterCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatterCache.set(zone, fmt);
  }
  return fmt;
}

/**
 * The YYYY-MM-DD calendar date that `utcIsoString` falls on in `zone`.
 *
 * `zone` is validated explicitly: Intl.DateTimeFormat with `timeZone:
 * undefined` silently falls back to the SERVER's zone, which would make
 * closure enforcement quietly machine-dependent — the exact bug this feature
 * exists to prevent.
 */
function dateInZone(zone, utcIsoString) {
  if (typeof zone !== 'string' || zone === '') {
    throw new ValidationError('location has no time zone');
  }

  const ms = typeof utcIsoString === 'string' ? Date.parse(utcIsoString) : NaN;
  if (!Number.isFinite(ms)) {
    throw new ValidationError(`Invalid UTC instant: ${String(utcIsoString)}`);
  }

  let parts;
  try {
    parts = getDateFormatter(zone).formatToParts(new Date(ms));
  } catch (err) {
    if (err instanceof RangeError) {
      throw new ValidationError(`Unknown time zone: ${zone}`);
    }
    throw err;
  }

  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return `${o.year}-${o.month}-${o.day}`;
}

function nextSeq(store) {
  // Monotonic and clock-free (unlike requests.js's Date.now()-based ids,
  // which are neither sortable nor tie-free); read from the entries
  // themselves so it survives any future removal without reissuing an id.
  return entries(store).reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
}

/**
 * Mark a date on which a location is closed.
 *
 * Idempotent: marking a (tenant, location, date) that is already closed
 * returns the existing row rather than appending a duplicate, matching
 * requests.decide()'s no-op-on-repeat behaviour.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 *   - resolved identity from auth.resolveIdentity. NEVER trust
 *     body.tenant/body.role/body.location for authorization.
 * @param {string} locationId
 * @param {{date:string, reason?:string}} body - `date` is YYYY-MM-DD, read in
 *   the location's own zone.
 * @returns {object} the closure row
 */
export function addClosure(store, actor, locationId, body) {
  const list = entries(store);

  if (typeof locationId !== 'string' || locationId === '') {
    throw new ValidationError('locationId is required');
  }

  const location = typeof store.getLocation === 'function'
    ? store.getLocation(locationId)
    : (store.locations ?? []).find((l) => l.id === locationId);

  if (!location) throw new ValidationError(`Unknown location: ${locationId}`);

  // Acting tenant/role come only from the resolved identity, never the body.
  if (location.tenant !== actor.tenant) {
    throw new ForbiddenError('Location does not belong to your tenant');
  }
  if (!CLOSURE_ROLES.has(actor.role)) {
    throw new ForbiddenError('Only owners or managers may mark a location closed');
  }
  if (!actor.locations.includes(location.id)) {
    throw new ForbiddenError('You are not assigned to this location');
  }

  if (!body || typeof body !== 'object' || !isValidDate(body.date)) {
    throw new ValidationError('date is required as a real calendar date, YYYY-MM-DD');
  }

  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== 'string' || body.reason.trim() === '') {
      throw new ValidationError('reason, if given, must be a non-empty string');
    }
    reason = body.reason.trim();
  }

  const existing = list.find(
    (c) => c.tenant === actor.tenant
      && c.location === location.id
      && c.date === body.date,
  );
  if (existing) {
    // Idempotent on (tenant, location, date), but a corrected reason must not
    // be silently dropped: that text is quoted back in booking refusals.
    if (reason !== null) existing.reason = reason;
    return existing;
  }

  const seq = nextSeq(store);
  const closure = {
    id: `C-${seq}`,
    tenant: actor.tenant,
    location: location.id,
    date: body.date,
    reason,
    created_by: actor.id,
    seq,
  };

  list.push(closure);

  return closure;
}

/**
 * The closure row (if any) that covers `utcIsoString` at `location`, with the
 * date read in `location.zone`. Exported so callers (requests.create) can
 * build a clear error message from the same lookup that made the decision.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, zone:string}} location - a resolved
 *   location record, not an id: it keeps this from re-resolving and so from
 *   disagreeing with its caller about which location is meant.
 * @param {string} utcIsoString - an ISO 8601 UTC instant
 * @returns {object|null}
 */
export function findClosureForInstant(store, location, utcIsoString) {
  const list = entries(store);

  if (!location || typeof location.id !== 'string') {
    throw new ValidationError('location is required');
  }

  // Scoped on tenant AND location id, so a closure can never leak across
  // tenants even if two tenants somehow shared a location id.
  const here = list.filter(
    (c) => c.tenant === location.tenant && c.location === location.id,
  );

  // Nothing closed here, so there is no date to compare and the zone is not
  // needed: a location whose zone is missing or unusable keeps accepting
  // bookings exactly as it did before closures existed.
  if (here.length === 0) return null;

  // location.zone — the whole point of the feature — never a request's zone.
  const date = dateInZone(location.zone, utcIsoString);

  return here.find((c) => c.date === date) ?? null;
}

/**
 * Is `location` closed on the calendar date `utcIsoString` falls on, as read
 * in the location's own time zone?
 *
 * @param {object} store
 * @param {{id:string, tenant:string, zone:string}} location
 * @param {string} utcIsoString - an ISO 8601 UTC instant
 * @returns {boolean}
 */
export function isLocationClosedOnInstant(store, location, utcIsoString) {
  return findClosureForInstant(store, location, utcIsoString) !== null;
}
