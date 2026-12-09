import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveInstant, AmbiguousLocalTime } from "../src/time.js";

// --- The required DST edge case -------------------------------------------
//
// 2026-11-01 is the US fall-back date: America/New_York clocks go from
// 2:00 AM EDT back to 1:00 AM EST. That means local times from 1:00 AM up
// to (but not including) 2:00 AM on 2026-11-01 occur twice — once in EDT
// (UTC-04:00) and once in EST (UTC-05:00). "01:30" falls in that repeated
// hour, so it is genuinely ambiguous without an explicit offset.
//
// By hand:
//   First occurrence (EDT, UTC-04:00): 2026-11-01 01:30 -04:00
//     -> UTC = local + 4h = 2026-11-01 05:30:00 UTC
//   Second occurrence (EST, UTC-05:00): 2026-11-01 01:30 -05:00
//     -> UTC = local + 5h = 2026-11-01 06:30:00 UTC
// These are two distinct, valid UTC instants for the same local string,
// which is exactly why the function must refuse to guess.

test("ambiguous local time (fall-back repeated hour) throws AmbiguousLocalTime", () => {
  assert.throws(
    () => resolveInstant("2026-11-01 01:30", "America/New_York", null),
    AmbiguousLocalTime
  );
});

test("same ambiguous local time resolves when given an explicit offset (-04:00 / EDT)", () => {
  const result = resolveInstant("2026-11-01 01:30", "America/New_York", "-04:00");
  assert.equal(result.utc, "2026-11-01T05:30:00.000Z");
  assert.equal(result.zone, "America/New_York");
});

test("same ambiguous local time resolves to the other instant with offset -05:00 / EST", () => {
  const result = resolveInstant("2026-11-01 01:30", "America/New_York", "-05:00");
  assert.equal(result.utc, "2026-11-01T06:30:00.000Z");
  assert.equal(result.zone, "America/New_York");
});

// --- Non-existent local time (spring-forward skipped hour) ----------------
//
// 2026-03-08 is the US spring-forward date: America/New_York clocks jump
// from 2:00 AM EST straight to 3:00 AM EDT. Local times from 2:00 AM up to
// (but not including) 3:00 AM on that date never occur at all.

test("non-existent local time (spring-forward skipped hour) throws AmbiguousLocalTime", () => {
  assert.throws(
    () => resolveInstant("2026-03-08 02:30", "America/New_York", null),
    AmbiguousLocalTime
  );
});

test("the skipped local time resolves fine when given an explicit offset", () => {
  // Treat it as still-EST (-05:00), matching how some systems choose to
  // interpret a "missing" local time -- the point is simply that an
  // explicit offset always bypasses the ambiguity check.
  const result = resolveInstant("2026-03-08 02:30", "America/New_York", "-05:00");
  assert.equal(result.utc, "2026-03-08T07:30:00.000Z");
});

// --- Ordinary unambiguous resolution ---------------------------------------

test("unambiguous summer local time resolves directly using DST (EDT, UTC-04:00)", () => {
  const result = resolveInstant("2026-06-15 12:00", "America/New_York", null);
  assert.equal(result.utc, "2026-06-15T16:00:00.000Z");
});

test("unambiguous winter local time resolves directly using standard time (EST, UTC-05:00)", () => {
  const result = resolveInstant("2026-01-15 12:00", "America/New_York", null);
  assert.equal(result.utc, "2026-01-15T17:00:00.000Z");
});

test("a zone with no DST resolves directly without ambiguity even on the US DST date", () => {
  // Asia/Kolkata (IST, UTC+05:30) never observes DST, so 2026-11-01 01:30
  // there is perfectly ordinary.
  const result = resolveInstant("2026-11-01 01:30", "Asia/Kolkata", null);
  assert.equal(result.utc, "2026-10-31T20:00:00.000Z");
  assert.equal(result.zone, "Asia/Kolkata");
});

// --- Input validation -------------------------------------------------------

test("rejects a malformed localTime string", () => {
  assert.throws(() => resolveInstant("not-a-time", "America/New_York", null));
});

test("rejects a malformed offset string", () => {
  assert.throws(() =>
    resolveInstant("2026-06-15 12:00", "America/New_York", "garbage")
  );
});
