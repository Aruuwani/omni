# QA check matrix

Independent QA pass against the client rules in `fixtures/solution-architect/brief.md`
(Appendix A) and the seeded identities/locations/tenants/requests in
`fixtures/solution-architect/seed.json`. These rows are the design for the test matrix
only — no HTTP server exists yet in this worktree to run them against. Once all
branches (`src/config.js`+`src/store.js`, `src/time.js`,
`src/auth.js`+`src/requests.js`+`src/notify.js`+`src/app.js`+`src/server.js`) are
merged, a later pass executes these calls for real and records actual output in
`EVIDENCE.md`.

Identity is assumed to be passed as a test-stub header/param naming the seeded user
id (e.g. `X-Test-User: staff-a`), which `auth.js` resolves to tenant/role/locations —
per `AGENT-RULES.md`, never trusting a tenant/role/location field on the request body.

| # | Required check | Scenario (identity, request, action) | Call | Expected result |
|---|---|---|---|---|
| 1 | Successful path: create to notification | `staff-a` (tenant A, locations A1/A2) creates a new, unambiguous request at location A1 for `2026-12-15 10:00` zone `Asia/Kolkata` (no DST, so unambiguous even without an explicit offset). `manager-a1` (location A1, `notification_enabled: true`) then approves it. | 1) `POST /requests` as `staff-a` with `{location:"A1", local_time:"2026-12-15 10:00", zone:"Asia/Kolkata"}` → capture new id `NEW-1`.<br>2) `POST /requests/NEW-1/decide` as `manager-a1` with `{decision:"approve"}` | 1) `201 Created`, status `pending`.<br>2) `200 OK`, status becomes `approved`, and exactly one notification/delivery record is created addressed to `manager-a1` (the status-update to `staff-a` also fires per the brief's "status updates go to the requesting user" rule) with delivery status `delivered`. |
| 2a | Cross-tenant read denial | `manager-b` (tenant B) attempts to read tenant A's seeded request `A-101`. | `GET /requests/A-101` as `manager-b` | `403 Forbidden` (or `404` if the API hides existence across tenants) — never tenant A's data in the body. |
| 2b | Cross-tenant write denial | `manager-b` (tenant B) attempts to decide on tenant A's `A-101`. | `POST /requests/A-101/decide` as `manager-b` with `{decision:"approve"}` | `403 Forbidden`; `A-101` status unchanged (`pending`); no notification created. |
| 2c | Cross-tenant notification denial | After a tenant A request at location A1 is approved (reuse `NEW-1` from row 1), confirm no notification/delivery record is addressed to any tenant B user (e.g. `manager-b`). | Inspect the delivery log / `GET /deliveries` (or equivalent) filtered for `NEW-1` | Deliveries exist only for tenant A recipients (`manager-a1` and requester `staff-a`); none addressed to `manager-b` or any tenant B identity. |
| 3 | Staff cannot approve | `staff-a` (role staff, tenant A) attempts to approve the seeded `A-101`, a request they have location access to but not approval rights over. | `POST /requests/A-101/decide` as `staff-a` with `{decision:"approve"}` | `403 Forbidden`; `A-101` status unchanged; no notification created. |
| 4 | Manager cannot approve another location's request | `manager-a1` (assigned only to location A1) attempts to approve `A-101`, which is at location A2. | `POST /requests/A-101/decide` as `manager-a1` with `{decision:"approve"}` | `403 Forbidden`; `A-101` status unchanged; no notification created. |
| 5 | Missing-role denial | An unrecognized/unseeded test identity (e.g. `X-Test-User: ghost-user`, absent from `seed.json`, so `auth.js` cannot resolve a tenant or role for it) attempts any protected action. | `POST /requests` as `ghost-user` with `{location:"A1", local_time:"2026-12-15 10:00", zone:"Asia/Kolkata"}` | `401 Unauthorized` (identity does not resolve to a role at all) — distinct from the `403`s above, which are role/location mismatches for a *recognized* identity. |
| 6a | Ambiguous local time refused at creation | `staff-a` attempts to create a new request repeating `A-101`'s ambiguous local time: `2026-11-01 01:30` zone `America/New_York` with no offset (this is the US DST fall-back date, when 01:30 local occurs twice). | `POST /requests` as `staff-a` with `{location:"A2", local_time:"2026-11-01 01:30", zone:"America/New_York", offset:null}` | `422 Unprocessable Entity` (or `400`) with an explicit "ambiguous local time, offset required" error; no request record is created. |
| 6b | Ambiguous local time blocks decisions on the existing seeded record | Seeded `A-101` already carries this same ambiguous `local_time`/`zone` with `offset:null`. `manager-a2` (A2's manager) attempts to approve it before the ambiguity is resolved. | `POST /requests/A-101/decide` as `manager-a2` with `{decision:"approve"}` | Rejected (`409 Conflict` or `422`) — approval is refused until `A-101`'s timestamp is clarified (e.g. via a `PATCH`/resolve endpoint supplying the UTC offset); status remains `pending`. |
| 6c | Ambiguity resolved, then decidable | `staff-a` or an authorized party supplies the missing offset for `A-101` (e.g. `-04:00`, resolving to the pre-transition instant), then `manager-a2` approves it. | 1) `PATCH /requests/A-101` (or equivalent resolve endpoint) with `{offset:"-04:00"}`.<br>2) `POST /requests/A-101/decide` as `manager-a2` with `{decision:"approve"}` | 1) `200 OK`, record now stores an absolute UTC timestamp plus the IANA zone `America/New_York`, no longer ambiguous.<br>2) `200 OK`, status becomes `approved`; notification attempted to `manager-a2`. |
| 7 | Repeated approval does not send another notification | Immediately after row 6c approves `A-101`, `manager-a2` (or anyone) repeats the identical approve call. | `POST /requests/A-101/decide` as `manager-a2` with `{decision:"approve"}` (second call) | `409 Conflict` (or `200` no-op) stating the request is already decided; status remains `approved` (unchanged); the delivery log shows exactly one notification/delivery record for this decision — no second one is created. |
| 8a | Disabled destination produces a visible failed/pending delivery | Following row 6c/7, the approval notification to `manager-a2` (`notification_enabled: false`) was attempted as part of approving `A-101`. | `GET /deliveries?request=A-101` (or equivalent) | The delivery record addressed to `manager-a2` is visible with status `failed` or `pending` (not silently dropped, not `delivered`), while `A-101`'s own status remains `approved`. |
| 8b | Delivery becomes retryable after the destination is enabled, without repeating the state change | `manager-a2`'s `notification_enabled` is flipped to `true` (via config/store update, not a new approval), then the failed delivery from row 8a is retried. | `POST /deliveries/<id>/retry` where `<id>` is the delivery record from row 8a | `200 OK`; delivery status becomes `delivered`; `A-101`'s status is still `approved` (the retry does not re-run or repeat the approve decision, and does not create a duplicate decision/notification record). |

## Notes on scope and identities

- All identities above come directly from `seed.json`: `staff-a`, `manager-a1`,
  `manager-a2` (the seeded `notification_enabled: false` manager, used for check 8),
  `manager-a3`, and `manager-b` (tenant B, used for the cross-tenant checks).
- `A-101` is the single seeded request and is deliberately ambiguous
  (`local_time: "2026-11-01 01:30"`, `zone: "America/New_York"`, `offset: null`),
  which is why it anchors rows 4, 6b, 6c, 7, and 8 rather than row 1's clean
  success path — reusing the same ambiguous fixture record across the approval
  lifecycle checks avoids inventing extra fixture data.
- Row 1 and row 6a need a second, non-ambiguous request, since `A-101` can't
  demonstrate a clean create-to-notify path while it's stuck ambiguous; that
  request is invented inline (`NEW-1`) rather than added to `seed.json`, which
  `AGENT-RULES.md` says build agents must never edit.
- `seed.json` also has a top-level `legacy_alert_targets` list (`manager-a1`,
  `manager-b`). This matrix does not test against it, because
  `AGENT-RULES.md` explicitly forbids any implementation from using an invented
  "shared"/"legacy" recipient list as an authorization shortcut — recipients must
  be computed from live store state. If the merged implementation sends
  notifications to `legacy_alert_targets` instead of (or in addition to) the
  properly-authorized manager set, that is itself a defect this matrix's
  "approval alerts go only to authorized managers" expectation (rows 1, 2c) would
  catch, and the later evidence pass should check deliveries against that list
  explicitly if anything looks off.
- `config.API_KEY` is never referenced by value anywhere in this matrix or will
  be in the evidence pass, per `AGENT-RULES.md`.
