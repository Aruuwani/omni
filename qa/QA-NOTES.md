# QA notes — where this fits in the layering

This worktree has no view of the other three agents' branches
(`src/config.js`+`src/store.js`, `src/time.js`, and
`src/auth.js`+`src/requests.js`+`src/notify.js`+`src/app.js`+`src/server.js`),
and no merged server to call. So what I actually produced here is a *design* for
the independent QA pass, not test output: `CHECK-MATRIX.md` turns the brief's
required checks into concrete rows — specific seeded identity, specific seeded or
invented request, specific HTTP call, specific expected status/effect — grounded
in `fixtures/solution-architect/seed.json` rather than in the brief's prose. I
deliberately didn't invent any identities, requests, or locations beyond what's
seeded (plus one minimal unambiguous request I had to add inline because the
only seeded request, `A-101`, is intentionally ambiguous and can't exercise a
clean success path). I also didn't run anything or write placeholder
pass/fail numbers — `AGENT-RULES.md`'s instruction not to claim test output I
haven't produced applies to QA work just as much as to the build agents, and
fabricating rows in an `EVIDENCE.md` at this stage would be worse than useless:
it would look like verification that never happened.

## The layering, as I understand it from doing this

1. **Agent self-test.** Each build agent runs its own unit/integration tests
   against the module it owns, before handing off. That catches "does my code
   do what I meant it to do" — it can't catch cross-module integration bugs
   (e.g. does `auth.js`'s notion of a manager's location actually line up with
   what `requests.js` checks before calling `notify.js`), because no single
   build agent has the full picture, and it's also structurally not
   independent: an agent grading its own understanding of the brief will
   reproduce its own misreadings.

2. **This pass (first independent QA).** I'm not implementing anything and I
   don't have a stake in any one module's design, so my job is to re-derive the
   required behavior straight from the client-facing brief and seed data, not
   from whatever the build agents decided along the way. The value of doing
   this *before* integration, as a design doc rather than a live test run, is
   that the check matrix becomes a shared, falsifiable contract: once branches
   merge, whoever runs these rows can't quietly redefine "cross-tenant denial"
   to mean whatever the merged code happens to do. Writing the matrix also
   surfaced ambiguity in the brief itself I'd have missed just reading it once
   — e.g. the brief says ambiguous timestamps must be "refused until the
   ambiguity is resolved," but doesn't say whether that only blocks creation or
   also blocks deciding an already-created ambiguous record; I had to pick an
   interpretation (row 6b: it blocks decisions too) and flag it as a row
   rather than silently assume it.

3. **Second, adversarial QA pass.** Whoever does that pass should actually run
   against the merged, working system and is explicitly trying to break it
   rather than confirm it works — fuzzing identities, racing repeated
   approvals, toggling `notification_enabled` mid-flight, checking what happens
   when `legacy_alert_targets` is present in `seed.json` but (per
   `AGENT-RULES.md`) must not be used as an authorization shortcut. My matrix
   gives them a floor of required scenarios to start from, not a ceiling — they
   should assume my rows are necessary but not sufficient.

4. **Human gate.** The actual sign-off that this is safe to call "done" for the
   take-home. The matrix and (later) `EVIDENCE.md` exist so that gate is a
   quick read of concrete pass/fail rows tied to the brief's exact client
   rules, instead of someone having to re-derive from scratch whether "manager
   cannot approve another location's request" was actually exercised.

The honest limitation of this pass: I'm reasoning about an API shape
(`POST /requests`, `POST /requests/:id/decide`, `POST /deliveries/:id/retry`)
that the implementing agents haven't necessarily committed to yet, and about a
timestamp-resolution endpoint (row 6c) that may not exist at all — that's a
guess at the minimum the brief requires, not a contract I've confirmed is
real. Whoever runs the integration pass needs to either match these calls to
the actual routes or flag where the real API diverges from what this matrix
assumed.
