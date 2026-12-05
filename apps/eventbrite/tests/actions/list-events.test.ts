import { test } from "node:test";
import { assert, assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import action from "../../actions/list-events.ts";

test("list-events: applies defaults (status=live, page_size=100, expand=venue,ticket_classes)", async () => {
  const body = { events: [], pagination: {} };
  const { ctx, calls } = mockCtx([{ body }]);
  await action.execute!({ organizationId: "acct-1" }, ctx);

  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/organizations/acct-1/events/");
  assertEquals(url.searchParams.get("status"), "live");
  assertEquals(url.searchParams.get("page_size"), "100");
  assertEquals(url.searchParams.get("expand"), "venue,ticket_classes");
});

test("list-events: forwards all optional filters when provided", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!(
    {
      organizationId: "acct-1",
      status: "live,draft",
      nameFilter: "party",
      timeFilter: "past",
      showSeriesParent: true,
      pageSize: 25,
      continuation: "cont-tok",
      expand: "logo",
    },
    ctx,
  );
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("status"), "live,draft");
  assertEquals(params.get("name_filter"), "party");
  assertEquals(params.get("time_filter"), "past");
  assertEquals(params.get("show_series_parent"), "true");
  assertEquals(params.get("page_size"), "25");
  assertEquals(params.get("continuation"), "cont-tok");
  assertEquals(params.get("expand"), "logo");
});

test("list-events: omits undefined optional filters", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!({ organizationId: "acct-1" }, ctx);
  const params = new URL(calls[0].url).searchParams;
  assert(!params.has("name_filter"));
  assert(!params.has("time_filter"));
  assert(!params.has("continuation"));
});

test("list-events: scopeId works like organizationId by default", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!({ scopeId: "acct-2", orderBy: "start_desc" }, ctx);
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/organizations/acct-2/events/");
  assertEquals(url.searchParams.get("order_by"), "start_desc");
});

test("list-events: venue scope", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!(
    { scope: "venue", scopeId: "v1", status: "live,draft", onlyPublic: true, nameFilter: "x" },
    ctx,
  );
  const url = new URL(calls[0].url);
  assertEquals(calls[0].method, "GET");
  assertEquals(url.pathname, "/v3/venues/v1/events/");
  assertEquals(url.searchParams.get("status"), "live,draft");
  assertEquals(url.searchParams.get("only_public"), "true");
  assert(!url.searchParams.has("name_filter"));
});

test("list-events: series scope", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!(
    {
      scope: "series",
      scopeId: "s1",
      timeFilter: "past",
      startDateRangeStart: "2026-01-01T00:00:00Z",
      startDateRangeEnd: "2026-12-31T00:00:00Z",
      status: "live",
    },
    ctx,
  );
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/series/s1/events/");
  assertEquals(url.searchParams.get("time_filter"), "past");
  // Widened a day each side; the page is trimmed to the exact instants afterwards.
  assertEquals(url.searchParams.get("start_date.range_start"), "2025-12-31T00:00:00Z");
  assertEquals(url.searchParams.get("start_date.range_end"), "2027-01-01T00:00:00Z");
  assert(!url.searchParams.has("status"));
});

test("list-events: missing id throws", async () => {
  const { ctx } = mockCtx([]);
  let threw = false;
  try {
    await action.execute!({}, ctx);
  } catch {
    threw = true;
  }
  assert(threw);
});

const ev = (id: string, utc: string) => ({ id, start: { utc } });
type Listed = { events: { id: string }[]; pagination: Record<string, unknown> };

test("list-events: organization scope narrows by local date, then trims to the instants", async () => {
  const body = {
    events: [
      ev("before", "2026-12-04T23:00:00Z"),
      ev("in-1", "2026-12-05T02:36:23Z"),
      ev("in-2", "2026-12-05T20:00:00Z"),
      ev("after", "2026-12-06T03:00:00Z"),
    ],
    pagination: { has_more_items: true, continuation: "next" },
  };
  const { ctx, calls } = mockCtx([{ body }]);
  const res = await action.execute!(
    {
      scopeId: "org-1",
      startDateRangeStart: "2026-12-05T02:36:23.000Z",
      startDateRangeEnd: "2026-12-06T02:36:23.924Z",
    },
    ctx,
  ) as Listed;
  const params = new URL(calls[0].url).searchParams;
  // Eventbrite takes dates only here and matches the event's local day: widened a day each side.
  assertEquals(params.get("start_date.range_start"), "2026-12-04");
  assertEquals(params.get("start_date.range_end"), "2026-12-07");
  assertEquals(res.events.map((e) => e.id), ["in-1", "in-2"]);
  assertEquals(res.pagination.continuation, "next");
});

test("list-events: a bare date passes through as Eventbrite's local day, untrimmed", async () => {
  const body = { events: [ev("local-dec-4", "2026-12-05T03:00:00Z")], pagination: {} };
  const { ctx, calls } = mockCtx([{ body }]);
  const res = await action.execute!(
    { scopeId: "org-1", startDateRangeStart: "2026-12-04", startDateRangeEnd: "2026-12-04" },
    ctx,
  ) as Listed;
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("start_date.range_start"), "2026-12-04");
  assertEquals(params.get("start_date.range_end"), "2026-12-04");
  assertEquals(res.events.map((e) => e.id), ["local-dec-4"]);
});

test("list-events: one open end is filled in, since Eventbrite needs both", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!({ scopeId: "org-1", startDateRangeStart: "2026-12-13" }, ctx);
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("start_date.range_start"), "2026-12-13");
  assertEquals(params.get("start_date.range_end"), "2099-12-31");
});

test("list-events: no range sends no start_date", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!({ scopeId: "org-1" }, ctx);
  const params = new URL(calls[0].url).searchParams;
  assert(!params.has("start_date.range_start"));
  assert(!params.has("start_date.range_end"));
});

test("list-events: venue scope sends widened datetimes and trims", async () => {
  const body = {
    events: [ev("old", "2026-12-11T23:00:00Z"), ev("in", "2026-12-12T17:00:00Z")],
    pagination: {},
  };
  const { ctx, calls } = mockCtx([{ body }]);
  const res = await action.execute!(
    { scope: "venue", scopeId: "v1", startDateRangeStart: "2026-12-12T00:00:00Z" },
    ctx,
  ) as Listed;
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("start_date.range_start"), "2026-12-11T00:00:00Z");
  assertEquals(params.get("start_date.range_end"), "2099-12-31T23:59:59Z");
  assertEquals(res.events.map((e) => e.id), ["in"]);
});

test("list-events: venue scope turns a bare date into that whole local day", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!(
    {
      scope: "venue",
      scopeId: "v1",
      startDateRangeStart: "2026-12-12",
      startDateRangeEnd: "2026-12-12",
    },
    ctx,
  );
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("start_date.range_start"), "2026-12-12T00:00:00Z");
  assertEquals(params.get("start_date.range_end"), "2026-12-12T23:59:59Z");
});

test("list-events: an unparseable range bound throws", async () => {
  const { ctx, calls } = mockCtx([]);
  let message = "";
  try {
    await action.execute!({ scopeId: "org-1", startDateRangeStart: "tomorrow-ish" }, ctx);
  } catch (e) {
    message = (e as Error).message;
  }
  assert(message.includes("Start date range start"), message);
  assertEquals(calls.length, 0);
});

test("list-events: organization filters are sent as Eventbrite's comma lists", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!(
    {
      scopeId: "org-1",
      venueFilter: " 300177793 , 300257488,",
      organizerFilter: ["103412790531"],
      eventIds: "1,2",
      eventIdsToExclude: "3",
      currencyFilter: "usd",
      inventoryTypeFilter: "limited,reserved",
      seriesFilter: "nonseries",
    },
    ctx,
  );
  const params = new URL(calls[0].url).searchParams;
  assertEquals(params.get("venue_filter"), "300177793,300257488");
  assertEquals(params.get("organizer_filter"), "103412790531");
  assertEquals(params.get("event_ids"), "1,2");
  assertEquals(params.get("event_ids_to_exclude"), "3");
  assertEquals(params.get("currency_filter"), "USD");
  assertEquals(params.get("inventory_type_filter"), "limited,reserved");
  assertEquals(params.get("series_filter"), "nonseries");
});

test("list-events: organization-only filters never reach the venue endpoint", async () => {
  const { ctx, calls } = mockCtx([{ body: { events: [], pagination: {} } }]);
  await action.execute!({ scope: "venue", scopeId: "v1", venueFilter: "1", eventIds: "2" }, ctx);
  const params = new URL(calls[0].url).searchParams;
  assert(!params.has("venue_filter"));
  assert(!params.has("event_ids"));
});
