import { test } from "node:test";
import assert from "node:assert/strict";
import action from "../../actions/ticket-types-list.ts";
import { mockCtx } from "../_helpers.ts";
import { SOLD_COUNT_BATCH } from "../../lib/ticket-types.ts";

const type = (id: string, pool: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Type ${id}`,
  description: null,
  totalTicketAllocationQty: 0,
  archived: false,
  faceValue: 1000,
  price: 1150,
  doorSalesPrice: 0,
  priceTierType: null,
  priceTiers: [],
  externalSkus: [],
  ticketPoolId: pool,
  ...extra,
});

const eventBody = (ticketTypes: unknown[], ticketPools: unknown[] = []) => ({
  data: {
    node: {
      __typename: "Event",
      currency: "USD",
      totalTicketAllocationQty: 100,
      ticketPools,
      ticketTypes,
    },
  },
});
const returnsBody = (
  ticketIds: string[],
  hasNextPage = false,
  endCursor: string | null = null,
) => ({
  data: {
    viewer: {
      returns: {
        pageInfo: { hasNextPage, endCursor },
        edges: ticketIds.map((ticketId) => ({ node: { ticketId } })),
      },
    },
  },
});

test("ticket-types-list returns full types with sold, returned, net and pool-bound remaining", async () => {
  const { ctx, calls } = mockCtx([
    {
      body: eventBody(
        [type("a", "p1"), type("b", "p1"), type("c", null, { totalTicketAllocationQty: 10 })],
        [{ id: "p1", name: "GA", allocation: 50 }],
      ),
    },
    {
      body: {
        data: { viewer: { t0: { totalCount: 5 }, t1: { totalCount: 3 }, t2: { totalCount: 4 } } },
      },
    },
    { body: returnsBody(["tk1", "tk2", "gone"]) },
    {
      body: {
        data: {
          viewer: {
            tickets: {
              edges: [
                { node: { id: "tk1", ticketType: { id: "a" } } },
                { node: { id: "tk2", ticketType: { id: "c" } } },
              ],
            },
          },
        },
      },
    },
  ]);
  const out = await action.execute({ eventId: 'ev"1' }, ctx);
  assert.equal(out.currency, "USD");
  assert.equal(out.rowCount, 3);
  const [a, b, c] = out.rows;
  assert.equal(a.price, 1150);
  assert.deepEqual(
    [a.soldQty, a.returnedQty, a.netSoldQty, a.remainingQty],
    [5, 1, 4, 43],
  );
  assert.deepEqual(a.pool, { id: "p1", name: "GA", allocation: 50 });
  assert.deepEqual([b.soldQty, b.netSoldQty, b.remainingQty], [3, 3, 43]);
  // No pool: its own allocation governs.
  assert.deepEqual([c.soldQty, c.returnedQty, c.netSoldQty, c.remainingQty, c.pool], [
    4,
    1,
    3,
    7,
    null,
  ]);
  assert.deepEqual(out.pools, [{
    id: "p1",
    name: "GA",
    allocation: 50,
    soldQty: 8,
    returnedQty: 1,
    netSoldQty: 7,
    remainingQty: 43,
  }]);
  // A return whose ticket is no longer listed counts in totals but is not subtracted.
  assert.deepEqual(out.totals, { allocation: 100, soldQty: 12, returnedQty: 3, netSoldQty: 10 });

  const bodies = calls.map((c) => JSON.parse(c.body!));
  assert.deepEqual(bodies[0].variables, { id: 'ev"1' });
  assert.match(bodies[0].query, /faceValue price doorSalesPrice priceTierType/);
  assert.match(bodies[0].query, /priceTiers \{ id name allocation time/);
  assert.deepEqual(bodies[1].variables, { eventId: 'ev"1', t0: "a", t1: "b", t2: "c" });
  assert.match(bodies[1].query, /ticketTypeId: \{ eq: \$t2 \}/);
  assert.doesNotMatch(bodies[1].query, /ev"1/);
  assert.deepEqual(bodies[2].variables, { eventId: 'ev"1', first: 500 });
  assert.deepEqual(bodies[3].variables, { ids: ["tk1", "tk2", "gone"], first: 3 });
});

test("ticket-types-list skips counts when includeSold is false and filters archived", async () => {
  const { ctx, calls } = mockCtx([{
    body: eventBody([type("a", "p1"), type("b", null, { archived: true })], [
      { id: "p1", name: "GA", allocation: 5 },
    ]),
  }]);
  const out = await action.execute(
    { eventId: "e", includeSold: false, includeArchived: false },
    ctx,
  );
  assert.equal(calls.length, 1);
  assert.equal(out.rowCount, 1);
  assert.equal(out.rows[0].id, "a");
  assert.equal(out.rows[0].soldQty, undefined);
  assert.deepEqual(out.rows[0].pool, { id: "p1", name: "GA", allocation: 5 });
  assert.deepEqual(out.totals, {
    allocation: 100,
    soldQty: null,
    returnedQty: null,
    netSoldQty: null,
  });
});

test("ticket-types-list counts archived types into totals even when hiding them", async () => {
  const { ctx } = mockCtx([
    { body: eventBody([type("a", null), type("b", null, { archived: true })]) },
    { body: { data: { viewer: { t0: { totalCount: 1 }, t1: { totalCount: 2 } } } } },
    { body: returnsBody([]) },
  ]);
  const out = await action.execute({ eventId: "e", includeArchived: false }, ctx);
  assert.deepEqual(out.rows.map((r) => r.id), ["a"]);
  assert.equal(out.totals.soldQty, 3);
  assert.equal(out.rows[0].remainingQty, null);
});

test("ticket-types-list batches sold counts and pages returns", async () => {
  const types = Array.from({ length: SOLD_COUNT_BATCH + 1 }, (_, i) => type(`t${i}`, null));
  const counts = (n: number) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, { totalCount: 1 }]));
  const { ctx, calls } = mockCtx([
    { body: eventBody(types) },
    { body: { data: { viewer: counts(SOLD_COUNT_BATCH) } } },
    { body: { data: { viewer: counts(1) } } },
    { body: returnsBody(["x"], true, "c1") },
    { body: returnsBody([]) },
    { body: { data: { viewer: { tickets: { edges: [] } } } } },
  ]);
  const out = await action.execute({ eventId: "e" }, ctx);
  assert.equal(out.totals.soldQty, SOLD_COUNT_BATCH + 1);
  assert.deepEqual(JSON.parse(calls[2].body!).variables, {
    eventId: "e",
    t0: `t${SOLD_COUNT_BATCH}`,
  });
  assert.deepEqual(JSON.parse(calls[4].body!).variables, { eventId: "e", first: 500, after: "c1" });
});

test("ticket-types-list keeps a null count null and rejects bad input", async () => {
  const { ctx } = mockCtx([
    { body: eventBody([type("a", "p1")], [{ id: "p1", name: null, allocation: 5 }]) },
    { body: { data: { viewer: { t0: { totalCount: null } } } } },
    { body: returnsBody([]) },
  ]);
  const out = await action.execute({ eventId: "e" }, ctx);
  assert.deepEqual([out.rows[0].soldQty, out.rows[0].netSoldQty, out.rows[0].remainingQty], [
    null,
    null,
    null,
  ]);
  assert.equal(out.totals.soldQty, null);

  const bad = mockCtx([
    { body: eventBody([type("a", null)]) },
    { body: { data: { viewer: { t0: { totalCount: -1 } } } } },
  ]);
  await assert.rejects(
    () => Promise.resolve(action.execute({ eventId: "e" }, bad.ctx)),
    /invalid ticket count/,
  );
  const wrong = mockCtx([{ body: { data: { node: { __typename: "Order", id: "o" } } } }]);
  await assert.rejects(
    () => Promise.resolve(action.execute({ eventId: "o" }, wrong.ctx)),
    /not found/,
  );
  await assert.rejects(() => Promise.resolve(action.execute({}, wrong.ctx)), /eventId is required/);
});
