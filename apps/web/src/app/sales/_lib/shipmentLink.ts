import { OPEN_QUOTE_STATUSES, QUOTE_STATUS_MAP, type QuoteStatus } from "./types";

// The statuses (as shown) a shipment may be created from: an open or expired quote, which the
// shipment makes Won as it is created, and a Won one. A Lost or Replaced quote would stay as it
// is, so none is made from it. The server's rule (shipmentFromQuoteRefusal); the screens only
// spare a request it would refuse.
export const SHIPMENT_SOURCE_STATUSES: readonly QuoteStatus[] = [...OPEN_QUOTE_STATUSES, "expired", "won"];

/**
 * What a shipment-making control says about a quote no shipment may be created from, by the
 * status it is shown with (so an expired quote reads Expired, as its pill does); null when one may.
 */
export function shipmentFromQuoteBlockedText(status: QuoteStatus): string | null {
  if (SHIPMENT_SOURCE_STATUSES.includes(status)) return null;
  return `This quote is ${QUOTE_STATUS_MAP[status]?.label ?? status} - no shipment can be created from it`;
}

/** What "Create New Shipment" says it does: a quote not yet Won becomes Won. */
export function createShipmentHint(status: QuoteStatus): string {
  return shipmentFromQuoteBlockedText(status) ?? (status === "won" ? "Create a shipment from this quote" : "Create a shipment from this quote - the quote becomes Won");
}

/**
 * What the button that lists the shipments booked under a quote is called: the one by its number,
 * several - or none any more - by their count. Until they are read, the one the quote itself keeps
 * stands in; after, it is named no more (SH30-0608: it may be deleted).
 */
export function quoteShipmentsLabel(shipments: readonly { jobNumber: string }[] | undefined, keptJobNumber: string | null | undefined): string {
  if (shipments && shipments.length !== 1) return `Shipments (${shipments.length})`;
  return `Shipment ${(shipments ? shipments[0]!.jobNumber : keptJobNumber) ?? ""}`.trim();
}

/**
 * What holds the quote's sending (`sendBlocked`), in the words of creating a shipment from it: the server refuses
 * the shipment in the same ones (api lib/salesPolicy.ts shipmentFromQuoteBlocked).
 */
export function shipmentWaitText(sendBlocked: string): string {
  return sendBlocked
    .replace(/\b([Tt])he quote can be sent once\b/g, "$1he shipment can be created once")
    .replace(/\bbefore the quote (?:is sent|goes out)\b/g, "before the shipment is created");
}
