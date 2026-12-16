import log from "encore.dev/log";
import { invoicing } from "~encore/clients";

/**
 * Tells invoicing a shipment got its customer, so its billing starts in the customer's default
 * currency (with billing settings already, it follows a new customer's currency only while nothing
 * is priced or invoiced on the shipment, and only from the default of the customer it had before
 * (`previousCustomerId`), never from a currency picked by hand; SHP-0540). Called after the
 * shipment's write, not through an outbox: a failure (Invoicing or Customers down) doesn't undo the
 * write, is logged and is not tried again. A shipment without billing settings gets them in its
 * customer's default all the same, when they are first made (the quote's costs copied, a ROE saved)
 * or before its first invoice is drawn up (invoicing's invoiceDocument loadContext). One that has
 * them keeps the currency it had - its old customer's - until the user picks the new one by hand.
 */
export async function startShipmentBilling(shipmentId: string, previousCustomerId?: string | null): Promise<void> {
  try {
    await invoicing._internalShipmentBillingStart({ shipmentId, previousCustomerId: previousCustomerId ?? null });
  } catch (err) {
    log.error(err, "the shipment's billing currency could not be started from its customer", { shipmentId });
  }
}
