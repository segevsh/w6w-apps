import { dateFilter, eventFilter, idsFilter, row } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "returns-list",
  title: "List returns",
  resource: "returns",
  nodeType: "Return",
  whereType: "ReturnWhereInput",
  fields: "id ticketId returnedAt reason order { id purchasedAt } ticket { id total }",
  fieldsExample: "order { event { name venues { city } } }",
  filters: [
    eventFilter,
    ...row(
      "returned",
      dateFilter("returnedAfter", "returnedAt", "Returned on or after"),
      dateFilter("returnedBefore", "returnedAt", "Returned before", "lt"),
    ),
    idsFilter,
  ],
});
