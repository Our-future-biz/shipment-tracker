import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { definedOnly, toDecimal } from "../lib/amounts";
import { BILLING_CURRENCIES } from "../lib/billingCurrencies";
import { customsInvoiceLineRepository, customsInvoiceRepository, type CustomsInvoiceRate } from "../repositories/customsInvoice.repository";
import { customsConversion, customsCurrencyOf } from "./customsConversion";
import type { CustomsInvoiceLineRecord } from "../schemas/customsInvoice.schema";
import type { CustomsInvoiceLineInput, CustomsInvoiceLineItem, CustomsInvoiceLineShown, CustomsInvoicingItem } from "../interfaces/interfaces";

// Invoicing tab of a shipment opened in Customs: lines of Category, Currency and Value,
// one Issued Invoice Number and one total, in one currency, for the whole shipment.

const toItem = (r: CustomsInvoiceLineRecord): CustomsInvoiceLineItem => ({
  id: r.id,
  shipmentId: r.shipmentId,
  category: r.category,
  currency: r.currency,
  value: r.value,
  sortOrder: r.sortOrder,
});

// The fields a write actually carries; undefined ones are left as they are. The value is a
// decimal with at most 2 places, or null when cleared.
function lineChanges(input: CustomsInvoiceLineInput) {
  return definedOnly({
    category: input.category?.trim(),
    currency: input.currency?.trim().toUpperCase(),
    value: toDecimal(input.value, "value"),
  });
}

/** One of the currencies the app invoices in; the one a line has already stays. */
function assertCurrency(code: string | undefined, current?: string): void {
  if (code === undefined || BILLING_CURRENCIES.has(code) || code === current) return;
  throw APIError.invalidArgument(`${code || "Nothing"} is not a currency the app invoices in`);
}

type LinePart = keyof CustomsInvoiceLineShown;
const LINE_PARTS: readonly LinePart[] = ["category", "currency", "value"];

/** The same part of a line however it was stored or sent: a value as a number ("12.5" is "12.50"), nothing is null or "". */
function samePart(part: LinePart, a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [(a ?? "").trim(), (b ?? "").trim()];
  return part === "value" && x !== "" && y !== "" ? Number(x) === Number(y) : x === y;
}

/**
 * Refuses a change of a part someone else changed since the page showed it: the later save would put it over theirs
 * unseen. A part that already holds what is being saved is no conflict (the same save sent again after a lost answer).
 */
function assertAsShown(now: CustomsInvoiceLineRecord, shown: CustomsInvoiceLineShown, changes: ReturnType<typeof lineChanges>): void {
  const moved = LINE_PARTS.filter(
    (p) => changes[p] !== undefined && shown[p] !== undefined && !samePart(p, now[p], shown[p]) && !samePart(p, now[p], changes[p]),
  );
  if (moved.length) throw APIError.aborted(`the ${moved.join(" and ")} was changed meanwhile by someone else, so yours was not saved`);
}

/** The job numbers of other shipments with this number, to warn of it. Never stops the read or the save it goes with. */
async function numberAlsoOn(shipmentId: string, companyId: string, issuedInvoiceNumber: string): Promise<string[]> {
  if (!issuedInvoiceNumber.trim()) return [];
  try {
    const ids = await customsInvoiceRepository.othersWithNumber(shipmentId, companyId, issuedInvoiceNumber);
    if (!ids.length) return [];
    return (await shipments._internalShipmentBasics({ ids })).shipments.map((s) => s.jobNumber);
  } catch (err) {
    log.warn(err, "the other shipments with a customs invoice number could not be read", { shipmentId });
    return [];
  }
}

/** The rate an invoice getting its number keeps; null when it has one already, or none can be read: it follows the job's tax date then. */
async function rateToKeep(shipmentId: string, companyId: string): Promise<CustomsInvoiceRate | null> {
  const now = await customsInvoiceRepository.getInvoice(shipmentId, companyId);
  if (now?.fxDate) return null;
  const { currency, rateDate, roePct } = await customsConversion(shipmentId, companyId, now);
  return rateDate ? { currency, fxDate: rateDate, roePct: String(roePct) } : null;
}

/** Jobs found by a customs invoice number at most: more only while a number is still being typed. */
export const CUSTOMS_INVOICE_JOB_LIMIT = 200;

class CustomsInvoicingService {
  async get(shipmentId: string, companyId: string): Promise<CustomsInvoicingItem> {
    const [lines, invoice] = await Promise.all([
      customsInvoiceLineRepository.listLines(shipmentId, companyId),
      customsInvoiceRepository.getInvoice(shipmentId, companyId),
    ]);
    const issuedInvoiceNumber = invoice?.issuedInvoiceNumber ?? "";
    const [alsoOn, conversion] = await Promise.all([numberAlsoOn(shipmentId, companyId, issuedInvoiceNumber), customsConversion(shipmentId, companyId, invoice)]);
    return { lines: lines.map(toItem), issuedInvoiceNumber, numberAlsoOn: alsoOn, conversion };
  }

  async addLine(shipmentId: string, companyId: string, input: CustomsInvoiceLineInput): Promise<CustomsInvoiceLineItem> {
    const values = { shipmentId, ...lineChanges(input) };
    assertCurrency(values.currency);
    await assertShipmentExists(shipmentId);
    const line = await customsInvoiceLineRepository.addLine(companyId, values);
    return toItem(line);
  }

  /** `shown`: what the page showed of the parts it sends; one that is something else by now is not written over. */
  async updateLine(
    shipmentId: string,
    lineId: string,
    companyId: string,
    input: CustomsInvoiceLineInput,
    shown: CustomsInvoiceLineShown = {},
  ): Promise<CustomsInvoiceLineItem> {
    const changes = lineChanges(input);
    const line = await customsInvoiceLineRepository.updateLine(lineId, companyId, shipmentId, changes, (now) => {
      assertCurrency(changes.currency, now.currency);
      assertAsShown(now, shown, changes);
    });
    if (!line) throw APIError.notFound("Line not found");
    return toItem(line);
  }

  async deleteLine(shipmentId: string, lineId: string, companyId: string): Promise<void> {
    const line = await customsInvoiceLineRepository.softDeleteLine(lineId, companyId, shipmentId);
    if (!line) throw APIError.notFound("Line not found");
  }

  /** The jobs whose customs invoice number holds the text (the shipments search); a word with no figure is no number. */
  async jobsWithNumber(companyId: string, q: string): Promise<string[]> {
    if (!/\d/.test(q)) return [];
    return customsInvoiceRepository.jobsWithNumber(companyId, q, CUSTOMS_INVOICE_JOB_LIMIT);
  }

  /** `shown`: the number the page showed; when it is another one by now, it is not written over. */
  async setIssuedInvoiceNumber(
    shipmentId: string,
    companyId: string,
    issuedInvoiceNumber: string,
    shown?: string,
  ): Promise<{ issuedInvoiceNumber: string; numberAlsoOn: string[] }> {
    if (!(await customsInvoiceRepository.getInvoice(shipmentId, companyId))) await assertShipmentExists(shipmentId);
    const typed = issuedInvoiceNumber.trim();
    const row = await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, typed, (now) => {
      if (shown !== undefined && now !== shown.trim() && now !== typed) {
        throw APIError.aborted("the number was changed meanwhile by someone else, so yours was not saved");
      }
    }, typed ? await rateToKeep(shipmentId, companyId) : null);
    return { issuedInvoiceNumber: row.issuedInvoiceNumber, numberAlsoOn: await numberAlsoOn(shipmentId, companyId, row.issuedInvoiceNumber) };
  }

  /** The one currency of the invoice's total. `shown`: the one the page showed; when it is another one by now, it is not written over. */
  async setCurrency(shipmentId: string, companyId: string, currency: string, shown?: string): Promise<{ currency: string }> {
    const picked = currency.trim().toUpperCase();
    assertCurrency(picked);
    await assertShipmentExists(shipmentId);
    // While none was picked the page shows the job's billing currency.
    const unpicked = await customsCurrencyOf(shipmentId, companyId, null);
    const row = await customsInvoiceRepository.setCurrency(shipmentId, companyId, picked, (now) => {
      const is = now || unpicked;
      if (shown !== undefined && is !== shown && is !== picked) throw APIError.aborted("the invoice currency was changed meanwhile by someone else, so yours was not saved");
    });
    return { currency: row.currency };
  }
}

export const customsInvoicingService = new CustomsInvoicingService();
