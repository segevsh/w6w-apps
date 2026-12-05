/**
 * The Start date range filter of `list-events`, for every scope.
 *
 * Eventbrite filters by start date on all three event lists, but none of them by the instant a
 * caller means (live API, 2026-12-05):
 *
 * - Organization (`/organizations/{id}/events/`, undocumented): `start_date.range_start` and
 *   `start_date.range_end` take `YYYY-MM-DD` only (a datetime is a 400), both or neither (one
 *   alone is a 400), and match the event's LOCAL calendar date, both ends inclusive. A range end
 *   of `9999-12-31` is a 500; `2099-12-31` works.
 * - Venue (`/venues/{id}/events/`): the same keys take `YYYY-MM-DDThh:mm:ssZ` only, need both
 *   ends (one alone matches nothing), and compare against the event's local wall-clock time,
 *   ignoring the `Z`.
 * - Series (`/series/{id}/events/`): documented as datetimes, semantics unmeasured.
 *
 * So a bound given as an instant (`2026-12-05T02:36:23.924Z`) is sent widened by a day, which
 * covers every UTC offset, and the page Eventbrite returns is then trimmed to the exact instant
 * on each event's `start.utc`. A bound given as a bare date (`2026-12-05`) keeps Eventbrite's own
 * meaning, the event's local calendar date, and is not trimmed.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Open ends, measured to be accepted by the endpoints that need both ends. */
const FLOOR = { date: "1900-01-01", datetime: "1970-01-01T00:00:00Z" };
const CEILING = { date: "2099-12-31", datetime: "2099-12-31T23:59:59Z" };

export type RangeScope = "organization" | "venue" | "series";

interface Bound {
  /** A bare `YYYY-MM-DD`: the event's local calendar date, matched by Eventbrite. */
  date?: string;
  /** An instant in epoch ms, matched here against `start.utc`. */
  ms?: number;
}

export interface StartRange {
  start?: Bound;
  end?: Bound;
}

function bound(value: unknown, label: string): Bound | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = String(value).trim();
  if (raw === "") return undefined;
  if (DATE_ONLY.test(raw) && !Number.isNaN(Date.parse(raw))) return { date: raw };
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new Error(
      `${label}: "${raw}" is not a date. Use ISO 8601, e.g. 2026-12-05T00:00:00Z, or a date, 2026-12-05.`,
    );
  }
  return { ms };
}

export function startRange(start: unknown, end: unknown): StartRange {
  return {
    start: bound(start, "Start date range start"),
    end: bound(end, "Start date range end"),
  };
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The `start_date.range_*` query for `scope`, or nothing when no bound is set. */
export function startRangeQuery(
  range: StartRange,
  scope: RangeScope,
): Record<string, string> {
  if (!range.start && !range.end) return {};
  const dateOnly = scope === "organization";
  const side = (b: Bound | undefined, dir: -1 | 1): string => {
    if (!b) {
      const open = dir < 0 ? FLOOR : CEILING;
      return dateOnly ? open.date : open.datetime;
    }
    if (b.date) {
      if (dateOnly) return b.date;
      return `${b.date}T${dir < 0 ? "00:00:00" : "23:59:59"}Z`;
    }
    const widened = isoSeconds(b.ms! + dir * DAY_MS);
    return dateOnly ? widened.slice(0, 10) : widened;
  };
  return {
    "start_date.range_start": side(range.start, -1),
    "start_date.range_end": side(range.end, 1),
  };
}

/** Keep the events whose `start.utc` falls within the range's instant bounds (both inclusive). */
export function trimToRange<T extends { events?: unknown[] }>(res: T, range: StartRange): T {
  const lo = range.start?.ms;
  const hi = range.end?.ms;
  if (lo === undefined && hi === undefined) return res;
  const events = (res.events ?? []).filter((e) => {
    const utc = (e as { start?: { utc?: string } } | null)?.start?.utc;
    const t = utc ? Date.parse(utc) : NaN;
    if (Number.isNaN(t)) return false;
    return (lo === undefined || t >= lo) && (hi === undefined || t <= hi);
  });
  return { ...res, events };
}
