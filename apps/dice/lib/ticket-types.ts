/**
 * Every documented TicketType field (partner schema, verified 2026-12-02). Money is integer
 * cents in the event's currency. `priceTiers` carries the time/allocation tier ladder.
 */
export const TICKET_TYPE_FIELDS = "id name description totalTicketAllocationQty archived " +
  "faceValue price doorSalesPrice priceTierType externalSkus ticketPoolId " +
  "priceTiers { id name allocation time faceValue price doorSalesPrice }";

/** Ticket types per sold-count request: one aliased `tickets` connection each. */
export const SOLD_COUNT_BATCH = 25;

/** Returns are read for one event in pages of this size, up to RETURN_PAGE_LIMIT pages. */
export const RETURN_PAGE_SIZE = 500;
export const RETURN_PAGE_LIMIT = 40;

/**
 * One document counting ticket records for each ticket type of an event. Aliases are generated
 * from array positions only; every ID travels as a variable.
 */
export function soldCountQuery(count: number): string {
  const vars = ["$eventId: ID!"];
  const fields: string[] = [];
  for (let i = 0; i < count; i++) {
    vars.push(`$t${i}: ID!`);
    fields.push(
      `t${i}: tickets(first: 1, where: { eventId: { eq: $eventId }, ticketTypeId: { eq: $t${i} } }) { totalCount }`,
    );
  }
  return `query W6WTicketTypeSold(${vars.join(", ")}) { viewer { ${fields.join(" ")} } }`;
}

export const RETURNS_QUERY =
  `query W6WTicketTypeReturns($eventId: ID!, $first: Int, $after: String) {
  viewer { returns(first: $first, after: $after, where: { eventId: { eq: $eventId } }) {
    pageInfo { endCursor hasNextPage } edges { node { ticketId } }
  } }
}`;

/**
 * A return's own `ticket.ticketType` resolves to null (verified live 2026-12-02), while the same
 * ticket read through `viewer.tickets` carries its type. Returned tickets stay in that list.
 */
export const RETURNED_TYPES_QUERY = `query W6WReturnedTicketTypes($ids: [ID], $first: Int) {
  viewer { tickets(first: $first, where: { id: { in: $ids } }) {
    edges { node { id ticketType { id } } }
  } }
}`;
