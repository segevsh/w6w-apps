import type { ActionDefinition } from "@w6w/types";
import { EventbriteClient, type EventbriteListResponse } from "../lib/client.ts";
import { PAGINATION_CONTINUATION_OUTPUT, T5_SAMPLE, TICKET_CLASS_OUTPUT } from "../lib/outputs.ts";
import { continuationParam, pageParam, pageQuery } from "../lib/paging.ts";

interface Input {
  eventId: string;
  forSale?: boolean;
  /** All ticket classes only. */
  category?: string;
  includeHolds?: boolean;
  /** For-sale only. */
  code?: string;
  holdId?: string;
  /** Legacy saved input; ticket-class endpoints use the API's fixed page size. */
  pageSize?: number;
  page?: number;
  continuation?: string;
}

const listTicketClasses: ActionDefinition<Input> = {
  key: "list-ticket-classes",
  type: "read",
  resource: "ticket_class",
  title: "List Ticket Classes",
  description: "List ticket classes for an event.",
  params: [
    { key: "eventId", label: "Event ID", type: "string", required: true },
    {
      key: "forSale",
      label: "Only currently for sale",
      type: "boolean",
      default: false,
      hint: "Uses /ticket_classes/for_sale/ when true.",
    },
    {
      key: "category",
      label: "Category",
      type: "multiselect",
      options: [
        { value: "admission", label: "Admission" },
        { value: "add_on", label: "Add-on" },
        { value: "donation", label: "Donation" },
      ],
      config: { valueFormat: "csv" },
      placeholder: "All categories",
      showIf: { field: "forSale", notIn: [true] },
    },
    {
      key: "includeHolds",
      label: "Include holds",
      type: "boolean",
      hint: "Also list ticket classes reserved as holds.",
      showIf: { field: "forSale", notIn: [true] },
    },
    {
      key: "code",
      row: "forSale",
      label: "Promo code",
      type: "string",
      hint: "Ticket classes this code unlocks. An unknown code is an error.",
      showIf: { field: "forSale", equals: true },
    },
    {
      key: "holdId",
      row: "forSale",
      label: "Hold ID",
      type: "string",
      hint: "Ticket classes sellable from this hold (needs event permissions).",
      showIf: { field: "forSale", equals: true },
    },
    pageParam(),
    continuationParam(),
  ],
  output: [{
    key: "ticket_classes",
    type: "array",
    label: "Ticket classes",
    items: TICKET_CLASS_OUTPUT,
  }, ...PAGINATION_CONTINUATION_OUTPUT],
  sample: T5_SAMPLE.ticketClasses,

  execute(input, ctx) {
    const client = new EventbriteClient(ctx);
    const id = encodeURIComponent(input.eventId);
    const path = input.forSale
      ? `/events/${id}/ticket_classes/for_sale/`
      : `/events/${id}/ticket_classes/`;
    return client.request<EventbriteListResponse<"ticket_classes">>(path, {
      query: input.forSale
        ? {
          code: input.code?.trim() || undefined,
          hold_id: input.holdId?.trim() || undefined,
          page: pageQuery(input.page),
          continuation: input.continuation,
        }
        : {
          category: input.category,
          include_holds: input.includeHolds || undefined,
          page: pageQuery(input.page),
          continuation: input.continuation,
        },
    });
  },
};

export default listTicketClasses;
