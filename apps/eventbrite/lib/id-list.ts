/**
 * An id list for an Eventbrite comma-separated query parameter (`venue_filter`, `event_ids`,
 * `attendee_ids`, …): typed as `1, 2`, or an array mapped from an upstream step. Blank entries
 * are dropped; nothing left means the parameter is not sent.
 */
export function idList(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const ids = (Array.isArray(value) ? value : String(value).split(","))
    .map((v) => String(v).trim())
    .filter(Boolean);
  return ids.length > 0 ? ids.join(",") : undefined;
}
