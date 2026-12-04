/**
 * The object types of the DICE partner GraphQL schema (Ticket Holders API), transcribed from
 * https://partners-endpoint.dice.fm/graphql/docs/index.html on 2026-12-04. Only output object
 * types are listed: a field written `name:Type` selects an object and needs subfields, a field
 * written `name(arg,arg):Type` also takes those arguments, and a bare name is a scalar or enum.
 * Restricted fields (DICE: "available with restricted access") are included; a token without
 * access to one fails the whole request.
 */
const PAGE_ARGS = "after,first,before,last";

const TYPES: Record<string, string> = {
  Viewer: `id name events(${PAGE_ARGS},where):EventConnection
    tickets(${PAGE_ARGS},where):TicketConnection extras(${PAGE_ARGS},where):ExtraConnection
    orders(${PAGE_ARGS},where):OrderConnection returns(${PAGE_ARGS},where):ReturnConnection
    ticketTransfers(${PAGE_ARGS},where):TicketTransferConnection
    genreTypes(${PAGE_ARGS},where):GenreTypesConnection`,
  Event: `id eventIdLive name state announceDatetime onSaleDatetime offSaleDatetime
    startDatetime endDatetime description hidden totalTicketAllocationQty currency url updatedAt
    artists:Artist genreTypes genres images:Image ticketTypes:TicketType ticketPools:TicketPool
    venues:Venue venueSpace:VenueSpace products:Product
    tickets(${PAGE_ARGS}):TicketConnection extras(${PAGE_ARGS},where):ExtraConnection
    socialLinks:SocialLink promoters`,
  Image: "type url",
  Artist: "name",
  Venue: `id name type ageLimit displayedAddress streetAddress city state region country
    postalCode postOfficeBoxNumber latitude longitude timezoneName venueSpaces:VenueSpace`,
  VenueSpace: "id name",
  SocialLink: "url campaign default",
  Order: `id purchasedAt quantity salesChannel fullPrice commission diceCommission fees:TicketFee
    total ipCity ipCountry event:Event fan:Fan tickets:Ticket returns:Return
    adjustments:Adjustment address:Address promoCode promoName promoDiscount promoType`,
  Ticket: `id code fullPrice commission diceCommission total fees:TicketFee holder:Fan
    ticketType:TicketType seat:Seat claimedAt priceTier:PriceTier address:Address
    fanSurveyAnswers:FanSurveyAnswer extras(where):Extra`,
  Extra: `id code fullPrice commission diceCommission total hasSeparateAccessBarcode
    fees:TicketFee holder:Fan product:Product ticket:Ticket variant:Variant`,
  Return: "id ticket:Ticket ticketId order:Order returnedAt reason",
  TicketTransfer: "id tickets:Ticket orders:Order transferredAt",
  TicketType: `id name description totalTicketAllocationQty archived faceValue price
    doorSalesPrice priceTierType priceTiers:PriceTier externalSkus ticketPoolId`,
  PriceTier: "id name allocation time faceValue price doorSalesPrice",
  TicketPool: "id name allocation",
  Product: `id name description totalAllocationQty archived faceValue externalSku
    ticketTypes:TicketType`,
  GenreType: `id name genres(${PAGE_ARGS}):GenreConnection`,
  Genre: "id name",
  Fan: "id firstName lastName email dob phoneNumber optInPartners",
  TicketFee: "category promoter dice",
  Adjustment: "reason processedAt ticket:Ticket feesChange:TicketFee",
  Seat: "name",
  Address: "firstName lastName line1 line2 town county postCode countryCode",
  FanSurveyAnswer: "fanSurveyQuestion:FanSurveyQuestion value",
  FanSurveyQuestion: "title",
  Variant: "id name size sku externalSku",
  PageInfo: "hasPreviousPage hasNextPage startCursor endCursor",
};

const CONNECTIONS: Record<string, string> = {
  EventConnection: "Event",
  TicketConnection: "Ticket",
  ExtraConnection: "Extra",
  OrderConnection: "Order",
  ReturnConnection: "Return",
  TicketTransferConnection: "TicketTransfer",
  GenreTypesConnection: "GenreType",
  GenreConnection: "Genre",
};

export interface FieldDef {
  /** Object type name, or null for a scalar/enum leaf. */
  type: string | null;
  args: string[];
}

export type ObjectType = Map<string, FieldDef>;

function parseType(spec: string): ObjectType {
  const fields: ObjectType = new Map();
  for (const token of spec.trim().split(/\s+/)) {
    const m = /^(\w+)(?:\(([\w,]+)\))?(?::(\w+))?$/.exec(token);
    if (!m) throw new Error(`Bad schema token: ${token}`);
    fields.set(m[1], { type: m[3] ?? null, args: m[2] ? m[2].split(",") : [] });
  }
  return fields;
}

export const SCHEMA: Map<string, ObjectType> = new Map(
  Object.entries(TYPES).map(([name, spec]) => [name, parseType(spec)]),
);
for (const [connection, node] of Object.entries(CONNECTIONS)) {
  const edge = connection.replace(/Connection$/, "Edge");
  SCHEMA.set(connection, parseType(`pageInfo:PageInfo edges:${edge} totalCount`));
  SCHEMA.set(edge, parseType(`node:${node} cursor`));
}
