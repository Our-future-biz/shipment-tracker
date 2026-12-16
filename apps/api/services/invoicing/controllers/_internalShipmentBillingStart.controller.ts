import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { invoicingService } from "../services/invoicing.service";

interface StartShipmentBillingRequest {
  shipmentId: string;
  /** The customer the shipment had before this one, if any: only a currency still that customer's default follows. */
  previousCustomerId?: string | null;
}

interface StartShipmentBillingResponse {
  ok: boolean;
}

/**
 * Internal API of the shipments service: a shipment got its customer (created with one, or linked
 * to one), so its billing starts in the customer's default currency. With billing settings already
 * it follows the new customer's currency while nothing is on its billing yet - no cost, charge or
 * invoice (SHP-0540), and only a currency nobody picked by hand; once anything is, it stays. Called through
 * Shipments' outbox: a customer that can't be read just now is answered unavailable, and the call made again.
 */
export const _internalShipmentBillingStart = api(
  { expose: false, auth: true, method: "POST", path: "/internal/invoicing/shipments/:shipmentId/billing-start" },
  async ({ shipmentId, previousCustomerId }: StartShipmentBillingRequest): Promise<StartShipmentBillingResponse> => {
    await invoicingService.startOrFollowBilling(getAuthData()!.companyID, shipmentId, previousCustomerId);
    return { ok: true };
  },
);
