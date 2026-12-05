import { test } from "node:test";
import { assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import action from "../../actions/list-ticket-classes.ts";

test("list-ticket-classes: default path is /events/{id}/ticket_classes/", async () => {
  const body = { ticket_classes: [], pagination: {} };
  const { ctx, calls } = mockCtx([{ body }]);
  await action.execute!({ eventId: "evt-1" }, ctx);
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/events/evt-1/ticket_classes/");
  assertEquals(url.searchParams.get("page_size"), null); // Eventbrite answers 400 to page_size here
});

test("list-ticket-classes: forSale=true switches path to /ticket_classes/for_sale/", async () => {
  const { ctx, calls } = mockCtx([{ body: { ticket_classes: [], pagination: {} } }]);
  await action.execute!({ eventId: "evt-1", forSale: true, continuation: "c1" }, ctx);
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/events/evt-1/ticket_classes/for_sale/");
  assertEquals(url.searchParams.get("continuation"), "c1");
});

test("list-ticket-classes: category and holds on the full list", async () => {
  const { ctx, calls } = mockCtx([{ body: { ticket_classes: [], pagination: {} } }]);
  await action.execute!(
    { eventId: "e1", category: "admission,add_on", includeHolds: true, code: "X" },
    ctx,
  );
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/events/e1/ticket_classes/");
  assertEquals(url.searchParams.get("category"), "admission,add_on");
  assertEquals(url.searchParams.get("include_holds"), "true");
  assertEquals(url.searchParams.get("code"), null);
});

test("list-ticket-classes: promo code and hold on the for-sale list", async () => {
  const { ctx, calls } = mockCtx([{ body: { ticket_classes: [], pagination: {} } }]);
  await action.execute!(
    { eventId: "e1", forSale: true, code: " VIP ", holdId: "H123", category: "donation" },
    ctx,
  );
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v3/events/e1/ticket_classes/for_sale/");
  assertEquals(url.searchParams.get("code"), "VIP");
  assertEquals(url.searchParams.get("hold_id"), "H123");
  assertEquals(url.searchParams.get("category"), null);
});
