// src/notify.js
//
// Notification dispatch. Recipients are ALWAYS computed from current store
// state via the store's own lookups — never from a static, "legacy", or
// "shared alerts channel" list. See AGENT-RULES.md and Appendix A backlog
// item 3: removing manager checks / using a shared channel is explicitly
// rejected as unsafe, even "for the demo".

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

const VALID_KINDS = new Set(['approval_needed', 'request_decided']);

/**
 * Fixed notification templates. Deterministic by construction: pure string
 * interpolation over fields already on the request, so the same
 * (request, kind) always renders a byte-identical message. No model call, no
 * clock read, no randomness — "deterministic language generation" here means
 * exactly this, not a generated-then-frozen string.
 *
 * These carry the MINIMUM request details needed to act: which request, where,
 * the requested wall-clock time and its zone, who asked (so a manager has
 * context), and the outcome once decided. Deliberately absent: anything under
 * seed `config`, any other user's record, and any other tenant's data.
 *
 * Note the use of `local_time` + `zone` rather than `utc`: seeded request
 * `A-101` carries no `utc` field at all (see EVIDENCE.md check 9), so a
 * template reading `request.utc` would interpolate the literal string
 * "undefined" into a real manager's notification. Rendering the wall-clock
 * time the requester actually asked for is both safer and more useful to a
 * human reader.
 */
const NOTIFICATION_TEMPLATES = {
  approval_needed: (r) =>
    `Booking change ${r.id} at ${r.location} needs approval: `
    + `${r.local_time} ${r.zone} (requested by ${r.requester}).`,
  request_decided: (r) =>
    `Booking change ${r.id} at ${r.location} was ${r.status}: `
    + `${r.local_time} ${r.zone}.`,
};

/**
 * Render the notification text for a request/kind pair.
 */
function renderNotification(request, kind) {
  const template = NOTIFICATION_TEMPLATES[kind];
  if (!template) throw new ValidationError(`Unknown notification kind: ${kind}`);
  return template(request);
}

/**
 * Compute the recipient id(s) for a notification kind on a given request.
 * Kept as its own function so the "never a static list" rule is visibly
 * enforced in one place.
 */
function recipientsFor(store, request, kind) {
  if (kind === 'approval_needed') {
    // Always recomputed from the store for this request's own tenant and
    // location — a Cedar Cafe manager must never show up here for an Ember
    // Table request, or vice versa, because store.listManagersFor scopes by
    // (tenant, location) itself.
    return store.listManagersFor(request.tenant, request.location);
  }
  if (kind === 'request_decided') {
    return [request.requester];
  }
  throw new ValidationError(`Unknown notification kind: ${kind}`);
}

/**
 * Build/find the delivery row for (request, kind, recipient) and record a
 * delivery attempt against it. The brief describes the delivery key as
 * (request_id, kind); in practice a single kind can have multiple distinct
 * recipients (e.g. several managers for one location), so the row is keyed
 * on (request_id, kind, recipient) to avoid recipients overwriting one
 * another's delivery state, while still deduplicating repeat dispatches for
 * the same recipient into attempts on the same row rather than new rows.
 */
function recordDelivery(store, request, kind, recipient) {
  store.deliveries = store.deliveries ?? [];

  const deliveryId = `${request.id}:${kind}:${recipient}`;
  let delivery = store.deliveries.find((d) => d.id === deliveryId);

  if (!delivery) {
    delivery = {
      id: deliveryId,
      request_id: request.id,
      kind,
      recipient,
      status: 'pending',
      attempts: 0,
      // Rendered once, when the row is created, and never recomputed: a retry
      // must resend the message that was composed for the original event, not
      // re-derive it from a request whose state may have moved on since.
      text: renderNotification(request, kind),
    };
    store.deliveries.push(delivery);
  }

  attemptDelivery(store, delivery);
  return delivery;
}

/**
 * Perform one delivery attempt in place, updating attempts/status. Does not
 * create or look up rows — callers (dispatch/retry) handle that.
 */
function attemptDelivery(store, delivery) {
  delivery.attempts += 1;

  const recipientUser = typeof store.getUser === 'function'
    ? store.getUser(delivery.recipient)
    : (store.users ?? []).find((u) => u.id === delivery.recipient);

  // notification_enabled defaults to true when unset; only an explicit
  // `false` (e.g. manager-a2 in the seed) should fail delivery.
  const enabled = !recipientUser || recipientUser.notification_enabled !== false;

  delivery.status = enabled ? 'sent' : 'failed';
  return delivery;
}

/**
 * Dispatch a notification of `kind` for `request`. Never throws for a
 * disabled recipient — that is recorded as a failed delivery instead, so it
 * stays visible and retryable.
 */
export function dispatch(store, request, kind) {
  const recipients = recipientsFor(store, request, kind);
  return recipients.map((recipient) => recordDelivery(store, request, kind, recipient));
}

export class UnknownDelivery extends Error {
  constructor(deliveryId) {
    super(`Unknown delivery: ${String(deliveryId)}`);
    this.name = 'UnknownDelivery';
  }
}

/**
 * Retry a single delivery by id. Only touches the delivery row — never the
 * underlying request's status, per the brief ("retryable without repeating
 * the state change").
 */
export function retry(store, deliveryId) {
  const delivery = (store.deliveries ?? []).find((d) => d.id === deliveryId);
  if (!delivery) throw new UnknownDelivery(deliveryId);
  return attemptDelivery(store, delivery);
}

/**
 * Read-only lookup, so a failed delivery is actually observable (e.g. over
 * HTTP) rather than only inferable — added during integration, since neither
 * create() nor decide() returns delivery state in their own response body.
 */
export function getDelivery(store, deliveryId) {
  const delivery = (store.deliveries ?? []).find((d) => d.id === deliveryId);
  if (!delivery) throw new UnknownDelivery(deliveryId);
  return delivery;
}
