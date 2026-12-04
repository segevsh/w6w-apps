import { dateFilter, enumFilter, idsFilter } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "events-list",
  title: "List events",
  resource: "events",
  nodeType: "Event",
  whereType: "EventWhereInput",
  fields: "id name state startDatetime endDatetime updatedAt currency url",
  fieldsExample: "images { type url } venues { city displayedAddress } artists { name }",
  filters: [
    dateFilter("startsAfter", "startDatetime", "Starts on or after"),
    dateFilter("startsBefore", "startDatetime", "Starts before", "lt"),
    enumFilter("states", "state", "State", [
      "DRAFT",
      "DECLINED",
      "SUBMITTED",
      "REVIEW",
      "APPROVED",
      "ARCHIVED",
      "CANCELLED",
    ]),
    dateFilter("updatedAfter", "updatedAt", "Updated on or after"),
    dateFilter("endsAfter", "endDatetime", "Ends on or after", "gte", true),
    dateFilter("endsBefore", "endDatetime", "Ends before", "lt", true),
    dateFilter("onSaleAfter", "onSaleDatetime", "On sale on or after", "gte", true),
    dateFilter("onSaleBefore", "onSaleDatetime", "On sale before", "lt", true),
    dateFilter("offSaleAfter", "offSaleDatetime", "Off sale on or after", "gte", true),
    dateFilter("offSaleBefore", "offSaleDatetime", "Off sale before", "lt", true),
    idsFilter,
  ],
});
