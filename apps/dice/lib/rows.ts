import type { ActionDefinition } from "@w6w/types";
import { isObject, objectInput, query, requiredString } from "./client.ts";
import { fieldParams, selectFields, withFieldsHint } from "./fields.ts";
import { applyFilters, type Filter } from "./filters.ts";
import { declaredVariables, overrideParam, readOverride } from "./override.ts";

export interface RowsResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  totalCount: number | null;
  page: { hasMore: boolean; nextCursor: string | null };
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

export function rowsResult(value: unknown): RowsResult {
  if (!isObject(value) || !Array.isArray(value.edges) || !isObject(value.pageInfo)) {
    throw new Error("DICE returned no valid connection; check resource access.");
  }
  const { hasNextPage, endCursor } = value.pageInfo;
  if (
    typeof hasNextPage !== "boolean" || (endCursor !== null && typeof endCursor !== "string") ||
    (hasNextPage && !endCursor)
  ) throw new Error("DICE returned invalid pagination information.");
  const rows = value.edges.map((edge) => {
    if (!isObject(edge) || !isObject(edge.node)) {
      throw new Error("DICE returned a missing row; refusing an incomplete page.");
    }
    return edge.node;
  });
  if (
    value.totalCount != null &&
    (typeof value.totalCount !== "number" || !Number.isInteger(value.totalCount) ||
      value.totalCount < 0)
  ) {
    throw new Error("DICE returned an invalid totalCount.");
  }
  return {
    rows,
    rowCount: rows.length,
    totalCount: value.totalCount as number | null ?? null,
    page: { hasMore: hasNextPage, nextCursor: hasNextPage ? endCursor as string : null },
    pageInfo: { hasNextPage, endCursor: endCursor as string | null },
  };
}

export interface ListSpec {
  key: string;
  title: string;
  resource: string;
  whereType: string;
  /** The schema type of each row (see ./schema.ts). */
  nodeType: string;
  /** Default selection; callers add to it (or replace it) through the Fields param. */
  fields: string;
  /** A sample selection shown as the Fields placeholder and in its hint. */
  fieldsExample: string;
  filters?: Filter[];
}

/**
 * A list result. Under a Query override, `data` carries the raw GraphQL data and the row fields
 * are present only when the document still returns this resource's connection.
 */
export type ListResult = Partial<RowsResult> & { data?: Record<string, unknown> };

function listDocument(spec: ListSpec, fields: string): string {
  return `query W6WRows($first: Int, $after: String, $where: ${spec.whereType}) {
  viewer {
    ${spec.resource}(first: $first, after: $after, where: $where) {
      totalCount
      pageInfo { endCursor hasNextPage }
      edges { node { ${fields} } }
    }
  }
}`;
}

function looksLikeConnection(value: unknown): boolean {
  return isObject(value) && Array.isArray(value.edges) && isObject(value.pageInfo);
}

/** The constants in each action are schema-verified; every caller value is a GraphQL variable. */
export function listAction(spec: ListSpec): ActionDefinition<Record<string, unknown>, ListResult> {
  const filters = spec.filters ?? [];
  return {
    key: spec.key,
    title: spec.title,
    resource: spec.resource,
    type: "search",
    description:
      "Fetch one page of DICE partner records. Pass page.nextCursor as After to continue.",
    params: [
      ...filters.map((f) => f.param),
      ...fieldParams(spec.nodeType, spec.fields, spec.fieldsExample),
      {
        key: "first",
        row: "page",
        label: "Page size",
        type: "number",
        default: 50,
        validation: { min: 1, max: 500, integer: true },
        hint: "1–500 rows per request (this app's limit).",
      },
      {
        key: "after",
        row: "page",
        label: "After",
        type: "string",
        hint: "Opaque page.nextCursor from the previous result.",
      },
      {
        key: "where",
        label: "Additional filters",
        type: "json",
        advanced: true,
        hint: `DICE ${spec.whereType} object. Cannot duplicate a filter set above.`,
      },
      overrideParam(listDocument(spec, spec.fields), "$first, $after and $where"),
    ],
    output: [
      { key: "rows", type: "array", label: "Rows" },
      { key: "rowCount", type: "number", label: "Rows in this page" },
      { key: "totalCount", type: "number", label: "Total matching rows (when supplied)" },
      { key: "pageInfo", type: "object", label: "DICE pagination" },
      { key: "page.hasMore", type: "boolean", label: "More pages" },
      { key: "page.nextCursor", type: "string", label: "Next cursor" },
      { key: "data", type: "object", label: "GraphQL data (Query override only)" },
    ],
    async execute(input, ctx) {
      const first = input.first ?? 50;
      if (typeof first !== "number" || !Number.isInteger(first) || first < 1 || first > 500) {
        throw new Error("first must be an integer from 1 to 500.");
      }
      const override = readOverride(input);
      const fields = override ? "" : selectFields(spec.nodeType, spec.fields, input);
      const where = applyFilters({ ...objectInput(input.where, "where") }, filters, input);
      const variables: Record<string, unknown> = { first };
      if (input.after !== undefined && input.after !== "") {
        variables.after = requiredString(input.after, "after");
      }
      if (Object.keys(where).length) variables.where = where;
      const document = override ?? listDocument(spec, fields);
      const data = await withFieldsHint(
        input,
        () => query(ctx, document, override ? declaredVariables(override, variables) : variables),
      );
      const connection = isObject(data.viewer) ? data.viewer[spec.resource] : undefined;
      if (!override) return rowsResult(connection);
      return looksLikeConnection(connection) ? { ...rowsResult(connection), data } : { data };
    },
  };
}

export { dateFilter, eventFilter } from "./filters.ts";
