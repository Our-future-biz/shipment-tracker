import { round2 } from "@/lib/money";
import { formatDate } from "@/lib/date";
import type { interfaces } from "@/lib/api/client";
import type { ShipmentItem } from "@/hooks/useShipments";

// Customs invoice lines and their total, which is in one currency whatever the lines are in. Amounts are read and shown with lib/money,
// by the same rules as every other amount in the app.

export interface CustomsInvoiceLine {
  category: string;
  currency: string;
  value: number;
}

const SHIPMENT_FIELDS = [
  "jobNumber",
  "customer",
  "principalParty",
  "customerReference",
  "tradeDirection",
  "pol",
  "pod",
  "customsProcedure",
  "mrn",
  "containerNumber",
  "houseBolNumber",
] as const;

/** What of the shipment stands on its customs invoice, "" for what is empty. */
export type InvoicedShipment = Record<(typeof SHIPMENT_FIELDS)[number], string>;

const invoicedShipment = (shipment: Pick<ShipmentItem, (typeof SHIPMENT_FIELDS)[number]>): InvoicedShipment =>
  Object.fromEntries(SHIPMENT_FIELDS.map((field) => [field, shipment[field] ?? ""])) as InvoicedShipment;

// Who the invoice is for: the customer, or the principal party when there is none.
export const billTo = (s: InvoicedShipment) => s.customer || s.principalParty;

/** What the preview shows and the print puts on paper: the invoicing and the shipment as saved, nothing typed. */
export interface CustomsInvoiceDocument {
  shipment: InvoicedShipment;
  issuedNumber: string;
  /** Every line that has anything filled in, a missing value as 0. */
  lines: CustomsInvoiceLine[];
  total: CustomsTotal;
  /** How many of the lines have no value. */
  withoutValue: number;
  /** Job numbers of other shipments with the same number. */
  numberAlsoOn: string[];
}

/** A line as the total counts it: how much 1 unit of its currency is in the invoice's (1 for the same one), and what it comes to there. */
export interface ConvertedLine {
  rate: number;
  net: number;
}

export interface CustomsTotal {
  currency: string;
  /** In `currency`; null when a line can't be converted: nothing is added up without it. */
  amount: number | null;
  /** The lines in the same order; empty when the total is not known. */
  lines: ConvertedLine[];
  /** Whether a line was in another currency than the total. */
  converted: boolean;
  /** Why there is no total; "" when there is. */
  problem: string;
  /** What to know of the rate used; "" for nothing, or when none was needed. */
  warning: string;
  /** The day of the ČNB rate, when one was used. */
  rateDate: string | null;
  roePct: number;
  /** The rate stays as it was when the invoice got its number. */
  kept: boolean;
}

/** An answer of an older API, without the rates: its lines add up only when they are all in one currency. */
const noConversion = (lines: readonly CustomsInvoiceLine[]): interfaces.CustomsConversion => ({
  currency: lines[0]?.currency || "CZK", rates: [], rateDate: null, roePct: 100, kept: false, problem: "The exchange rates are not known: reload the page", warning: "",
});

/**
 * The invoice's one total, by the rules of a customer invoice (api invoicing lib/invoiceCalc): a line in another
 * currency is converted by its ČNB rate over the invoice currency's times the ROE %, rounded to cents, and the total
 * is the sum of the rounded lines. A line of 0 needs no rate.
 */
export function customsTotal(lines: readonly CustomsInvoiceLine[], conversion: interfaces.CustomsConversion | undefined): CustomsTotal {
  const { currency, rates, rateDate, roePct, kept, problem, warning } = conversion ?? noConversion(lines);
  const czkOf = (code: string) => rates.find((r) => r.currency === code)?.czk ?? null;
  const base = { currency, converted: false, problem: "", warning: "", rateDate: null, roePct, kept };
  const others = lines.filter((l) => l.currency !== currency && l.value !== 0);
  const unknown = [...new Set([...(others.length ? [currency] : []), ...others.map((l) => l.currency)])].filter((code) => czkOf(code) === null);
  if (unknown.length > 0) return { ...base, amount: null, lines: [], problem: problem || `There is no ČNB rate for ${unknown.join(" and ")}` };
  const counted = lines.map((l) => {
    if (l.currency === currency || l.value === 0) return { rate: l.currency === currency ? 1 : 0, net: round2(l.value) };
    const rate = (czkOf(l.currency)! / czkOf(currency)!) * (roePct / 100);
    return { rate: Math.round(rate * 1e6) / 1e6, net: round2(l.value * rate) };
  });
  // Rounded as they go: lines that cancel each other out come to 0, not to a float residue.
  const amount = counted.reduce((sum, l) => round2(sum + l.net), 0);
  return { ...base, amount, lines: counted, ...(others.length ? { converted: true, warning, rateDate } : {}) };
}

/** The rate as printed on a line: 3 decimals as ČNB has them, up to 6 with the ROE % in it or below 1, so the amount can be worked out again. */
export const rateText = (rate: number): string => (rate === 0 ? "—" : rate.toFixed(6).replace(/0{1,3}$/, ""));

/** How the lines were converted, for the preview, the print and the tab; "" when none was. */
export function rateNote(total: CustomsTotal): string {
  if (!total.converted || !total.rateDate) return "";
  const buffer = Math.round((total.roePct - 100) * 1000) / 1000;
  return `Items in other currencies converted at the ČNB rate of ${formatDate(total.rateDate)}${buffer ? ` ${buffer > 0 ? "+" : "−"} ${Math.abs(buffer)} %` : ""}`;
}

export function customsInvoiceDocument(
  saved: interfaces.CustomsInvoicingItem,
  shipment: Pick<ShipmentItem, (typeof SHIPMENT_FIELDS)[number]>,
): CustomsInvoiceDocument {
  const filledIn = saved.lines.filter((l) => l.category.trim() !== "" || l.value !== null);
  const lines = filledIn.map((l) => ({ category: l.category, currency: l.currency, value: Number(l.value ?? 0) }));
  return {
    shipment: invoicedShipment(shipment),
    issuedNumber: saved.issuedInvoiceNumber.trim(),
    lines,
    total: customsTotal(lines, saved.conversion),
    withoutValue: filledIn.filter((l) => l.value === null).length,
    numberAlsoOn: saved.numberAlsoOn ?? [],
  };
}

/** Whether the two put the same on paper. */
export const sameDocument = (a: CustomsInvoiceDocument, b: CustomsInvoiceDocument): boolean =>
  a.issuedNumber === b.issuedNumber &&
  JSON.stringify(a.lines) === JSON.stringify(b.lines) &&
  JSON.stringify(a.total) === JSON.stringify(b.total) &&
  SHIPMENT_FIELDS.every((field) => a.shipment[field] === b.shipment[field]);

export const alsoOnText = (jobs: string[]): string => `This number is also written on ${jobs.join(", ")}.`;

/** What is missing or odd on the invoice, to warn of before it is printed. It can be printed all the same, unless it has no total. */
export function invoiceWarnings(doc: CustomsInvoiceDocument): string[] {
  const warnings: string[] = [];
  if (!doc.issuedNumber) warnings.push("There is no Issued Invoice Number.");
  if (!billTo(doc.shipment).trim()) warnings.push("There is no customer to bill.");
  if (doc.lines.length === 0) warnings.push("There are no lines.");
  if (doc.withoutValue > 0) warnings.push(`${doc.withoutValue === 1 ? "1 line has" : `${doc.withoutValue} lines have`} no value and will be printed as 0.00.`);
  if (doc.total.problem) warnings.push(`There is no total, so it can't be printed. ${doc.total.problem}.`);
  if (doc.total.warning) warnings.push(doc.total.warning);
  if (doc.numberAlsoOn.length > 0) warnings.push(alsoOnText(doc.numberAlsoOn));
  return warnings;
}
