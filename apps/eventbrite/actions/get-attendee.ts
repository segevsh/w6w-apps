import type { ActionDefinition } from "@w6w/types";
import { ATTENDEE_DETAIL_OUTPUT, ATTENDEE_DETAIL_SAMPLE } from "../lib/outputs.ts";
import { EventbriteClient } from "../lib/client.ts";
import { ATTENDEE_EXPANSIONS } from "../lib/expansions.ts";

interface Input {
  eventId: string;
  attendeeId: string;
  expand?: string;
}

const getAttendee: ActionDefinition<Input> = {
  key: "get-attendee",
  type: "read",
  idempotent: true,
  resource: "attendee",
  title: "Get Attendee",
  description: "Retrieve a single attendee by ID.",
  params: [
    { key: "eventId", label: "Event ID", type: "string", required: true },
    { key: "attendeeId", label: "Attendee ID", type: "string", required: true },
    {
      key: "expand",
      label: "Expand",
      type: "multiselect",
      options: ATTENDEE_EXPANSIONS,
      config: { valueFormat: "csv" },
      hint: "Related records to include.",
    },
  ],
  output: ATTENDEE_DETAIL_OUTPUT,
  sample: ATTENDEE_DETAIL_SAMPLE,

  execute(input, ctx) {
    const client = new EventbriteClient(ctx);
    return client.request(
      `/events/${encodeURIComponent(input.eventId)}/attendees/${
        encodeURIComponent(input.attendeeId)
      }/`,
      { query: { expand: input.expand } },
    );
  },
};

export default getAttendee;
