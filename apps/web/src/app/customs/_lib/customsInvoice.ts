import { round2 } from "@/lib/money";
import type { interfaces } from "@/lib/api/client";
import type { ShipmentItem } from "@/hooks/useShipments";

// Customs invoice lines and their totals per currency. Amounts are read and shown with lib/money,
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
  /** How many of the lines have no value. */
  withoutValue: number;
  /** Job numbers of other shipments with the same number. */
  numberAlsoOn: string[];
}

// The lines add up per currency, in the order the currencies first appear. Rounded to cents as they
// go: lines that cancel each other out come to 0, not to a float residue.
export function totalsByCurrency(lines: CustomsInvoiceLine[]): [string, number][] {
  const sums = new Map<string, number>();
  for (const l of lines) sums.set(l.currency, round2((sums.get(l.currency) ?? 0) + l.value));
  return [...sums.entries()];
}

export function customsInvoiceDocument(
  saved: interfaces.CustomsInvoicingItem,
  shipment: Pick<ShipmentItem, (typeof SHIPMENT_FIELDS)[number]>,
): CustomsInvoiceDocument {
  const filledIn = saved.lines.filter((l) => l.category.trim() !== "" || l.value !== null);
  return {
    shipment: invoicedShipment(shipment),
    issuedNumber: saved.issuedInvoiceNumber.trim(),
    lines: filledIn.map((l) => ({ category: l.category, currency: l.currency, value: Number(l.value ?? 0) })),
    withoutValue: filledIn.filter((l) => l.value === null).length,
    numberAlsoOn: saved.numberAlsoOn ?? [],
  };
}

/** Whether the two put the same on paper. */
export const sameDocument = (a: CustomsInvoiceDocument, b: CustomsInvoiceDocument): boolean =>
  a.issuedNumber === b.issuedNumber &&
  JSON.stringify(a.lines) === JSON.stringify(b.lines) &&
  SHIPMENT_FIELDS.every((field) => a.shipment[field] === b.shipment[field]);

export const alsoOnText = (jobs: string[]): string => `This number is also written on ${jobs.join(", ")}.`;

/** What is missing or odd on the invoice, to warn of before it is printed. It can be printed all the same. */
export function invoiceWarnings(doc: CustomsInvoiceDocument): string[] {
  const warnings: string[] = [];
  if (!doc.issuedNumber) warnings.push("There is no Issued Invoice Number.");
  if (!billTo(doc.shipment).trim()) warnings.push("There is no customer to bill.");
  if (doc.lines.length === 0) warnings.push("There are no lines.");
  if (doc.withoutValue > 0) warnings.push(`${doc.withoutValue === 1 ? "1 line has" : `${doc.withoutValue} lines have`} no value and will be printed as 0.00.`);
  if (doc.numberAlsoOn.length > 0) warnings.push(alsoOnText(doc.numberAlsoOn));
  return warnings;
}
