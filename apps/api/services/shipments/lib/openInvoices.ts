import { invoicing } from "~encore/clients";
import { asCompany } from "../../../lib/internalCall";

/** How many shipments one ask of Invoicing's open invoices takes (its endpoint's limit). */
const OPEN_INVOICE_ASK = 200;

/** Of these shipments, those with an issued, not credited invoice (Invoicing's own count, as openInvoiceCount): one ask for up to 200. */
export async function withOpenInvoice(companyId: string, shipmentIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(shipmentIds)];
  const billed: string[] = [];
  for (let i = 0; i < ids.length; i += OPEN_INVOICE_ASK) {
    const answer = await invoicing._internalOpenInvoiceShipments({ shipmentIds: ids.slice(i, i + OPEN_INVOICE_ASK) }, asCompany(companyId));
    billed.push(...answer.shipmentIds);
  }
  return billed;
}
