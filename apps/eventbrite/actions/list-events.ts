import type { ActionDefinition } from "@w6w/types";
import { EventbriteClient, type EventbriteListResponse } from "../lib/client.ts";
import { EVENT_EXPANSIONS } from "../lib/expansions.ts";
import { resolveEventbriteFields } from "../lib/fields.ts";
import {
  EVENT_EXPANDED_SAMPLE,
  EVENT_LIST_ITEM_OUTPUT,
  PAGINATION_OUTPUT,
  PAGINATION_SAMPLE,
} from "../lib/outputs.ts";
import { continuationParam, pageParam, pageQuery, pageSizeQuery } from "../lib/paging.ts";
import { idList } from "../lib/id-list.ts";
import { startRange, startRangeQuery, trimToRange } from "../lib/start-range.ts";

interface Input {
  scope?: "organization" | "venue" | "series";
  scopeId?: string;
  /** Legacy alias for `scopeId` when scope is `organization`. */
  organizationId?: string;
  status?: string;
  nameFilter?: string;
  timeFilter?: "current_future" | "past" | "all";
  showSeriesParent?: boolean;
  orderBy?: string;
  onlyPublic?: boolean;
  startDateRangeStart?: string;
  startDateRangeEnd?: string;
  venueFilter?: string | string[];
  organizerFilter?: string | string[];
  eventIds?: string | string[];
  eventIdsToExclude?: string | string[];
  currencyFilter?: string;
  inventoryTypeFilter?: string;
  seriesFilter?: string;
  pageSize?: number;
  page?: number;
  continuation?: string;
  expand?: string;
}

const listEvents: ActionDefinition<Input> = {
  key: "list-events",
  type: "read",
  resource: "event",
  title: "List Events",
  description:
    "List events for an organization (default), a venue, or an event series. Walks one page; pass back `continuation` to get the next.",
  params: [
    {
      key: "scope",
      row: "scope",
      label: "Scope",
      type: "select",
      default: "organization",
      options: [
        { value: "organization", label: "Organization" },
        { value: "venue", label: "Venue" },
        { value: "series", label: "Event series" },
      ],
    },
    {
      key: "scopeId",
      row: "scope",
      label: "Scope ID",
      type: "string",
      hint: "Organization, venue or event series ID depending on scope.",
      options: { source: "resolveFields", refreshOn: ["scope"] },
      config: { allowCustom: true },
      when: [
        { if: { field: "scope", equals: "organization" }, set: { label: "Organization ID" } },
        { if: { field: "scope", equals: "venue" }, set: { label: "Venue ID", required: true } },
        {
          if: { field: "scope", equals: "series" },
          set: { label: "Event series ID", required: true },
        },
      ],
    },
    {
      // Legacy alias for `scopeId` (scope=organization). Kept declared so the runtime hands it to
      // `execute`; hidden unless a legacy value is present.
      key: "organizationId",
      label: "Organization ID (legacy)",
      type: "string",
      hint: "Deprecated: use Scope ID.",
      showIf: { field: "organizationId", truthy: true },
      options: { source: "resolveFields" },
      config: { allowCustom: true },
    },
    {
      key: "status",
      label: "Status",
      type: "multiselect",
      options: [
        { value: "draft", label: "Draft" },
        { value: "live", label: "Live" },
        { value: "started", label: "Started" },
        { value: "ended", label: "Ended" },
        { value: "completed", label: "Completed" },
        { value: "canceled", label: "Canceled" },
        { value: "all", label: "All" },
      ],
      config: { valueFormat: "csv" },
      hint:
        "Select one or more statuses. Organization: defaults to live. Venue: optional. Ignored for series.",
      default: "live",
    },
    { key: "nameFilter", label: "Name filter", type: "string", hint: "Organization scope only." },
    {
      key: "timeFilter",
      label: "Time filter",
      type: "select",
      hint: "Organization and series scopes.",
      options: [
        { value: "current_future", label: "Current + future" },
        { value: "past", label: "Past" },
        { value: "all", label: "All" },
      ],
    },
    {
      key: "showSeriesParent",
      label: "Include series parents",
      type: "boolean",
      default: false,
      hint: "Organization scope only.",
    },
    {
      key: "orderBy",
      label: "Order by",
      type: "select",
      options: [
        { value: "start_asc", label: "Start ascending" },
        { value: "start_desc", label: "Start descending" },
        { value: "created_asc", label: "Created ascending" },
        { value: "created_desc", label: "Created descending" },
        { value: "name_asc", label: "Name ascending (organization only)" },
        { value: "name_desc", label: "Name descending (organization only)" },
      ],
    },
    { key: "onlyPublic", label: "Only public events", type: "boolean", hint: "Venue scope only." },
    {
      key: "startDateRangeStart",
      row: "startRange",
      label: "Start date range start",
      type: "string",
      hint: "Events starting at or after it: an ISO datetime, or a date for the event's local day.",
    },
    {
      key: "startDateRangeEnd",
      row: "startRange",
      label: "Start date range end",
      type: "string",
      hint: "Events starting at or before it: an ISO datetime, or a date (that whole local day).",
    },
    {
      key: "venueFilter",
      row: "orgIds",
      label: "Venue IDs",
      type: "string",
      placeholder: "300177793, 300257488",
      hint: "Comma-separated. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "organizerFilter",
      row: "orgIds",
      label: "Organizer IDs",
      type: "string",
      hint: "Comma-separated. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "eventIds",
      row: "eventIds",
      label: "Only event IDs",
      type: "string",
      hint: "Comma-separated. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "eventIdsToExclude",
      row: "eventIds",
      label: "Exclude event IDs",
      type: "string",
      hint: "Comma-separated. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "seriesFilter",
      row: "kinds",
      label: "Series filter",
      type: "multiselect",
      options: [
        { value: "allevents", label: "All events" },
        { value: "nonseries", label: "Single events (not in a series)" },
        { value: "children", label: "Series occurrences" },
        { value: "parents", label: "Series parents" },
        { value: "allseries", label: "All series events" },
      ],
      config: { valueFormat: "csv" },
      hint: "Overrides Include series parents. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "inventoryTypeFilter",
      row: "kinds",
      label: "Inventory type",
      type: "multiselect",
      options: [
        { value: "limited", label: "General admission" },
        { value: "reserved", label: "Reserved seating" },
        { value: "externally_ticketed", label: "Externally ticketed" },
      ],
      config: { valueFormat: "csv" },
      hint: "Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "currencyFilter",
      label: "Currency",
      type: "string",
      placeholder: "USD",
      hint: "ISO 4217 code. Organization scope only.",
      showIf: { field: "scope", notIn: ["venue", "series"] },
    },
    {
      key: "pageSize",
      row: "paging",
      label: "Page size",
      type: "number",
      default: 100,
      hint:
        "Events per page, 1–200. Organization scope defaults to 100; Series scope to Eventbrite's 50. Not accepted with Venue scope.",
      showIf: { field: "scope", in: ["organization", "series"] },
      validation: { min: 1, max: 200, integer: true },
    },
    pageParam(),
    continuationParam(),
    {
      key: "expand",
      label: "Expand",
      type: "multiselect",
      options: EVENT_EXPANSIONS,
      config: { valueFormat: "csv" },
      default: "venue,ticket_classes",
    },
  ],
  resolveFields: resolveEventbriteFields,
  output: [
    { key: "events", type: "array", label: "Events", items: EVENT_LIST_ITEM_OUTPUT },
    ...PAGINATION_OUTPUT,
  ],
  sample: {
    events: [EVENT_EXPANDED_SAMPLE],
    pagination: PAGINATION_SAMPLE,
  },
  idempotent: true,

  async execute(input, ctx) {
    const client = new EventbriteClient(ctx);
    const scope = input.scope ?? "organization";
    const id = encodeURIComponent(
      input.scopeId || (scope === "organization" ? input.organizationId ?? "" : ""),
    );
    if (!id) {
      throw new Error(
        scope === "organization"
          ? "list-events: scopeId (or organizationId) is required"
          : "list-events: scopeId is required for venue or series scope",
      );
    }
    if (scope !== "organization" && ["name_asc", "name_desc"].includes(input.orderBy ?? "")) {
      throw new Error("Sorting events by name is only supported with Organization scope.");
    }
    const range = startRange(input.startDateRangeStart, input.startDateRangeEnd);
    const dates = startRangeQuery(range, scope);
    const common = {
      order_by: input.orderBy,
      page: pageQuery(input.page),
      continuation: input.continuation,
      expand: input.expand ?? "venue,ticket_classes",
    };

    if (scope === "venue") {
      const res = await client.request<EventbriteListResponse<"events">>(
        `/venues/${id}/events/`,
        { query: { ...common, ...dates, status: input.status, only_public: input.onlyPublic } },
      );
      return trimToRange(res, range);
    }
    if (scope === "series") {
      const res = await client.request<EventbriteListResponse<"events">>(
        `/series/${id}/events/`,
        {
          query: {
            ...common,
            ...dates,
            time_filter: input.timeFilter,
            page_size: pageSizeQuery(input.pageSize),
          },
        },
      );
      return trimToRange(res, range);
    }
    const res = await client.request<EventbriteListResponse<"events">>(
      `/organizations/${id}/events/`,
      {
        query: {
          ...common,
          status: input.status ?? "live",
          name_filter: input.nameFilter,
          time_filter: input.timeFilter,
          show_series_parent: input.showSeriesParent,
          series_filter: input.seriesFilter,
          venue_filter: idList(input.venueFilter),
          organizer_filter: idList(input.organizerFilter),
          event_ids: idList(input.eventIds),
          event_ids_to_exclude: idList(input.eventIdsToExclude),
          currency_filter: input.currencyFilter?.trim().toUpperCase(),
          inventory_type_filter: input.inventoryTypeFilter,
          page_size: pageSizeQuery(input.pageSize) ?? 100,
          ...dates,
        },
      },
    );
    return trimToRange(res, range);
  },
};

export default listEvents;
