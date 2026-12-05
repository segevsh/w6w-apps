import { boolFilter, eventFilter, idFilter, idsFilter, row, stringFilter } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "tickets-list",
  title: "List ticket holders",
  resource: "tickets",
  nodeType: "Ticket",
  whereType: "TicketWhereInput",
  fields:
    "id code fullPrice commission diceCommission total claimedAt holder { id firstName lastName email optInPartners } ticketType { id name }",
  fieldsExample: "extras(where: { hasSeparateAccessBarcode: { eq: true } }) { id code }",
  filters: [
    ...row(
      "ids",
      eventFilter,
      idFilter(
        "ticketTypeId",
        "ticketTypeId",
        "Ticket type ID",
        "From Get event or List ticket types.",
      ),
    ),
    ...row(
      "fan",
      stringFilter("fanPhoneNumber", "fanPhoneNumber", "Fan phone number", true),
      stringFilter("fanSecureToken", "fanSecureToken", "Fan secure token", true),
    ),
    ...row(
      "more",
      boolFilter("claimAllowed", "claimAllowed", "Claim allowed", true),
      idsFilter,
    ),
  ],
});
