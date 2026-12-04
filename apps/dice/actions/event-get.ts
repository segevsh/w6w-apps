import type { ActionDefinition } from "@w6w/types";
import { isObject, query, requiredString } from "../lib/client.ts";
import { fieldParams, selectFields, withFieldsHint } from "../lib/fields.ts";
import { declaredVariables, overrideParam, readOverride } from "../lib/override.ts";
import { TICKET_TYPE_FIELDS } from "../lib/ticket-types.ts";

const DEFAULT_FIELDS =
  "id name state startDatetime endDatetime description currency url updatedAt " +
  "totalTicketAllocationQty artists { name } venues { id name } ticketPools { id name allocation } " +
  `ticketTypes { ${TICKET_TYPE_FIELDS} }`;

const eventDocument = (fields: string) =>
  `query W6WEvent($id: ID!) {
  node(id: $id) {
    __typename
    ... on Event { ${fields} }
  }
}`;

const action: ActionDefinition = {
  key: "event-get",
  type: "read",
  resource: "events",
  title: "Get event",
  description:
    "Read a DICE event by its GraphQL ID, including venues, ticket pools and every ticket type " +
    "with its prices and price tiers. Use List ticket types for sold and remaining counts.",
  params: [
    {
      key: "id",
      label: "Event ID",
      type: "string",
      required: true,
      hint: "GraphQL event ID from List events.",
    },
    ...fieldParams("Event", "images { type url } venues { city latitude longitude }"),
    overrideParam(eventDocument(DEFAULT_FIELDS), "$id"),
  ],
  output: [
    { key: "event", type: "object", label: "Event" },
    { key: "data", type: "object", label: "GraphQL data (Query override only)" },
  ],
  async execute(input, ctx) {
    const id = requiredString(input.id, "id");
    const override = readOverride(input);
    const document = override ?? eventDocument(selectFields("Event", DEFAULT_FIELDS, input));
    const variables = override ? declaredVariables(override, { id }) : { id };
    const data = await withFieldsHint(input, () => query(ctx, document, variables));
    const node = data.node;
    if (isObject(node) && node.__typename === "Event") {
      const { __typename: _type, ...event } = node;
      return override ? { event, data } : { event };
    }
    if (override) return { data };
    throw new Error("DICE event not found or not accessible.");
  },
};
export default action;
