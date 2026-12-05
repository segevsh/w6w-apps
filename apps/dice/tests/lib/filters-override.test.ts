import { test } from "node:test";
import assert from "node:assert/strict";
import type { ActionDefinition } from "@w6w/types";
import eventGet from "../../actions/event-get.ts";
import eventsList from "../../actions/events-list.ts";
import extrasList from "../../actions/extras-list.ts";
import genreTypesList from "../../actions/genre-types-list.ts";
import ordersList from "../../actions/orders-list.ts";
import ticketsList from "../../actions/tickets-list.ts";
import { mockCtx } from "../_helpers.ts";
import { connection, record } from "../fixtures.ts";

async function sent(action: ActionDefinition, resource: string, input: Record<string, unknown>) {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { [resource]: connection } } } }]);
  await action.execute(input, ctx);
  return JSON.parse(calls[0].body!) as { query: string; variables: Record<string, unknown> };
}

test("filters: events-list binds every event filter into $where", async () => {
  const body = await sent(eventsList as ActionDefinition, "events", {
    startsAfter: "2027-01-01T00:00:00Z",
    startsBefore: "2027-02-01T00:00:00Z",
    states: ["APPROVED", "CANCELLED"],
    updatedAfter: "2026-12-01T00:00:00Z",
    endsBefore: "2027-03-01T00:00:00Z",
    onSaleAfter: "2026-11-01T00:00:00Z",
    offSaleBefore: "2027-01-31T00:00:00Z",
    ids: "e1, e2\ne3",
  });
  assert.deepEqual(body.variables.where, {
    startDatetime: { gte: "2027-01-01T00:00:00Z", lt: "2027-02-01T00:00:00Z" },
    state: { in: ["APPROVED", "CANCELLED"] },
    updatedAt: { gte: "2026-12-01T00:00:00Z" },
    endDatetime: { lt: "2027-03-01T00:00:00Z" },
    onSaleDatetime: { gte: "2026-11-01T00:00:00Z" },
    offSaleDatetime: { lt: "2027-01-31T00:00:00Z" },
    id: { in: ["e1", "e2", "e3"] },
  });
  assert.doesNotMatch(body.query, /2027|APPROVED|e1/, "values travel only as variables");
});

test("filters: one value is eq, empty values are skipped", async () => {
  const body = await sent(eventsList as ActionDefinition, "events", {
    states: ["APPROVED"],
    ids: "e1",
    startsBefore: "",
    updatedAfter: null,
    endsAfter: [],
  });
  assert.deepEqual(body.variables.where, { state: { eq: "APPROVED" }, id: { eq: "e1" } });
});

test("filters: tickets, extras, orders and genre types expose their where inputs", async () => {
  assert.deepEqual(
    (await sent(ticketsList as ActionDefinition, "tickets", {
      eventId: "ev",
      ticketTypeId: "tt1,tt2",
      claimAllowed: "no",
      fanPhoneNumber: "+15550100",
    })).variables.where,
    {
      eventId: { eq: "ev" },
      ticketTypeId: { in: ["tt1", "tt2"] },
      claimAllowed: { eq: false },
      fanPhoneNumber: { eq: "+15550100" },
    },
  );
  assert.deepEqual(
    (await sent(extrasList as ActionDefinition, "extras", {
      productId: "p1",
      hasSeparateAccessBarcode: "yes",
    })).variables.where,
    { productId: { eq: "p1" }, hasSeparateAccessBarcode: { eq: true } },
  );
  assert.deepEqual(
    (await sent(ordersList as ActionDefinition, "orders", {
      purchasedAfter: "2026-11-01T00:00:00Z",
      purchasedBefore: "2026-12-01T00:00:00Z",
    })).variables.where,
    { purchasedAt: { gte: "2026-11-01T00:00:00Z", lt: "2026-12-01T00:00:00Z" } },
  );
  assert.deepEqual(
    (await sent(genreTypesList as ActionDefinition, "genreTypes", { name: "Music" })).variables
      .where,
    { name: { eq: "Music" } },
  );
});

test("filters: merge with Additional filters per operator, refuse a clash", async () => {
  const body = await sent(eventsList as ActionDefinition, "events", {
    startsAfter: "2027-01-01T00:00:00Z",
    where: { startDatetime: { lt: "2027-02-01T00:00:00Z" } },
  });
  assert.deepEqual(body.variables.where, {
    startDatetime: { lt: "2027-02-01T00:00:00Z", gte: "2027-01-01T00:00:00Z" },
  });
  const { ctx, calls } = mockCtx();
  await assert.rejects(
    async () => await eventsList.execute({ ids: "a", where: { id: { in: ["b"] } } }, ctx),
    /where\.id\.eq duplicates ids/,
  );
  await assert.rejects(
    async () => await eventsList.execute({ states: ["LIVE"] }, ctx),
    /states must be among DRAFT/,
  );
  await assert.rejects(
    async () => await ticketsList.execute({ claimAllowed: "maybe" }, ctx),
    /yes or no/,
  );
  assert.equal(calls.length, 0);
});

test("override: the placeholder is exactly the query the action builds", async () => {
  const placeholder = eventsList.params!.find((p) => p.key === "query")!.placeholder;
  const body = await sent(eventsList as ActionDefinition, "events", {});
  assert.equal(body.query, placeholder);
  const eventPlaceholder = eventGet.params!.find((p) => p.key === "query")!.placeholder;
  const { ctx, calls } = mockCtx([{ body: { data: { node: { __typename: "Event", id: "e" } } } }]);
  await eventGet.execute({ id: "e" }, ctx);
  assert.equal(JSON.parse(calls[0].body!).query, eventPlaceholder);
});

test("override: sends the caller's document with only the variables it declares", async () => {
  const document = `# my own selection
query Mine($first: Int, $where: EventWhereInput) {
  viewer { events(first: $first, where: $where) {
    totalCount pageInfo { endCursor hasNextPage }
    edges { node { id images { url } } }
  } }
}`;
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { events: connection } } } }]);
  const out = await eventsList.execute({
    query: document,
    first: 5,
    after: "cursor",
    startsAfter: "2027-01-01T00:00:00Z",
  }, ctx);
  const body = JSON.parse(calls[0].body!);
  assert.equal(body.query, document);
  assert.deepEqual(body.variables, {
    first: 5,
    where: { startDatetime: { gte: "2027-01-01T00:00:00Z" } },
  });
  assert.deepEqual(out.rows, [record]);
  assert.deepEqual(out.data, { viewer: { events: connection } });
});

test("override: any other shape comes back as data, without inventing rows", async () => {
  const data = { viewer: { id: "p", genreTypes: { totalCount: 3 } } };
  const { ctx, calls } = mockCtx([{ body: { data } }]);
  const out = await eventsList.execute({
    query: "query { viewer { id genreTypes { totalCount } } }",
  }, ctx);
  assert.deepEqual(out, { data });
  assert.deepEqual(JSON.parse(calls[0].body!).variables, {});
});

test("override: event-get passes $id when declared and returns event plus data", async () => {
  const node = { __typename: "Event", id: "e", images: [] };
  const { ctx, calls } = mockCtx([
    { body: { data: { node } } },
    { body: { data: { viewer: { name: "x" } } } },
  ]);
  const document =
    "query E($id: ID!) { node(id: $id) { __typename ... on Event { id images { url } } } }";
  assert.deepEqual(await eventGet.execute({ id: "e", query: document }, ctx), {
    event: { id: "e", images: [] },
    data: { node },
  });
  assert.deepEqual(JSON.parse(calls[0].body!).variables, { id: "e" });
  assert.deepEqual(
    await eventGet.execute({ id: "e", query: "{ viewer { name } }" }, ctx),
    { data: { viewer: { name: "x" } } },
  );
  assert.deepEqual(JSON.parse(calls[1].body!).variables, {});
});

test("override: refuses mutations, Fields alongside, and non-strings before any request", async () => {
  const { ctx, calls } = mockCtx();
  await assert.rejects(
    async () => await eventsList.execute({ query: "mutation { doIt { id } }" }, ctx),
    /only runs queries/,
  );
  await assert.rejects(
    async () => await eventsList.execute({ query: "# c\nsubscription S { x }" }, ctx),
    /only runs queries/,
  );
  await assert.rejects(
    async () =>
      await eventsList.execute({ query: "{ viewer { id } }", fields: "images { url }" }, ctx),
    /either the field options or Query override/,
  );
  await assert.rejects(
    async () => await eventGet.execute({ id: "e", query: "{ x }", onlyFields: true }, ctx),
    /either the field options or Query override/,
  );
  await assert.rejects(async () => await eventsList.execute({ query: 7 }, ctx), /query must be/);
  assert.equal(calls.length, 0);
  // A string or comment that merely mentions "mutation" is not a mutation.
  const ok = mockCtx([{ body: { data: { viewer: { events: connection } } } }]);
  await eventsList.execute({
    query:
      '# no mutation here\n{ viewer { events(where: { x: "mutation {" }) { totalCount edges { node { id } } pageInfo { hasNextPage endCursor } } } }',
  }, ok.ctx);
  assert.equal(ok.calls.length, 1);
});
