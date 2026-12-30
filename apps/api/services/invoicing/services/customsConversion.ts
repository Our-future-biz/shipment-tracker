import log from "encore.dev/log";
import { fx, shipments } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { BILLING_CURRENCIES } from "../lib/billingCurrencies";
import { defaultDuzp } from "../lib/invoiceCalc";
import { dayText } from "../lib/issueWarnings";
import { billingSettingsRepository } from "../repositories/billingSettings.repository";
import type { CustomsInvoiceRecord } from "../schemas/customsInvoice.schema";
import type { CustomsConversion } from "../interfaces/interfaces";

// The one currency a customs invoice is added up in, and what turns its lines into it (owner's decision, 30 Dec 2026):
// the currency picked on the invoice, else the job's billing currency; the ČNB rate of the job's tax date and the
// company ROE %, as on a customer invoice (lib/invoiceCalc). Once the invoice has its number the currency, the day of
// the rate and the ROE % are kept with it, so the same invoice printed again comes to the same total.

type Kept = Pick<CustomsInvoiceRecord, "currency" | "fxDate" | "roePct">;

/** The invoice's currency: its own, else the job's billing currency (CZK while its billing has not started). */
export async function customsCurrencyOf(shipmentId: string, companyId: string, invoice: Pick<Kept, "currency"> | null): Promise<string> {
  return invoice?.currency || (await billingSettingsRepository.getByShipmentId(shipmentId, companyId))?.billingCurrency || "CZK";
}

/** The day whose rate is asked for, and the tax date when that is still to come: today's rate stands in for it. */
async function rateDay(shipmentId: string): Promise<{ date: string; toCome: string | null }> {
  const today = businessDay(new Date());
  const taxDate = defaultDuzp((await shipments.shipmentGet({ shipmentId })).shipment, today);
  return taxDate > today ? { date: today, toCome: taxDate } : { date: taxDate, toCome: null };
}

/** Never fails: with no rates the lines of the invoice's own currency still add up, and `problem` says why the others don't. */
export async function customsConversion(shipmentId: string, companyId: string, invoice: Kept | null): Promise<CustomsConversion> {
  const currency = await customsCurrencyOf(shipmentId, companyId, invoice);
  const none = { currency, rates: [{ currency: "CZK", czk: 1 }], rateDate: null, roePct: 100, kept: false, problem: "", warning: "" };
  try {
    const kept = invoice?.fxDate ?? null;
    const { date, toCome } = kept ? { date: kept, toCome: null } : await rateDay(shipmentId);
    const on = await fx.fxRatesOn({ date });
    if (!on.fixingDate) return { ...none, problem: "No ČNB rates are stored: check the Exchange page" };
    // A fixing that should exist for the day was not imported: an older one would be the wrong rate.
    if (on.missing) return { ...none, problem: `The ČNB rates of ${dayText(date)} have not been imported yet: run Sync now on the Exchange page` };
    const used = `the last ČNB rate is used, of ${dayText(on.fixingDate)}`;
    const warning = toCome ? `The job's tax date (${dayText(toCome)}) is still to come: ${used}.` : !kept && on.provisional ? `Today's ČNB rate comes at 15:00: until then ${used}.` : "";
    return {
      currency,
      rates: [...none.rates, ...on.rates.filter((r) => BILLING_CURRENCIES.has(r.currency) && r.currency !== "CZK").map((r) => ({ currency: r.currency, czk: r.rate }))],
      rateDate: on.fixingDate,
      roePct: kept && invoice?.roePct ? Number(invoice.roePct) : on.roePct,
      kept: !!kept,
      problem: "",
      warning,
    };
  } catch (err) {
    log.warn(err, "the exchange rates of a customs invoice could not be read", { shipmentId });
    return { ...none, problem: "The exchange rates could not be read just now: try again in a moment" };
  }
}
