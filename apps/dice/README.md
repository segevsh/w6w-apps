# DICE
Read the [DICE Ticket Holders API](https://partners-endpoint.dice.fm/graphql/docs/index.html)
from w6w. The integration uses the partner GraphQL endpoint at
`https://partners-endpoint.dice.fm/graphql` and a bearer API token generated in **MIO**.
It has eleven actions and requires no database driver or new runtime capability.

## Connect

Create a DICE connection using **MIO API token**, then paste the token without the `Bearer`
prefix. The token's partner permissions determine which events, records, and fields are visible.
The credential check queries only `viewer { id name }`; it does not fetch ticket-holder data or
echo the token. Credentials are interpreted and stamped only by the auth module's sign function.
The current runtime gives ordinary bearer auth tests an unsigned fetch, so the auth test reuses
that same sign function before sending its probe. Actions use the runtime's signed `ctx.fetch`.

## Actions

| Action | Result and purpose |
| --- | --- |
| `viewer-get` | Authenticated partner ID and name. |
| `events-list` | One page of event metadata, filtered by start, end, update, on-sale and off-sale dates, state and IDs. Add flyer images, venues, lineup and more with **Extra fields**. |
| `event-get` | One event by GraphQL ID, including artists, venues, ticket pools, and every ticket type with prices and price tiers; **Extra fields** adds more. |
| `ticket-types-list` | Every ticket type of one event in full (price, face value, door price, allocation, price tiers, pool) with sold, returned, net sold and remaining counts. |
| `tickets-list` | Ticket-holder records, barcode, amounts, claim time, and ticket type; filter by event, ticket type, claim allowed, fan phone number or secure token, and IDs. |
| `orders-list` | Order amounts, purchase time, quantity, channel, and event; filter by event, purchase date range, and IDs. |
| `returns-list` | Returns and related ticket/order IDs; filter by event, return date range, and IDs. |
| `extras-list` | Purchased extras and product/ticket metadata; filter by event, product, separate access barcode, and IDs. |
| `ticket-transfers-list` | Transfer timestamps and related ticket/order IDs; filter by event, transfer date range, and IDs. |
| `genre-types-list` | Event genre-type IDs and names; filter by exact name. |
| `graphql-query` | Native GraphQL document, variables, and optional operation name; returns `{ data }`. |

**Restricted access:** DICE marks many fields as restricted, including event names/dates,
ticket barcodes, holders, ticket types, and some financial details. The ticket-holder action
intentionally selects holder names, email, and partner opt-in status for attendance and reporting.
It requires permission to those fields. The order and extra list defaults avoid buyer/holder
personal data. Use the native query action to request a narrower selection for a restricted token.
A permission error fails the action; it is never reported as an empty list or a complete partial
financial/attendance result. DICE's `optInPartners` is preserved as data, not interpreted as consent
for any particular downstream use.

## Ticket types and sales

`ticket-types-list` takes an **Event ID** and returns `{ rows, rowCount, currency, pools, totals }`
with no other event data. Each row is the full DICE `TicketType` (`price` is what a fan pays,
`faceValue` is before fees, both in integer cents of `currency`), plus:

| Field | Meaning |
| --- | --- |
| `soldQty` | Ticket records DICE lists for the type (`viewer.tickets` `totalCount`). |
| `returnedQty` | Returns of tickets that are still in that list. |
| `netSoldQty` | `soldQty − returnedQty`. |
| `remainingQty` | Allocation minus net sold, from the type's own allocation and/or its pool. |
| `pool` | The ticket pool the type draws from (`id`, `name`, `allocation`), or null. |

On pooled events DICE reports `totalTicketAllocationQty: 0` on every type and holds the
allocation on the **ticket pool** (verified live on 2026-12-02: five pools summed to the event's
645). `remainingQty` therefore uses the pool, and `pools` repeats each pool's sold and remaining
totals. DICE keeps some returned tickets in the ticket list and drops others; a return is
subtracted only when its ticket is still listed, so `netSoldQty` never double-counts. A return's
own `ticket.ticketType` comes back null, so types are resolved by reading those ticket IDs back
through `viewer.tickets`. `totals.returnedQty` counts every return of the event.

Counting costs one request per 25 types plus the event's returns (500 per page, at most 40 pages).
It needs ticket and return access. Set **Include sold counts** off to read types and pools only.
Archived types are included by default because they can still hold sold tickets; when hidden,
they still count towards `pools` and `totals`.

## Rows and pagination

Every list action fetches **one page**, with page size 50 by default and an app-enforced range
of 1–500. This ceiling is an app choice, not a claimed DICE service maximum. The result is:

```json
{
  "rows": [{ "id": "opaque-record-id" }],
  "rowCount": 1,
  "totalCount": 25,
  "page": { "hasMore": true, "nextCursor": "opaque-cursor" },
  "pageInfo": { "hasNextPage": true, "endCursor": "opaque-cursor" }
}
```

Use `rows` as the input to a For each node. To fetch another page, pass `page.nextCursor` into
**After**, retaining the same filters, while `page.hasMore` is true. No action silently loops
through every page. `rowCount` counts returned rows; `totalCount` is the server's nullable total.
The native `pageInfo` is preserved. A final page has a null normalized next cursor even when the
server provides an end cursor. Missing rows or unusable continuation information fail explicitly.

Use **Additional filters** for the documented resource's `*WhereInput` object, for example:

```json
{ "purchasedAt": { "gte": "2026-11-01T00:00:00Z" }, "eventId": { "eq": "event-id" } }
```

Visual filters merge into Additional filters per field; setting the same operator in both is
rejected instead of one silently overriding the other (see Filters below). All values travel as GraphQL variables,
including IDs, dates, and cursors. Identifiers returned by GraphQL are opaque; do not substitute
an event URL or assume it is the same as another DICE event identifier.

Money remains in **integer cents**, as the API returns it. Nullable fields remain null. The app
does not convert amounts to floating point or flatten nested ticket/holder objects; fields added
through **Extra fields** come back nested the same way, inside each row.

## Filters

Every list action has a visual filter for each field of its DICE `*WhereInput` (partner schema,
verified 2026-12-04). Less common ones sit under **Additional parameters**.

| Action | Filters |
| --- | --- |
| `events-list` | Starts on or after / before, State (any of), Updated on or after; advanced: ends, on sale and off sale on or after / before, Record IDs |
| `orders-list` | Event ID, Purchased on or after / before; advanced: Record IDs |
| `tickets-list` | Event ID, Ticket type ID; advanced: Claim allowed, Fan phone number, Fan secure token, Record IDs |
| `extras-list` | Event ID, Product ID; advanced: Separate access barcode, Record IDs |
| `returns-list` | Event ID, Returned on or after / before; advanced: Record IDs |
| `ticket-transfers-list` | Event ID, Transferred on or after / before; advanced: Record IDs |
| `genre-types-list` | Name (exact) |

"On or after" is inclusive (`gte`) and "before" is exclusive (`lt`), so consecutive windows never
overlap. ID filters take one ID or several separated by commas; several become an `in` filter.
Yes/no filters are a select, so they can also be left empty for either. Each set filter merges
into Additional filters per operator: a date range there plus a visual "on or after" combine, but
setting the same operator twice is refused rather than one silently winning.

All filters were run live on 2026-12-04. Two DICE quirks: an ID filter given an ID DICE does not
know (a typo, or an ID from another resource) fails with HTTP 500 instead of returning nothing, and
`EventWhereInput.genre` fails for every value tried (a genre's ID gives HTTP 500; numeric IDs, genre
type IDs and names are refused), so it has no visual filter. It can still be tried in Additional
filters.

## Query override

**Query override** (advanced, on every list action and `event-get`) replaces the GraphQL query the
action sends. Its placeholder is the query the action builds, so you can start from that. The
action still computes its variables (`$first`, `$after`, `$where` from Page size, After and the
filters; `$id` for `event-get`) and sends the ones your document declares, so filters keep working
in a custom query:

```graphql
query Mine($first: Int, $where: EventWhereInput) {
  viewer {
    events(first: $first, where: $where) {
      totalCount
      pageInfo { endCursor hasNextPage }
      edges { node { id name images { url } ticketTypes { name price } } }
    }
  }
}
```

The raw response is returned as `data`. When the document still returns the action's own
connection (`viewer.events` above, with `edges` and `pageInfo`), the usual `rows`, `page` and
counts come back too; otherwise only `data` does, and no empty `rows` is invented. For
`event-get`, `event` is returned when `node` is an Event. Override cannot be combined with
**Extra fields** or **Custom fields**. It runs queries only: a mutation or subscription is refused, use the native GraphQL
action for those. Unlike Custom fields, an override is not checked against the app's schema, so DICE
judges it, and its GraphQL errors are reported only as a count, like every DICE error here.

## Choosing fields

Every list action, `event-get` and the three triggers can return more fields. Each record always comes back with the action's default fields (listed under the picker). To get
more, add them in **Extra fields**: a list of plain-language choices such as *Images (flyer) ›
URL*, *Venues (location) › City* or *Buyer › Email*. Each related record also has an *all fields*
choice, e.g. *Venues (location) › all fields*. The choices cover the record's own fields, every
field of its related records, and small records one level further (an order's *Tickets › Seat ›
Name*). They come back nested inside each row, like the defaults. `genre-types-list` has no picker:
its only other field is a paginated list.

For anything the list does not offer, open **Additional parameters** and write
**Custom fields (GraphQL)**, the GraphQL way: nest with `{ }` to go deeper. Both can be used
together; they are merged with the defaults.

| Action | Example **Custom fields** |
| --- | --- |
| `events-list`, `event-get` | `tickets(first: 5) { totalCount }` |
| `orders-list` | `tickets { ticketType { name priceTiers { name } } }` |
| `tickets-list` | `extras(where: { hasSeparateAccessBarcode: { eq: true } }) { id code }` |
| `extras-list` | `ticket { ticketType { name } }` |
| `returns-list` | `order { event { name venues { city } } }` |
| `ticket-transfers-list` | `tickets { holder { email } ticketType { name } }` |
| `genre-types-list` | `genres(first: 50) { edges { node { id name } } }` |

The flyer is in `images`: one entry per format (`SQUARE`, `LANDSCAPE`, `PORTRAIT`, `BRAND`), each
with a CDN `url`. The location is in `venues`, which is a list; DICE has no separate location type.
In workflow JSON, Extra fields is a list of paths: `"fields": ["images.*", "venues.city"]`
(`fields` written as GraphQL text, the 0.4.0 form, is still accepted).

In Custom fields, nested paginated lists take literal arguments, e.g. on an event
`tickets(first: 10) { totalCount edges { node { id holder { email } } } }` or
`extras(first: 10, where: { productId: { eq: "…" } }) { totalCount }`.

Both are checked field by field against the DICE schema (in `lib/schema.ts`, transcribed
from the partner docs on 2026-12-04) before anything is sent. An unknown field fails with the list
of fields that type does have. Variables (`$`), aliases, fragments and directives are refused, and
the document is printed from the checked selection, never copied from the input. Selections are
limited to 8 levels and 400 fields.

Turn on **Only these fields** (advanced, not on triggers) to return only what you chose, for
example when the token cannot read a restricted default field such as an event's `name` or
`startDatetime`: selecting a field the token cannot read fails the whole request. Triggers always
keep their defaults, because de-duplication needs the record's id and timestamp.

If DICE adds a field the app's schema does not list yet, use the native GraphQL action for it.

Verified live on 2026-12-04 against a real partner token: every field in the schema, two levels
deep, on events, orders, tickets and extras, plus genres through `genre-types-list`. DICE itself
fails with HTTP 500 on `priceTier` and `address` of a **returned** ticket (`returns-list` with
`ticket { priceTier { … } }`), though the same fields work through tickets, orders and transfers;
the error then says the chosen fields are the likely cause.

## Native GraphQL

The query action accepts a GraphQL document and a separate JSON variables object. For example:

```graphql
query MyEvents($first: Int) {
  viewer {
    events(first: $first) {
      pageInfo { endCursor hasNextPage }
      edges { node { id name } }
    }
  }
}
```

Variables: `{ "first": 10 }`. Set Operation name to `MyEvents` when selecting among several
operations in one document. The action is conservatively marked `perform`, `idempotent: false`
because it forwards caller-authored documents without trying to infer their safety. The published
API documents queries; this integration supplies no invented mutations.

DICE sits behind Cloudflare, which answers HTTP 502/503/504 with a body marked `retryable` when
DICE's origin hiccups (seen live on 2026-12-02: one 502 between successes). Named actions and the
poll triggers retry those three statuses twice, after one and three seconds, then fail with
"DICE is temporarily unavailable". Health and credential checks report the first answer as is.
Other errors, including 429 and 500, are never retried. The native query action sends once,
because it forwards caller-authored documents.

Every response is checked for both HTTP errors and GraphQL errors, including HTTP 200 with
`errors` and responses containing both `data` and `errors`. Upstream error messages are not
copied into logs or exceptions because they can echo query values. Queries, variables, and row
contents are not logged by the app.

## Health and verification

- `api`: unsigned partner-API probe every five minutes at most. On 2026-11-05 both missing and
  deliberately invalid tokens returned HTTP 401 with
  `{ "error": "unauthorized", "description": "unauthorized", "key": "error_unauthorized" }`.
  That exact refusal proves reachability; it does not prove a credential works. HTML and arbitrary
  JSON 200s do not pass.
- `auth:api-token`: derived credential check using `viewer { id name }`.
- `service`: unavailable, informational. No official partner-API status feed was found;
  `status.dice.fm` did not resolve, and `dice.statuspage.io` returned an unrelated HTML shell for
  `/api/v2/summary.json`, `/index.json`, and `/history.atom`.
- `quota`: unavailable, informational. No quota endpoint is documented and no headroom header
  appeared on the unsigned probes. Authenticated quota headers have not been verified.

Tests cover every action, variable binding, continuation, nulls, failed/partial responses, auth,
and health classification. The implementation was checked against the published schema reference
and live unauthenticated/invalid-token responses. On **2026-11-05**, all ten actions also passed
authenticated, read-only checks through the real `@w6w/runtime` `loadApp` and `invoke` path using
an in-memory connection. On **2026-12-02** `ticket-types-list` ran against two real events through
a live connection: per-type counts summed to the event's ticket total, and returns resolved to their types. Verification covered a one-row page from every list, fetching an event
by its returned ID, continuing the event list with its returned cursor, partner metadata, and a
native GraphQL partner query. The token was not stored, and no raw partner data was logged.

Run `npm test` with Node 24, or `deno task test`. Also run `deno task check`, `deno task lint`,
`deno task fmt`, and `deno task validate`.

## Scope and artwork

This release does not create events, sell tickets, issue refunds, check fans in, or register
webhooks. No such operations are documented in the supplied Ticket Holders API. It does not expose
visual sorting or promise arbitrary SQL-style filters: the API defines its own filter inputs and
cursor order. Other documented nested fields can be selected with **Extra fields**, **Custom
fields** or native GraphQL.

`assets/icon.svg` is the verbatim
[DICE wordmark](https://upload.wikimedia.org/wikipedia/commons/6/66/DICE_logo_2022.svg), whose
[source record](https://commons.wikimedia.org/wiki/File:DICE_logo_2022.svg) attributes the artwork
to DICE's press kit. `icon.dark.svg` is the pack's sanctioned white-ink variant generated by
`_tools/icon-legibility.ts`; its geometry is unchanged. The original artwork is not generated.

## Triggers

| Trigger — title | Mechanism | Wrapped list action | What the run gets |
| --- | --- | --- | --- |
| `new-order` — New Order | Poll | `orders-list` | Each newly purchased order |
| `new-return` — New Return | Poll | `returns-list` | Each newly recorded ticket return |
| `new-ticket-transfer` — New Ticket Transfer | Poll | `ticket-transfers-list` | Each newly recorded ticket transfer |

Each check calls the existing list action with its documented on-or-after filter (`purchasedAfter`, `returnedAfter`, `transferredAfter`) set two minutes before the previous check and de-duplicates by id; the first check reads nothing and stores the instant it ran; later checks drop any record created before that instant, so existing records are never emitted. An optional Event ID narrows the feed. A window of more than three pages of 100 is read across successive checks from a saved page position, and the checkpoint moves forward only once the whole window has been read.

Source: [DICE partner GraphQL API](https://partners-endpoint.dice.fm/graphql/docs/index.html) (verified 2026-11-09).
