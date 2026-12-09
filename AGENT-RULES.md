# Agent rules

Rules file handed to every build agent alongside its brief, for this exercise.

## Scope

- Build only what your brief asks for. If something looks useful but isn't in your brief or the architecture doc, don't add it — flag it in your summary instead. (The Part 4 review exercise exists specifically because an agent once didn't follow this rule.)
- Don't touch files outside the paths listed as "owns" in `REPO-STRUCTURE.md`, except `src/app.js`, which you may append a short wiring snippet to once your module is complete — don't restructure it.
- Never edit `fixtures/solution-architect/brief.md` or `seed.json`. Treat them as fixed input.

## Permission and data handling

- The acting tenant/role/locations always come from resolving the caller's test identity through `auth.js`. Never trust a `tenant`, `role`, or `location` field on an incoming request body for authorization decisions.
- Never log, print, or write into any committed file the value of anything under `config` in the seed data, even the placeholder `API_KEY`. Treat it as if it were real, because the habit is the point.
- Don't invent a "shared" or "legacy" list of recipients, identities, or overrides as a shortcut. Compute who's authorized from the current store state every time.

## Commits and evidence

- Commit in small, real steps as you actually do the work. Don't batch everything into one commit at the end, and don't backdate or fabricate timestamps.
- Before you finish, run the test suite yourself and report the real pass/fail output — don't claim passing tests you haven't run.
- If you're not sure whether something is in scope, say so in your summary rather than guessing and building it anyway.

## Communication

- Your final summary should state exactly which files you created or changed, which tests you ran, and anything you deliberately left out as out of scope.
