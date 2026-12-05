import type { Param } from "@w6w/types";
import { isObject } from "./client.ts";

/**
 * One visual filter: a param whose value becomes `where[field]` operators. Every DICE
 * `*WhereInput` field (partner schema, verified 2026-12-04) has one; values only ever travel as
 * the `$where` variable.
 */
export interface Filter {
  key: string;
  field: string;
  param: Param;
  /** The operators this value sets on `where[field]`, e.g. `{ gte: "2026-…" }`. */
  build(value: unknown): Record<string, unknown>;
}

function text(value: unknown, key: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} must be a string.`);
  return value.trim();
}

/** Accepts one ID, a comma/space separated list, or an array; one is `eq`, several are `in`. */
function ids(value: unknown, key: string): Record<string, unknown> {
  const list = Array.isArray(value)
    ? value.map((v) => text(v, key))
    : text(value, key).split(/[\s,]+/).filter(Boolean);
  if (!list.length) throw new Error(`${key} must name at least one ID.`);
  return list.length === 1 ? { eq: list[0] } : { in: [...new Set(list)] };
}

export function dateFilter(
  key: string,
  field: string,
  label: string,
  operator: "gte" | "lt" = "gte",
  advanced = false,
): Filter {
  return {
    key,
    field,
    param: {
      key,
      label,
      type: "datetime",
      ...(advanced ? { advanced } : {}),
    },
    build: (value) => ({ [operator]: text(value, key) }),
  };
}

export function idFilter(
  key: string,
  field: string,
  label: string,
  hint: string,
  advanced = false,
): Filter {
  return {
    key,
    field,
    param: {
      key,
      label,
      type: "string",
      ...(advanced ? { advanced } : {}),
      hint: `${hint} Separate several with commas.`,
    },
    build: (value) => ids(value, key),
  };
}

export function stringFilter(key: string, field: string, label: string, advanced = false): Filter {
  return {
    key,
    field,
    param: { key, label, type: "string", ...(advanced ? { advanced } : {}), hint: "Exact match." },
    build: (value) => ({ eq: text(value, key) }),
  };
}

/** A yes/no filter that can also be left unset (a checkbox cannot say "either"). */
export function boolFilter(key: string, field: string, label: string, advanced = false): Filter {
  return {
    key,
    field,
    param: {
      key,
      label,
      type: "select",
      ...(advanced ? { advanced } : {}),
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }],
      hint: "Leave empty for either.",
    },
    build: (value) => {
      if (value === true || value === "yes") return { eq: true };
      if (value === false || value === "no") return { eq: false };
      throw new Error(`${key} must be yes or no.`);
    },
  };
}

export function enumFilter(key: string, field: string, label: string, values: string[]): Filter {
  return {
    key,
    field,
    param: {
      key,
      label,
      type: "multiselect",
      placeholder: "Any",
      options: values.map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() })),
      hint: "Any of these; leave empty for all.",
    },
    build: (value) => {
      const list = Array.isArray(value) ? value : [value];
      for (const v of list) {
        if (typeof v !== "string" || !values.includes(v)) {
          throw new Error(`${key} must be among ${values.join(", ")}.`);
        }
      }
      return list.length === 1 ? { eq: list[0] } : { in: [...new Set(list)] };
    },
  };
}

/** Lay `filters` out side by side on one form row (e.g. a date range's two ends). */
export function row(id: string, ...filters: Filter[]): Filter[] {
  return filters.map((f) => ({ ...f, param: { ...f.param, row: id } }));
}

export const eventFilter = idFilter(
  "eventId",
  "eventId",
  "Event ID",
  "DICE GraphQL event ID (not the public event URL).",
);

/** Records by their own GraphQL ID. */
export const idsFilter = idFilter("ids", "id", "Record IDs", "Only these DICE IDs.", true);

function empty(value: unknown): boolean {
  return value === undefined || value === null || value === "" ||
    (Array.isArray(value) && value.length === 0);
}

/**
 * Apply each set filter to `where` (the caller's Additional filters), merging operators per field.
 * An operator the caller also set in Additional filters is refused, never silently overridden.
 */
export function applyFilters(
  where: Record<string, unknown>,
  filters: Filter[],
  input: Record<string, unknown>,
): Record<string, unknown> {
  for (const filter of filters) {
    const value = input[filter.key];
    if (empty(value)) continue;
    const ops = filter.build(value);
    const existing = where[filter.field];
    if (existing !== undefined && !isObject(existing)) {
      throw new Error(`where.${filter.field} duplicates ${filter.key}.`);
    }
    for (const op of Object.keys(ops)) {
      const clash = existing && Object.hasOwn(existing, op) ||
        (op === "in" || op === "eq") && existing &&
          (Object.hasOwn(existing, "eq") || Object.hasOwn(existing, "in"));
      if (clash) throw new Error(`where.${filter.field}.${op} duplicates ${filter.key}.`);
    }
    where[filter.field] = { ...existing, ...ops };
  }
  return where;
}
