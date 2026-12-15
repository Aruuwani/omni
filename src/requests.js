// src/requests.js
//
// Core request lifecycle: create (staff) -> decide (manager, approve/reject)
// -> notify. All authorization is based on the `actor` identity object that
// callers must have already produced via auth.resolveIdentity — never on
// tenant/role/location fields taken from a request body.

import { resolveInstant } from './time.js';
import { dispatch } from './notify.js';
import { findClosureForInstant } from './closures.js';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

// Subclasses ValidationError so app.js's statusForError maps a refused
// booking to 400 via its existing `instanceof ValidationError` check, with no
// change to app.js, while callers can still catch this precise type.
export class LocationClosedError extends ValidationError {
  constructor(message) {
    super(message);
    this.name = 'LocationClosedError';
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

function nextRequestId(store) {
  return `R-${(store.requests?.length ?? 0) + 1}-${Date.now()}`;
}

/**
 * Create a new booking-change request.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 *   - resolved identity from auth.resolveIdentity. NEVER trust
 *     body.tenant/body.role for authorization.
 * @param {{location:string, local_time:string, zone:string, offset?:string|null}} body
 */
export function create(store, actor, body) {
  if (!body || typeof body.location !== 'string') {
    throw new ValidationError('location is required');
  }
  if (typeof body.local_time !== 'string' || typeof body.zone !== 'string') {
    throw new ValidationError('local_time and zone are required');
  }

  const location = typeof store.getLocation === 'function'
    ? store.getLocation(body.location)
    : (store.locations ?? []).find((l) => l.id === body.location);

  if (!location) throw new ValidationError(`Unknown location: ${body.location}`);

  // Acting tenant comes only from the resolved identity, never the body.
  if (location.tenant !== actor.tenant) {
    throw new ForbiddenError('Location does not belong to your tenant');
  }

  // Staff may only create requests for locations they are assigned to.
  if (!actor.locations.includes(location.id)) {
    throw new ForbiddenError('You are not assigned to this location');
  }

  // Throws AmbiguousLocalTime (from src/time.js) if the local time cannot be
  // resolved unambiguously without an explicit offset — e.g. during a
  // daylight-saving fall-back transition. We let that propagate; callers
  // (src/app.js) are responsible for turning it into a 4xx response asking
  // for a disambiguating offset.
  const resolved = resolveInstant(body.local_time, body.zone, body.offset ?? null);

  // Refuse a booking on a date the location is closed. The date is read in the
  // LOCATION's own zone (location.zone), not body.zone. This must come after
  // resolveInstant — the date can only be judged once we hold an absolute
  // instant, so an ambiguous local time still raises AmbiguousLocalTime first
  // — and before the push/dispatch below, so a refused booking leaves no
  // request row and no notification behind.
  // Bookings are point-in-time (a single local_time, no duration), so only the
  // start instant's date is judged.
  let closure;
  try {
    closure = findClosureForInstant(store, location, resolved.utc);
  } catch (err) {
    // closures.js declares its own ValidationError (importing this file's
    // would be an import cycle). Re-raise it as ours so app.js maps it to 400
    // rather than 500 when a location's zone is unusable.
    if (err?.name === 'ValidationError') throw new ValidationError(err.message);
    throw err;
  }
  if (closure) {
    throw new LocationClosedError(
      `Location ${location.id} is closed on ${closure.date} (${location.zone})`
      + (closure.reason ? `: ${closure.reason}` : ''),
    );
  }

  const request = {
    id: body.id ?? nextRequestId(store),
    tenant: actor.tenant,
    location: location.id,
    requester: actor.id,
    status: 'pending',
    local_time: body.local_time,
    zone: resolved.zone,
    offset: body.offset ?? null,
    utc: resolved.utc,
  };

  store.requests.push(request);

  // Notify authorized managers for this request's own tenant+location.
  dispatch(store, request, 'approval_needed');

  return request;
}

function findRequest(store, requestId) {
  const request = (store.requests ?? []).find((r) => r.id === requestId);
  if (!request) throw new NotFoundError(`Unknown request: ${requestId}`);
  return request;
}

/**
 * Approve or reject a pending request.
 *
 * @param {object} store
 * @param {{id:string, tenant:string, role:string, locations:string[]}} actor
 * @param {string} requestId
 * @param {'approve'|'reject'} decision
 */
export function decide(store, actor, requestId, decision) {
  if (decision !== 'approve' && decision !== 'reject') {
    throw new ValidationError(`Invalid decision: ${decision}`);
  }

  const request = findRequest(store, requestId);

  if (actor.role !== 'manager') {
    throw new ForbiddenError('Only managers may decide requests');
  }
  if (actor.tenant !== request.tenant) {
    throw new ForbiddenError('Cannot decide a request outside your tenant');
  }
  if (!actor.locations.includes(request.location)) {
    throw new ForbiddenError('You are not a manager for this request\'s location');
  }

  if (request.status !== 'pending') {
    // Already decided: no-op, no duplicate notification.
    return request;
  }

  request.status = decision === 'approve' ? 'approved' : 'rejected';
  dispatch(store, request, 'request_decided');

  return request;
}
