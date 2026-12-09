// src/time.js
//
// Pure time-resolution helpers. This module does not know what a "request"
// is — it only knows how to turn a local wall-clock time plus an IANA zone
// (and an optional explicit UTC offset) into an absolute instant, using the
// zone's real DST rules via Intl. No fixed-offset tables: offsets are
// derived at call time from the actual zone data Node ships with.

/**
 * Thrown when a local time cannot be resolved to a single instant without
 * an explicit UTC offset (either because it's ambiguous — the repeated
 * hour during a fall-back transition — or non-existent — the skipped hour
 * during a spring-forward transition).
 */
export class AmbiguousLocalTime extends Error {
  constructor(message) {
    super(message);
    this.name = "AmbiguousLocalTime";
  }
}

const LOCAL_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/;

const OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/;

/**
 * Parse a "YYYY-MM-DD HH:mm[:ss]" string into its numeric components.
 */
function parseLocalTime(localTime) {
  const m = LOCAL_TIME_RE.exec(localTime);
  if (!m) {
    throw new Error(
      `Invalid localTime "${localTime}": expected "YYYY-MM-DD HH:mm" (optionally ":ss")`
    );
  }
  const [, year, month, day, hour, minute, second] = m;
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: second ? Number(second) : 0,
  };
}

/**
 * Parse a "+HH:mm" / "-HH:mm" offset string into a signed number of minutes.
 */
function parseOffset(offset) {
  const m = OFFSET_RE.exec(offset);
  if (!m) {
    throw new Error(`Invalid offset "${offset}": expected "+HH:mm" or "-HH:mm"`);
  }
  const [, sign, hh, mm] = m;
  const magnitude = Number(hh) * 60 + Number(mm);
  return sign === "-" ? -magnitude : magnitude;
}

// Reused formatter: pulls the wall-clock fields a given instant renders as
// inside a given IANA zone.
const partsFormatterCache = new Map();

function getPartsFormatter(zone) {
  let fmt = partsFormatterCache.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatterCache.set(zone, fmt);
  }
  return fmt;
}

/**
 * Given an absolute instant (a Date / ms-since-epoch), return the wall-clock
 * components that instant renders as in `zone`.
 */
function wallTimeInZone(zone, instantMs) {
  const parts = getPartsFormatter(zone).formatToParts(new Date(instantMs));
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return {
    year: Number(o.year),
    month: Number(o.month),
    day: Number(o.day),
    hour: Number(o.hour === "24" ? "00" : o.hour),
    minute: Number(o.minute),
    second: Number(o.second),
  };
}

/**
 * The UTC offset (in minutes, UTC - local sign convention: positive means
 * the zone is ahead of UTC) that `zone` is observing at the given instant.
 */
function offsetMinutesAt(zone, instantMs) {
  const w = wallTimeInZone(zone, instantMs);
  // Wall-clock time, reinterpreted as if it were UTC, minus the actual
  // instant, gives the zone's offset from UTC at that instant.
  const asIfUtcMs = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return (asIfUtcMs - instantMs) / 60000;
}

function sameWallClock(a, b) {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

/**
 * Resolve `localTime` (a "YYYY-MM-DD HH:mm" string) in `zone` to a UTC
 * instant (in ms since epoch), throwing AmbiguousLocalTime if the local
 * time is ambiguous (fall-back repeated hour) or non-existent (spring-
 * forward skipped hour) in that zone.
 */
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function resolveUnambiguous(localTime, zone, local) {
  // Treat the local wall-clock fields as if they were UTC epoch fields —
  // this "naive" instant is just an arithmetic anchor, not a real instant.
  const naiveMs = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second
  );

  // Sample the zone's offset a day before and a day after the naive
  // anchor. DST shifts are at most a couple of hours and happen at most
  // a handful of times a year, so a +/-1 day window reliably brackets
  // any transition that falls on the target date without depending on
  // a fixed offset table.
  const offsetBefore = offsetMinutesAt(zone, naiveMs - ONE_DAY_MS);
  const offsetAfter = offsetMinutesAt(zone, naiveMs + ONE_DAY_MS);

  const candidateAMs = naiveMs - offsetBefore * 60000;
  const candidateBMs = naiveMs - offsetAfter * 60000;

  if (offsetBefore === offsetAfter) {
    // No transition bracketed: single, unambiguous resolution.
    return candidateAMs;
  }

  // We're near a DST transition. Check which (if any) candidate instant
  // actually renders back as the requested local wall-clock time.
  const aMatches = sameWallClock(wallTimeInZone(zone, candidateAMs), local);
  const bMatches = sameWallClock(wallTimeInZone(zone, candidateBMs), local);

  if (aMatches && bMatches && candidateAMs !== candidateBMs) {
    throw new AmbiguousLocalTime(
      `"${localTime}" in ${zone} is ambiguous (it falls in the repeated hour of a ` +
        `fall-back DST transition). Provide an explicit UTC offset to disambiguate.`
    );
  }

  if (!aMatches && !bMatches) {
    throw new AmbiguousLocalTime(
      `"${localTime}" in ${zone} does not exist (it falls in the skipped hour of a ` +
        `spring-forward DST transition). Provide an explicit UTC offset to resolve it.`
    );
  }

  return aMatches ? candidateAMs : candidateBMs;
}

/**
 * Resolve a local time in a given IANA zone to an absolute UTC instant.
 *
 * @param {string} localTime - e.g. "2026-11-01 01:30"
 * @param {string} zone - an IANA zone name, e.g. "America/New_York"
 * @param {string|null} offset - an explicit UTC offset like "-04:00", or
 *   null to derive the offset from the zone's DST rules.
 * @returns {{ utc: string, zone: string }} utc is an ISO 8601 UTC string.
 */
export function resolveInstant(localTime, zone, offset) {
  const local = parseLocalTime(localTime);

  let instantMs;
  if (offset !== null && offset !== undefined) {
    const offsetMinutes = parseOffset(offset);
    const naiveMs = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second
    );
    instantMs = naiveMs - offsetMinutes * 60000;
  } else {
    instantMs = resolveUnambiguous(localTime, zone, local);
  }

  return {
    utc: new Date(instantMs).toISOString(),
    zone,
  };
}
