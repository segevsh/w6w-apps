import type { ActionDefinition, HookContext } from "@w6w/types";
import { isObject, query, requiredString } from "../lib/client.ts";
import {
  RETURN_PAGE_LIMIT,
  RETURN_PAGE_SIZE,
  RETURNED_TYPES_QUERY,
  RETURNS_QUERY,
  SOLD_COUNT_BATCH,
  soldCountQuery,
  TICKET_TYPE_FIELDS,
} from "../lib/ticket-types.ts";

type Row = Record<string, unknown>;

interface Pool {
  id: string;
  name: string | null;
  allocation: number | null;
  soldQty?: number | null;
  returnedQty?: number;
  netSoldQty?: number | null;
  remainingQty?: number | null;
}

export interface TicketTypesResult {
  rows: Row[];
  rowCount: number;
  currency: string | null;
  pools: Pool[];
  totals: {
    allocation: number | null;
    soldQty: number | null;
    returnedQty: number | null;
    netSoldQty: number | null;
  };
}

function countOf(value: unknown): number | null {
  if (!isObject(value)) throw new Error("DICE returned no ticket count; check ticket access.");
  const total = value.totalCount;
  if (total == null) return null;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0) {
    throw new Error("DICE returned an invalid ticket count.");
  }
  return total;
}

function intOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** Ticket records per type. DICE keeps a returned ticket in this count (verified live). */
async function soldCounts(ctx: HookContext, eventId: string, ids: string[]) {
  const sold = new Map<string, number | null>();
  for (let start = 0; start < ids.length; start += SOLD_COUNT_BATCH) {
    const batch = ids.slice(start, start + SOLD_COUNT_BATCH);
    const variables: Record<string, unknown> = { eventId };
    batch.forEach((id, i) => (variables[`t${i}`] = id));
    const data = await query(ctx, soldCountQuery(batch.length), variables);
    if (!isObject(data.viewer)) throw new Error("DICE returned no viewer for ticket counts.");
    const viewer = data.viewer;
    batch.forEach((id, i) => sold.set(id, countOf(viewer[`t${i}`])));
  }
  return sold;
}

/** Every return of the event, grouped by the returned ticket's type ("" when unresolved). */
async function returnCounts(ctx: HookContext, eventId: string) {
  const ticketIds: string[] = [];
  let after: string | undefined;
  for (let page = 0;; page++) {
    if (page === RETURN_PAGE_LIMIT) {
      throw new Error(
        `This event has more than ${RETURN_PAGE_LIMIT * RETURN_PAGE_SIZE} returns; ` +
          "turn off sold counts and use List returns instead.",
      );
    }
    const variables: Record<string, unknown> = { eventId, first: RETURN_PAGE_SIZE };
    if (after) variables.after = after;
    const data = await query(ctx, RETURNS_QUERY, variables);
    const conn = isObject(data.viewer) ? data.viewer.returns : undefined;
    if (!isObject(conn) || !Array.isArray(conn.edges) || !isObject(conn.pageInfo)) {
      throw new Error("DICE returned no valid returns connection; check returns access.");
    }
    for (const edge of conn.edges) {
      const node = isObject(edge) ? edge.node : undefined;
      if (!isObject(node) || typeof node.ticketId !== "string") {
        throw new Error("DICE returned a return without a ticket ID.");
      }
      ticketIds.push(node.ticketId);
    }
    const { hasNextPage, endCursor } = conn.pageInfo;
    if (hasNextPage !== true) break;
    if (typeof endCursor !== "string" || !endCursor) {
      throw new Error("DICE returned invalid returns pagination information.");
    }
    after = endCursor;
  }

  const typeOf = new Map<string, string>();
  const unique = [...new Set(ticketIds)];
  for (let start = 0; start < unique.length; start += RETURN_PAGE_SIZE) {
    const ids = unique.slice(start, start + RETURN_PAGE_SIZE);
    const data = await query(ctx, RETURNED_TYPES_QUERY, { ids, first: ids.length });
    const conn = isObject(data.viewer) ? data.viewer.tickets : undefined;
    if (!isObject(conn) || !Array.isArray(conn.edges)) {
      throw new Error("DICE returned no valid tickets connection; check ticket access.");
    }
    for (const edge of conn.edges) {
      const node = isObject(edge) ? edge.node : undefined;
      const type = isObject(node) ? node.ticketType : undefined;
      if (isObject(node) && typeof node.id === "string" && isObject(type)) {
        typeOf.set(node.id, String(type.id));
      }
    }
  }
  const returned = new Map<string, number>();
  for (const id of ticketIds) {
    const type = typeOf.get(id) ?? "";
    returned.set(type, (returned.get(type) ?? 0) + 1);
  }
  return returned;
}

function remaining(allocation: number | null, net: number | null): number | null {
  return allocation !== null && net !== null ? Math.max(allocation - net, 0) : null;
}

function sum(values: (number | null | undefined)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (typeof v !== "number") return null;
    total += v;
  }
  return total;
}

const action: ActionDefinition<Record<string, unknown>, TicketTypesResult> = {
  key: "ticket-types-list",
  type: "read",
  resource: "ticket-types",
  title: "List ticket types",
  description: "List every ticket type of a DICE event in full: price, face value, door price, " +
    "allocation, price tiers and ticket pool, plus how many were sold, returned and remain.",
  params: [
    {
      key: "eventId",
      label: "Event ID",
      type: "string",
      required: true,
      hint: "DICE GraphQL event ID from List events (not the public event URL).",
    },
    {
      key: "includeArchived",
      label: "Include archived",
      type: "boolean",
      default: true,
      hint: "Archived ticket types are no longer on sale but may have sold tickets.",
    },
    {
      key: "includeSold",
      label: "Include sold counts",
      type: "boolean",
      default: true,
      hint: "Counts sold and returned tickets per type. Needs ticket and return access.",
    },
  ],
  output: [
    { key: "rows", type: "array", label: "Ticket types" },
    { key: "rowCount", type: "number", label: "Ticket types returned" },
    { key: "currency", type: "string", label: "Currency of every price (amounts in cents)" },
    { key: "pools", type: "array", label: "Ticket pools (shared allocations)" },
    { key: "totals", type: "object", label: "Event totals" },
  ],
  async execute(input, ctx) {
    const eventId = requiredString(input.eventId, "eventId");
    const data = await query(
      ctx,
      `query W6WTicketTypes($id: ID!) {
      node(id: $id) { __typename ... on Event {
        currency totalTicketAllocationQty ticketPools { id name allocation }
        ticketTypes { ${TICKET_TYPE_FIELDS} }
      } }
    }`,
      { id: eventId },
    );
    if (!isObject(data.node) || data.node.__typename !== "Event") {
      throw new Error("DICE event not found or not accessible.");
    }
    const event = data.node;
    const list = event.ticketTypes ?? [];
    const poolList = event.ticketPools ?? [];
    if (!Array.isArray(list) || !list.every(isObject)) {
      throw new Error("DICE returned malformed ticket types.");
    }
    if (!Array.isArray(poolList) || !poolList.every(isObject)) {
      throw new Error("DICE returned malformed ticket pools.");
    }
    const pools: Pool[] = poolList.map((p) => ({
      id: String(p.id),
      name: typeof p.name === "string" ? p.name : null,
      allocation: intOrNull(p.allocation),
    }));
    const poolById = new Map(pools.map((p) => [p.id, p]));
    const allTypes = list as Row[];
    const currency = typeof event.currency === "string" ? event.currency : null;
    const allocation = intOrNull(event.totalTicketAllocationQty);

    let rows = allTypes;
    if (input.includeSold === false) {
      if (input.includeArchived === false) rows = rows.filter((r) => r.archived !== true);
      rows = rows.map((r) => ({ ...r, pool: poolById.get(String(r.ticketPoolId)) ?? null }));
      return {
        rows,
        rowCount: rows.length,
        currency,
        pools,
        totals: { allocation, soldQty: null, returnedQty: null, netSoldQty: null },
      };
    }

    // Counted over every type, archived included, so pool and event totals stay whole.
    const ids = allTypes.map((r) => requiredString(r.id, "ticket type id"));
    const sold = await soldCounts(ctx, eventId, ids);
    const returned = ids.length ? await returnCounts(ctx, eventId) : new Map<string, number>();
    const net = (id: string) => {
      const s = sold.get(id) ?? null;
      return s === null ? null : Math.max(s - (returned.get(id) ?? 0), 0);
    };
    for (const pool of pools) {
      const members = ids.filter((_id, i) => String(allTypes[i].ticketPoolId) === pool.id);
      pool.soldQty = sum(members.map((id) => sold.get(id)));
      pool.returnedQty = members.reduce((n, id) => n + (returned.get(id) ?? 0), 0);
      pool.netSoldQty = sum(members.map(net));
      pool.remainingQty = remaining(pool.allocation, pool.netSoldQty);
    }

    rows = allTypes.map((r, i) => {
      const id = ids[i];
      const netSoldQty = net(id);
      const pool = poolById.get(String(r.ticketPoolId)) ?? null;
      const own = intOrNull(r.totalTicketAllocationQty);
      // A type's own allocation of 0 means "governed by its pool" on pooled events (verified live).
      const limits = [
        own && own > 0 ? remaining(own, netSoldQty) : null,
        pool ? pool.remainingQty ?? null : null,
      ].filter((v): v is number => v !== null);
      return {
        ...r,
        soldQty: sold.get(id) ?? null,
        returnedQty: returned.get(id) ?? 0,
        netSoldQty,
        remainingQty: limits.length ? Math.min(...limits) : null,
        pool: pool ? { id: pool.id, name: pool.name, allocation: pool.allocation } : null,
      };
    });
    if (input.includeArchived === false) rows = rows.filter((r) => r.archived !== true);

    const typeSold = ids.map((id) => sold.get(id));
    return {
      rows,
      rowCount: rows.length,
      currency,
      pools,
      totals: {
        allocation,
        soldQty: sum(typeSold),
        returnedQty: [...returned.values()].reduce((a, b) => a + b, 0),
        netSoldQty: sum(ids.map(net)),
      },
    };
  },
};
export default action;
