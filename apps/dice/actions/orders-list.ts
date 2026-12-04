import { dateFilter, eventFilter, idsFilter } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "orders-list",
  title: "List orders",
  resource: "orders",
  nodeType: "Order",
  whereType: "OrderWhereInput",
  fields:
    "id purchasedAt quantity salesChannel fullPrice commission diceCommission total event { id name currency }",
  fieldsExample: "fan { firstName lastName email } tickets { ticketType { name } }",
  filters: [
    eventFilter,
    dateFilter("purchasedAfter", "purchasedAt", "Purchased on or after"),
    dateFilter("purchasedBefore", "purchasedAt", "Purchased before", "lt"),
    idsFilter,
  ],
});
