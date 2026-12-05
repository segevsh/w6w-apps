import { dateFilter, eventFilter, idsFilter, row } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "ticket-transfers-list",
  title: "List ticket transfers",
  resource: "ticketTransfers",
  nodeType: "TicketTransfer",
  whereType: "TicketTransferWhereInput",
  fields: "id transferredAt tickets { id } orders { id }",
  fieldsExample: "tickets { holder { email } ticketType { name } }",
  filters: [
    eventFilter,
    ...row(
      "transferred",
      dateFilter("transferredAfter", "transferredAt", "Transferred on or after"),
      dateFilter("transferredBefore", "transferredAt", "Transferred before", "lt"),
    ),
    idsFilter,
  ],
});
