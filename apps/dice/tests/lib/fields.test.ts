import { test } from "node:test";
import assert from "node:assert/strict";
import type { ActionDefinition } from "@w6w/types";
import { selectFields } from "../../lib/fields.ts";
import { SCHEMA } from "../../lib/schema.ts";
import eventGet from "../../actions/event-get.ts";
import eventsList from "../../actions/events-list.ts";
import extrasList from "../../actions/extras-list.ts";
import genreTypesList from "../../actions/genre-types-list.ts";
import ordersList from "../../actions/orders-list.ts";
import returnsList from "../../actions/returns-list.ts";
import ticketTransfersList from "../../actions/ticket-transfers-list.ts";
import ticketsList from "../../actions/tickets-list.ts";
import newOrder from "../../triggers/new-order.ts";
import { mockCtx, normalizeGql } from "../_helpers.ts";
import { connection } from "../fixtures.ts";

const LISTS: Array<[ActionDefinition, string]> = [
  [eventsList as ActionDefinition, "events"],
  [extrasList as ActionDefinition, "extras"],
  [genreTypesList as ActionDefinition, "genreTypes"],
  [ordersList as ActionDefinition, "orders"],
  [returnsList as ActionDefinition, "returns"],
  [ticketTransfersList as ActionDefinition, "ticketTransfers"],
  [ticketsList as ActionDefinition, "tickets"],
];

async function listQuery(action: ActionDefinition, resource: string, input = {}) {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { [resource]: connection } } } }]);
  await action.execute(input, ctx);
  return normalizeGql(JSON.parse(calls[0].body!).query);
}

test("fields: every schema reference resolves to a declared type", () => {
  for (const [name, type] of SCHEMA) {
    for (const [field, def] of type) {
      if (def.type) assert.ok(SCHEMA.has(def.type), `${name}.${field} → ${def.type}`);
    }
  }
});

test("fields: every list action's defaults are valid schema selections", async () => {
  for (const [action, resource] of LISTS) {
    const query = await listQuery(action, resource);
    assert.match(query, /edges \{ node \{ id /, action.key);
    assert.ok(action.params!.some((p) => p.key === "customFields"), action.key);
    assert.ok(action.params!.some((p) => p.key === "onlyFields"), action.key);
  }
});

test("fields: events-list adds flyer images, venues and lineup to the defaults", async () => {
  const query = await listQuery(eventsList as ActionDefinition, "events", {
    fields: "images { type url }\nvenues { city displayedAddress latitude }, artists { name }",
  });
  assert.match(
    query,
    /node \{ id name state startDatetime endDatetime updatedAt currency url images \{ type url \} venues \{ city displayedAddress latitude \} artists \{ name \} \}/,
  );
});

test("fields: a field already in the defaults merges its subfields", async () => {
  const query = await listQuery(ordersList as ActionDefinition, "orders", {
    fields: "event { venues { city } images { url } } fan { email }",
  });
  assert.match(
    query,
    /event \{ id name currency venues \{ city \} images \{ url \} \} fan \{ email \}/,
  );
});

test("fields: drills several levels through tickets, orders and nested connections", async () => {
  const query = await listQuery(ticketsList as ActionDefinition, "tickets", {
    fields: "ticketType { priceTiers { name price } } fees { category dice } seat { name }",
  });
  assert.match(query, /ticketType \{ id name priceTiers \{ name price \} \}/);
  assert.match(query, /fees \{ category dice \} seat \{ name \}/);

  const { ctx, calls } = mockCtx([{ body: { data: { node: { __typename: "Event", id: "e" } } } }]);
  await eventGet.execute({
    id: "e",
    onlyFields: true,
    fields: `id tickets(first: 5, after: "c\\"1") { totalCount edges { node { id holder { email }
      priceTier { name } } } }`,
  }, ctx);
  assert.match(
    normalizeGql(JSON.parse(calls[0].body!).query),
    /\.\.\. on Event \{ id tickets\(first: 5, after: "c\\"1"\) \{ totalCount edges \{ node \{ id holder \{ email \} priceTier \{ name \} \} \} \} \}/,
  );
});

test("fields: literal object arguments pass through on fields that take where", () => {
  assert.equal(
    selectFields("Event", "id", {
      fields: 'extras(first: 10, where: { productId: { in: ["p1", "p2"] } }) { totalCount }',
    }),
    'id extras(first: 10, where: {productId: {in: ["p1", "p2"]}}) { totalCount }',
  );
});

test("fields: onlyFields replaces the defaults; empty fields keeps them", () => {
  assert.equal(
    selectFields("Order", "id total", { fields: "id fan { email }", onlyFields: true }),
    "id fan { email }",
  );
  assert.equal(selectFields("Order", "id total", { fields: "" }), "id total");
  assert.equal(selectFields("Order", "id total", {}), "id total");
  assert.throws(() => selectFields("Order", "id", { onlyFields: true }), /Pick at least one field/);
  assert.throws(() => selectFields("Order", "id", { onlyFields: "yes" }), /boolean/);
  assert.throws(() => selectFields("Order", "id", { fields: 3 }), /list of field paths/);
});

test("fields: schema errors name the problem and the available fields", () => {
  const cases: Array<[string, string, RegExp]> = [
    ["Event", "flyer", /Event has no field "flyer"\. Fields on Event: id, .*images \{ … \}/],
    ["Event", "venues", /venues is an object; choose its fields.*Fields on Venue: id, name/],
    ["Event", "name { x }", /name is a value and has no subfields/],
    ["Order", "fan { nickname }", /Fan has no field "nickname"/],
    ["Order", "fan(first: 1) { id }", /fan takes no arguments/],
    ["Event", "tickets(limit: 5) { totalCount }", /no argument "limit" \(allowed: after, first/],
    ["Event", "tickets(first: 1, first: 2) { totalCount }", /repeated/],
    ["Event", "venues { }", /needs at least one field/],
    ["Event", "venues { city", /expected "}" to close venues/],
    ["Event", "id }", /unexpected "}"/],
    ["Event", "tickets(first: $n) { totalCount }", /variables/],
    ["Event", "...on Event { id }", /fragments/],
    ["Event", "id @include(if: true)", /directives/],
    ["Event", "title: name", /aliases/],
    ["Event", "id; name", /unexpected character ";"/],
    ["Event", 'tickets(after: "x) { id }', /unterminated/],
    [
      "Event",
      "tickets(first: 1) { totalCount } tickets(first: 2) { totalCount }",
      /different arguments/,
    ],
    ["Event", "a".repeat(10_001), /longer than/],
    ["Ticket", "extras { ticket { ".repeat(5) + "id" + " } }".repeat(5), /deeper than 8/],
  ];
  for (const [type, fields, error] of cases) {
    assert.throws(() => selectFields(type, "id", { fields }), error, fields.slice(0, 60));
  }
});

test("fields: GraphQL comments and __typename are accepted", () => {
  assert.equal(
    selectFields("Ticket", "id", { fields: "# who holds it\nholder { __typename email }" }),
    "id holder { __typename email }",
  );
});

test("fields: invalid fields fail before any request", async () => {
  const { ctx, calls } = mockCtx();
  await assert.rejects(
    async () => await eventsList.execute({ fields: "flyer" }, ctx),
    /no field "flyer"/,
  );
  await assert.rejects(async () => await eventGet.execute({ id: "e", fields: "$x" }, ctx), /\$/);
  assert.equal(calls.length, 0);
});

test("picker: events offer plain-language paths, grouped, without the defaults", () => {
  const options = eventsList.params!.find((p) => p.key === "fields")!;
  assert.equal(options.type, "multiselect");
  const list = options.options as { value: string; label: string }[];
  const byValue = new Map(list.map((o) => [o.value, o.label]));
  assert.equal(byValue.get("images.url"), "Images (flyer) › URL");
  assert.equal(byValue.get("images.*"), "Images (flyer) › all fields");
  assert.equal(byValue.get("venues.displayedAddress"), "Venues (location) › Displayed address");
  assert.equal(byValue.get("venues.*"), "Venues (location) › all fields");
  assert.equal(byValue.get("artists.name"), "Artists (lineup) › Name");
  assert.equal(byValue.get("description"), "Description");
  assert.ok(!byValue.has("name") && !byValue.has("id"), "defaults are always returned");
  assert.ok(!byValue.has("artists.*"), "a one-field record needs no all-fields entry");
  assert.ok(![...byValue.keys()].some((v) => v.startsWith("tickets")), "no paginated lists");
  assert.match(
    options.hint!,
    /Add more details to each event\. Always included: ID, name, state, start time, end time, updated at, currency, URL\./,
  );
  assert.ok(list.length < 120, `${list.length} options`);
});

test("picker: orders reach small records two levels down, not big ones", () => {
  const list = ordersList.params!.find((p) => p.key === "fields")!.options as { value: string }[];
  const values = new Set(list.map((o) => o.value));
  for (
    const v of ["fan.email", "tickets.seat.name", "tickets.priceTier.price", "event.venues.city"]
  ) {
    assert.equal(values.has(v), v !== "event.venues.city", v);
  }
  assert.ok(!values.has("event.name"), "a default subfield is not offered again");
  assert.ok(values.has("event.description"));
  for (const action of LISTS.map(([a]) => a)) {
    const picker = action.params!.find((p) => p.key === "fields");
    if (action.key === "genre-types-list") {
      assert.equal(picker, undefined, "nothing to pick beyond id and name");
      continue;
    }
    const n = (picker!.options as unknown[]).length;
    assert.ok(n > 0 && n < 120, `${action.key}: ${n} options`);
  }
});

test("picker: picked paths become one merged selection", async () => {
  const query = await listQuery(eventsList as ActionDefinition, "events", {
    fields: ["images.*", "venues.city", "venues.displayedAddress", "description"],
  });
  assert.match(
    query,
    /url images \{ type url \} venues \{ city displayedAddress \} description \}/,
  );
  const merged = await listQuery(ordersList as ActionDefinition, "orders", {
    fields: ["fan.email", "event.description", "tickets.seat.name"],
    customFields: "tickets { ticketType { name } }",
  });
  assert.match(
    merged,
    /event \{ id name currency description \} fan \{ email \} tickets \{ seat \{ name \} ticketType \{ name \} \}/,
  );
});

test("picker: unknown or incomplete paths fail with the fields that exist", () => {
  assert.throws(
    () => selectFields("Event", "id", { fields: ["venues.town"] }),
    /Venue has no field "town" \(in venues\.town\)\. Fields on Venue: id, name/,
  );
  assert.throws(() => selectFields("Event", "id", { fields: ["venues"] }), /venues\.\* or one/);
  assert.throws(() => selectFields("Event", "id", { fields: ["venues city"] }), /not a field path/);
  assert.throws(() => selectFields("Event", "id", { fields: [3] }), /not a field path/);
  assert.throws(() => selectFields("Event", "id", { customFields: 3 }), /customFields/);
  assert.equal(
    selectFields("Event", "id", { fields: ["images.url"], onlyFields: true }),
    "images { url }",
  );
});

test("fields: the new-order trigger forwards its fields to the order list", async () => {
  const input = { params: { fields: ["fan.email"] }, subscriptionId: "sub-1" };
  const empty = {
    totalCount: 0,
    pageInfo: { hasNextPage: false, endCursor: null },
    edges: [],
  };
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: empty } } } }]);
  // The seed check reads nothing; the second check reads one page.
  const seeded = await newOrder.poll!({ ...input, state: {} }, ctx);
  await newOrder.poll!({ ...input, state: seeded.nextState }, ctx);
  assert.match(JSON.parse(calls[0].body!).query, /event \{ id name currency \} fan \{ email \}/);
});

test("fields: a DICE 500 after a custom selection says the fields are the likely cause", async () => {
  const { ctx } = mockCtx([{ status: 500, body: "Internal Server Error" }]);
  await assert.rejects(
    async () => await returnsList.execute({ fields: "ticket { priceTier { name } }" }, ctx),
    /HTTP 500\).*could not serve the chosen fields/,
  );
  const plain = mockCtx([{ status: 500, body: "Internal Server Error" }]);
  await assert.rejects(
    async () => await returnsList.execute({}, plain.ctx),
    (error: Error) => /HTTP 500/.test(error.message) && !/Fields/.test(error.message),
  );
});
