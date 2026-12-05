import { boolFilter, eventFilter, idFilter, idsFilter, row } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "extras-list",
  title: "List extras",
  resource: "extras",
  nodeType: "Extra",
  whereType: "ExtraWhereInput",
  fields:
    "id code fullPrice commission diceCommission total hasSeparateAccessBarcode product { id name } ticket { id }",
  fieldsExample: "ticket { ticketType { name } }",
  filters: [
    ...row(
      "ids",
      eventFilter,
      idFilter("productId", "productId", "Product ID", "The extra's DICE product ID."),
    ),
    ...row(
      "more",
      boolFilter(
        "hasSeparateAccessBarcode",
        "hasSeparateAccessBarcode",
        "Separate access barcode",
        true,
      ),
      idsFilter,
    ),
  ],
});
