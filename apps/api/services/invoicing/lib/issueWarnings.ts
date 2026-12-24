import { VAT_CODE_INFO, effectiveVatCode, isVatCode, outsideEuVat, termDays, type VatCode, type VatCustomer } from "./invoiceCalc";

// What the clerk should know about the customer before issuing (user council B6, 20 Nov 2026). Warnings
// only, never a block, as the bank-account one: a customer who is no VAT payer has no DIČ, a Prospect may
// be billed for a first job. The job's own Credit Check is left out: every new job starts Red until someone sets
// it, so it would show on almost every invoice; overdue invoices and the credit limit come from the customer's
// credit warning instead.

export interface IssueCustomerFacts {
  dic: string;
  country: string;
  /** The Customer Database status: Active, Prospect or Inactive. */
  status: string;
}

/**
 * The customer's warnings: no DIČ (only for a customer in the EU or of a country not known - outside the
 * EU there is none to have), and still a Prospect.
 */
export function customerIssueWarnings(customer: IssueCustomerFacts | null): string[] {
  const warnings: string[] = [];
  if (customer) {
    if (!customer.dic.trim() && !outsideEuVat(customer.country)) warnings.push("The customer has no DIČ in the Customer Database");
    if (customer.status === "Prospect") warnings.push("The customer is still a Prospect");
  }
  return warnings;
}

/**
 * The hint when the job has no Customer Reference (mock council R2, B17 kept as built): the invoice prints "Your ref."
 * from the Customer Reference only - the Personal Reference stays internal - so a PO typed there would be lost from
 * the invoice without a word. Never a block; null when there is a reference.
 */
export function customerReferenceHint(customerReference: string | null | undefined): string | null {
  if ((customerReference ?? "").trim()) return null;
  return "The job has no Customer Reference: the invoice prints no \"Your ref.\" (the Personal Reference stays internal). If the customer gave an order number, type it in the job's Customer Reference first";
}

/** A line of the invoice as the duty warning reads it: its charge code and its printed text. */
export interface DutyLineFacts {
  category: string;
  description: string;
}

// A duty or import VAT line: the duty-advancement charge, or a text naming the duty ("duty", "duties", Czech "clo",
// "cla", "celní poplatek") or the import VAT ("import VAT", "DPH z dovozu", "DPH při dovozu"), with or without the
// Czech accents. Not a bare "VAT" or "DPH": every invoice line's VAT is named so, and a freight line "incl. VAT" is no
// duty (system-21 mock council review). Nor "duty-free" (a duty-free storage).
const DUTY_TEXT = /\b(duty(?![-\s]?free\b)|duties|clo|cla|import\s+vat|dph\s+(z|p[rř]i)\s+dovozu|celn[ií]\s+poplat(ek|ky))\b/i;
const isDutyLine = (l: DutyLineFacts) => l.category === "duty_advancement" || DUTY_TEXT.test(l.description);

/**
 * The warning when the job's approved Import Instructions say we pay the duty and VAT and invoice them to the
 * customer, and the invoice has no duty or VAT line (mock council R3: the Customs tab shows it, Billing has to see
 * it too). Never a block - the duty may be billed on an invoice of its own; null otherwise.
 */
export function dutyVatWarning(dutyPaidBy: string, lines: readonly DutyLineFacts[]): string | null {
  if (dutyPaidBy !== "us" || lines.some(isDutyLine)) return null;
  return "The Import Instructions say we pay the duty and VAT and invoice them to the customer, but this invoice has no duty or VAT line";
}

/** "2026-12-22" -> "22.12.2026", as every date in the app reads. */
export const dayText = (iso: string): string => iso.split("-").reverse().join(".");

const quoted = (names: readonly string[]) => names.map((n) => `"${n}"`).join(", ");

/** The warning when the DUZP is still to come (a CZK invoice needs no rate of that day, so nothing else holds it). */
export function futureDuzpWarning(duzp: string, today: string): string | null {
  return duzp > today ? `The DUZP ${dayText(duzp)} is in the future: check that the service is supplied that day` : null;
}

/** The warning when the customer's payment terms name no number of days: the due date is then the default's. */
export function termsWarning(paymentTerms: string | null | undefined, defaultDays: number): string | null {
  const terms = (paymentTerms ?? "").trim();
  if (!terms || termDays(terms) !== null) return null;
  return `The customer's payment terms "${terms}" are not a number of days: the due date is counted with our default, ${defaultDays} days`;
}

/** The warning when the job is billed in a currency the Customer Database does not give the invoiced customer. */
export function currencyWarning(currency: string, customer: { currency: string; secondaryCurrencies: readonly string[] } | null): string | null {
  if (!customer?.currency) return null;
  const known = [customer.currency, ...customer.secondaryCurrencies];
  return known.includes(currency) ? null : `${currency} is not a currency of this customer (${known.join(", ")} in the Customer Database)`;
}

/**
 * The VAT code a line was given by hand, when it no longer fits the customer or the job it is on (picked before either
 * changed): not where the hand is right as a rule - 21 % on a domestic charge of an import or export job, a disbursement.
 */
export function handVatWarning(
  lines: readonly { description: string; chosen: string | null | undefined }[],
  job: { tradeDirection: string; vatPayer: boolean; customer: VatCustomer | null },
): string | null {
  const byDefault: VatCode = effectiveVatCode(null, job.tradeDirection, job.vatPayer, job.customer);
  if (byDefault === "NP") return null;
  const odd = lines.filter(({ chosen }) => isVatCode(chosen) && chosen !== "NP" && chosen !== byDefault && chosen !== "OUT" && !(chosen === "S21" && byDefault === "Z69"));
  if (!odd.length) return null;
  const rates = [...new Set(odd.map((l) => VAT_CODE_INFO[l.chosen as VatCode].label))].join(", ");
  return `VAT rate set by hand on ${quoted(odd.map((l) => l.description))} (${rates}): for this customer and job it would be ${VAT_CODE_INFO[byDefault].label}`;
}

/** The warning when ticked lines come to 0.00 in the invoice currency: they are not on the invoice. */
export function zeroLinesWarning(descriptions: readonly string[], currency: string): string | null {
  if (!descriptions.length) return null;
  const one = descriptions.length === 1;
  return `${quoted(descriptions)} ${one ? "comes" : "come"} to 0.00 ${currency} and ${one ? "is" : "are"} left out of the invoice: change the price or the currency, or delete the ${one ? "line" : "lines"}`;
}

/** The warning when texts to print have characters the PDF's font does not have, saying which texts. */
export function unprintableWarning(parts: readonly { where: string; characters: string }[]): string | null {
  const bad = parts.filter((p) => p.characters);
  if (!bad.length) return null;
  return `The invoice can't print some characters, an empty box stands for each: ${bad.map((p) => `${p.characters} (${p.where})`).join(", ")}`;
}
