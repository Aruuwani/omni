// src/app.js
//
// Minimal plain-Node HTTP routing. No business logic here — every route
// resolves the caller's identity via auth.js and then delegates straight
// into requests.js / notify.js, which own all validation and permission
// checks.

import { resolveIdentity, UnknownIdentity } from './auth.js';
import { create, decide, ValidationError, ForbiddenError, NotFoundError } from './requests.js';
import { retry, UnknownDelivery, getDelivery } from './notify.js';

const IDENTITY_HEADER = 'x-test-identity';

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new ValidationError('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function statusForError(err) {
  if (err instanceof UnknownIdentity) return 401;
  if (err instanceof ValidationError) return 400;
  if (err instanceof ForbiddenError) return 403;
  if (err instanceof NotFoundError) return 404;
  if (err instanceof UnknownDelivery) return 404;
  if (err.name === 'AmbiguousLocalTime') return 400;
  return 500;
}

/**
 * Create a request handler bound to a given store. `store` is expected to
 * match the shape created by store.js's createStore(seed).
 */
export function createApp(store) {
  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const idHeader = req.headers[IDENTITY_HEADER];

      if (req.method === 'POST' && url.pathname === '/requests') {
        const actor = resolveIdentity(store, idHeader);
        const body = await readJsonBody(req);
        const request = create(store, actor, body);
        return sendJson(res, 201, request);
      }

      const decideMatch = url.pathname.match(/^\/requests\/([^/]+)\/decide$/);
      if (req.method === 'POST' && decideMatch) {
        const actor = resolveIdentity(store, idHeader);
        const body = await readJsonBody(req);
        const request = decide(store, actor, decideMatch[1], body.decision);
        return sendJson(res, 200, request);
      }

      const retryMatch = url.pathname.match(/^\/deliveries\/([^/]+)\/retry$/);
      if (req.method === 'POST' && retryMatch) {
        // Identity is still resolved so an unknown caller is rejected, even
        // though notify.retry itself doesn't take an actor today.
        resolveIdentity(store, idHeader);
        const delivery = retry(store, retryMatch[1]);
        return sendJson(res, 200, delivery);
      }

      const deliveryMatch = url.pathname.match(/^\/deliveries\/([^/]+)$/);
      if (req.method === 'GET' && deliveryMatch) {
        resolveIdentity(store, idHeader);
        const delivery = getDelivery(store, deliveryMatch[1]);
        return sendJson(res, 200, delivery);
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = statusForError(err);
      if (status === 500) {
        // eslint-disable-next-line no-console
        console.error(err);
      }
      return sendJson(res, status, { error: err.name ?? 'Error', message: err.message });
    }
  };
}
