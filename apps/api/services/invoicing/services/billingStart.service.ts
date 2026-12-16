import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, shipments } from "~encore/clients";
import { billingSettingsRepository } from "../repositories/billingSettings.repository";
import { invoiceRepository } from "../repositories/invoice.repository";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { additionalChargeRepository } from "../repositories/additionalCharge.repository";
import { customsInvoiceLineRepository } from "../repositories/customsInvoice.repository";
import { generatedInvoiceRepository } from "../repositories/generatedInvoice.repository";

// Where a shipment's billing starts: its billing settings made in its customer's default currency.
// Its own module, so the invoice (invoiceDocument loadContext) can start a billing that never started
// without the whole invoicing service.

/** What a write that would make the billing settings answers while the customer can't be read. */
export const BILLING_CURRENCY_UNKNOWN = "The customer's default currency could not be read — try again in a moment";

/**
 * The currency a shipment's billing starts in when its billing settings are first made, while no
 * invoice was issued for it: its customer's default (Customers → Finance). Undefined - CZK, as
 * before - once it was invoiced or without a customer. A customer that can't be read refuses the
 * write it comes with (unavailable) rather than make the settings in CZK, where they would stay.
 */
export async function startingBillingCurrency(companyId: string, shipmentId: string): Promise<string | undefined> {
  if ((await invoiceRepository.listByShipment(shipmentId, companyId)).length) return undefined;
  try {
    const { shipment } = await shipments.shipmentGet({ shipmentId });
    if (!shipment.customerId) return undefined;
    const { customer } = await customers.customerGet({ id: shipment.customerId });
    return customer.currency || undefined;
  } catch (err) {
    log.warn(err, "the customer's default currency could not be read; the billing settings are not made", { shipmentId });
    throw APIError.unavailable(BILLING_CURRENCY_UNKNOWN);
  }
}

/**
 * A shipment that got its customer (created with one, or linked to one) starts billing in the
 * customer's default currency: its billing settings are made with it, so the Costs Breakdown,
 * the invoice, the billing queue and the customer's totals all read the same currency. Only
 * while it has no billing settings and no invoice - a currency chosen or billed stays. A customer
 * that can't be read leaves the settings unmade (unavailable): the invoice repairs them before it
 * is drawn up (invoiceDocument loadContext).
 */
export async function startBilling(companyId: string, shipmentId: string): Promise<void> {
  if (await billingSettingsRepository.getByShipmentId(shipmentId, companyId)) return;
  const billingCurrency = await startingBillingCurrency(companyId, shipmentId);
  if (billingCurrency) await billingSettingsRepository.createIfMissing(shipmentId, companyId, { billingCurrency });
}

/**
 * Whether anything of the shipment's billing is in its currency already: a buying or selling line, an additional
 * charge, a customs line, or an invoice (issued, or from the old generator). Deleted ones don't count.
 */
async function billingInUse(companyId: string, shipmentId: string): Promise<boolean> {
  const found = await Promise.all([
    invoiceRepository.listByShipment(shipmentId, companyId),
    generatedInvoiceRepository.listByShipmentId(shipmentId, companyId),
    invoiceCostRepository.listByShipmentId(shipmentId, companyId),
    sellingCostRepository.listByShipmentId(shipmentId, companyId),
    additionalChargeRepository.listByShipmentId(shipmentId, companyId),
    customsInvoiceLineRepository.listLines(shipmentId, companyId),
  ]);
  return found.some((rows) => rows.length > 0);
}

/**
 * The currency the shipment's settings would hold if nobody chose one: the default of the customer it had before
 * (CZK for none). Null when that customer can't be read: nothing is followed then.
 */
async function untouchedCurrency(previousCustomerId: string | null | undefined): Promise<string | null> {
  if (!previousCustomerId) return "CZK";
  try {
    const { customer } = await customers.customerGet({ id: previousCustomerId });
    return customer.currency || "CZK";
  } catch (err) {
    log.warn(err, "the previous customer's default currency could not be read; the billing currency stays", { previousCustomerId });
    return null;
  }
}

/**
 * A shipment got its customer, or a new one (shipments' _internalShipmentBillingStart). Without billing settings
 * they start as above. With settings but nothing on its billing yet - no cost, charge, customs line or invoice -
 * the currency follows the new customer's default: it was made from the old customer's, nobody priced anything in
 * it, and the new customer would otherwise be billed in the old one's currency without a word (SHP-0540). Only a
 * currency still the old customer's default (`previousCustomerId`; CZK without one) follows: another one was picked
 * by hand, and stays. The ROE starts again at 1 with the new currency - the stored one was the old currency's. The
 * move is written only while the settings still hold the currency and ROE read here: a save of either at the same
 * moment wins. Once anything is on the billing, the currency stays, as before. A line found on it right after the
 * move puts the currency back, with its ROE (the line was typed in the old one); that second look is not in one
 * transaction with the move, so it narrows the race with a line landing meanwhile but does not close it. A customer
 * that can't be read leaves it as it is.
 */
export async function startOrFollowBilling(companyId: string, shipmentId: string, previousCustomerId?: string | null): Promise<void> {
  const settings = await billingSettingsRepository.getByShipmentId(shipmentId, companyId);
  if (!settings) return startBilling(companyId, shipmentId);
  if (await billingInUse(companyId, shipmentId)) return;
  if (settings.billingCurrency !== (await untouchedCurrency(previousCustomerId))) return;
  const billingCurrency = await startingBillingCurrency(companyId, shipmentId);
  if (!billingCurrency || billingCurrency === settings.billingCurrency) return;
  const moved = await billingSettingsRepository.followCurrency(
    shipmentId,
    companyId,
    { billingCurrency: settings.billingCurrency, roe: settings.roe },
    { billingCurrency, roe: "1" },
  );
  // The check above and the write are two steps: something priced between them was priced in the old currency.
  if (moved && (await billingInUse(companyId, shipmentId))) {
    await billingSettingsRepository.followCurrency(shipmentId, companyId, { billingCurrency, roe: "1" }, { billingCurrency: settings.billingCurrency, roe: settings.roe });
  }
}
