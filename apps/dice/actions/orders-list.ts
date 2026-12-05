import { dateFilter, eventFilter, idsFilter, row } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "orders-list",
  title: "List orders",
  resource: "orders",
  nodeType: "Order",
  whereType: "OrderWhereInput",
  fields:
    "id purchasedAt quantity salesChannel fullPrice commission diceCommission total event { id name currency }",
  fieldsExample: "tickets { ticketType { name priceTiers { name } } }",
  filters: [
    eventFilter,
    ...row(
      "purchased",
      dateFilter("purchasedAfter", "purchasedAt", "Purchased on or after"),
      dateFilter("purchasedBefore", "purchasedAt", "Purchased before", "lt"),
    ),
    idsFilter,
  ],
});
