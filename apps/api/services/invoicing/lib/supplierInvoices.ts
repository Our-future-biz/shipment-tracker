import { addDays, businessDay, daysOverdue } from "../../../lib/businessDate";
import { invoiceNumberKey, isCreditNoteRow, isSameDocument } from "./invoiceLines";
import { qtyOrOne, round2 } from "./invoiceCalc";
import { nameKey } from "./supplierCosts";

/**
 * Accounts Payable's rules for a supplier invoice (Council Outlay 9, 17 Nov 2026), kept pure so they can be
 * tested on their own: how lines are matched to an invoice, its due day, its marks, and who may approve it.
 */

/** Who an invoice is from, as its lines are matched: a Customer Database supplier, a haulier, or a typed name. */
export function supplierKeyOf(line: { supplierCustomerId: string | null; haulierId: string | null; vendor: string }): string {
  if (line.supplierCustomerId) return `c:${line.supplierCustomerId.toLowerCase()}`;
  if (line.haulierId) return `h:${line.haulierId.toLowerCase()}`;
  return `n:${nameKey(line.vendor)}`;
}

/** The invoice a line belongs to: its supplier and number; null for a line with no invoice number. */
export function invoiceKeyOf(line: { invoiceNumber: string; supplierCustomerId: string | null; haulierId: string | null; vendor: string }): string | null {
  const numberKey = invoiceNumberKey(line.invoiceNumber);
  return numberKey ? `${supplierKeyOf(line)}|${numberKey}` : null;
}

export { invoiceNumberKey };

// A supplier may give its credit note the number of the invoice it credits. The two are two records, and one live
// record per supplier and number is what the unique key holds: so a credit note's key says it is one. A space never
// stands in a number's own key (invoiceNumberKey), so no invoice can have such a number.
const CREDIT_SUFFIX = " CREDIT";

/** The number key a record of this kind is kept under. */
export const recordNumberKey = (numberKey: string, kind: "invoice" | "credit_note"): string => {
  const base = baseNumberKey(numberKey);
  return kind === "credit_note" && base ? `${base}${CREDIT_SUFFIX}` : base;
};

/** The number a record is matched by: its key without the credit note's mark. */
export const baseNumberKey = (numberKey: string): string => (numberKey.endsWith(CREDIT_SUFFIX) ? numberKey.slice(0, -CREDIT_SUFFIX.length) : numberKey);

/** A line as the sync tells whether it belongs to a credit note. */
export interface KindLine {
  invoiceNumber: string;
  realAmount: string | null;
  description: string;
  postedFromLines: boolean;
}

/**
 * Whether a line not matched yet belongs to its supplier's credit note of the number: it was posted from one, or it
 * is a minus and there is a credit note of the number, or it was on a credit note before its number changed. A minus
 * posted from an invoice read line by line (a discount) is the invoice's own.
 */
export const joinsCreditNote = (line: KindLine, creditNoteOfNumber: boolean, wasOnCreditNote: boolean): boolean =>
  isCreditNoteRow(line) || (Number(line.realAmount ?? 0) < 0 && ((creditNoteOfNumber && !line.postedFromLines) || wasOnCreditNote));

/** A line an invoice number is booked on already, as a second post of the invoice is told from it. */
export interface BookedLine {
  shipmentId: string | null;
  masterJobId: string | null;
  vendor: string;
  supplierCustomerId: string | null;
  realAmount: string | null;
  description: string;
  postedFromLines: boolean;
}

/**
 * Of the lines that name the number, those of the same supplier's same document: linked to the supplier picked, or -
 * while one of the two names its supplier by text only - of the same name. Whichever way the invoice was booked first.
 */
export function sameInvoiceLines<T extends BookedLine>(lines: readonly T[], invoice: { supplierCustomerId: string | null; vendor: string; creditNote: boolean }): T[] {
  const name = nameKey(invoice.vendor);
  return lines.filter((l) => {
    const sameSupplier =
      l.supplierCustomerId && invoice.supplierCustomerId ? l.supplierCustomerId.toLowerCase() === invoice.supplierCustomerId.toLowerCase() : nameKey(l.vendor) === name;
    return sameSupplier && isSameDocument(l, invoice.creditNote);
  });
}

/**
 * Whether a line is on another invoice than the one posted: it names another number, or the same number of another
 * company of the Customer Database. A supplier named by text only may be the same one, so its line is not told apart.
 */
export function onOtherInvoice(
  line: { invoiceNumber: string; supplierCustomerId: string | null },
  invoice: { invoiceNumber: string; supplierCustomerId?: string | null },
): boolean {
  const held = invoiceNumberKey(line.invoiceNumber);
  const posted = invoiceNumberKey(invoice.invoiceNumber);
  if (!held || !posted) return false;
  return held !== posted || (!!line.supplierCustomerId && !!invoice.supplierCustomerId && line.supplierCustomerId.toLowerCase() !== invoice.supplierCustomerId.toLowerCase());
}

/** Where those lines are, as the refusal of a second post says it. */
export function bookedWhere(lines: readonly Pick<BookedLine, "shipmentId" | "masterJobId">[], onShipments: readonly string[]): string {
  const others = new Set(lines.map((l) => l.shipmentId).filter((id): id is string => !!id && !onShipments.includes(id)));
  if (others.size) return others.size === 1 ? "another job" : `${others.size} other jobs`;
  return lines.some((l) => l.masterJobId) ? "a Master Job" : "one of these jobs";
}

/** A master job's line as its siblings are matched: the master job, its supplier text and its number. */
export const masterSiblingKey = (l: { masterJobId: string; vendor: string; invoiceNumber: string }): string =>
  `${l.masterJobId}|${supplierKeyOf({ supplierCustomerId: null, haulierId: null, vendor: l.vendor })}|${invoiceNumberKey(l.invoiceNumber)}`;

/**
 * The invoices a master job's lines are on once linked to a supplier, by masterSiblingKey. A master job's line
 * names its supplier by text only: a new line of the same master job, supplier text and number joins that invoice,
 * instead of being booked as a second record by the text (one supplier bill, one row on Accounts Payable). `kind`:
 * whether the invoices or the credit notes of the numbers are asked for.
 */
export function linkedMasterSiblings<T extends { id: string; numberKey: string; supplierKey: string }>(
  lines: readonly { masterJobId: string; vendor: string; invoiceNumber: string; supplierInvoiceId: string | null }[],
  invoices: ReadonlyMap<string, T>,
  kind: "invoice" | "credit_note" = "invoice",
): Map<string, T> {
  const out = new Map<string, T>();
  for (const l of lines) {
    const h = l.supplierInvoiceId ? invoices.get(l.supplierInvoiceId) : undefined;
    if (!h || h.supplierKey.startsWith("n:") || h.numberKey !== recordNumberKey(invoiceNumberKey(l.invoiceNumber), kind)) continue;
    out.set(masterSiblingKey(l), h);
  }
  return out;
}

/** A line's amount as the invoice bills it: unit amount × quantity (none = 1). */
export const lineAmount = (amount: string | number | null, qty: string | number | null): number => round2(Number(amount ?? 0) * qtyOrOne(qty));

/** Amounts per currency, each rounded, in a stable order (largest first). */
export function sumByCurrency(items: { amount: number; currency: string }[]): { currency: string; amount: number }[] {
  const sums = new Map<string, number>();
  for (const i of items) sums.set(i.currency || "CZK", round2((sums.get(i.currency || "CZK") ?? 0) + i.amount));
  return [...sums.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.currency.localeCompare(b.currency));
}

/** How much a document's total may be under its lines by rounding alone (a total in whole crowns). */
const TOTAL_ROUNDING = 1;

/**
 * Whether the job lines bill more than the document's total without VAT: a second document of the same number was
 * posted onto the invoice, or a line is there twice. Marked, as the amount to pay may then be too low.
 */
export function linesAboveTotal(invoice: { currency: string; totalNet: string | null }, amounts: readonly { currency: string; amount: number }[]): boolean {
  if (invoice.totalNet === null) return false;
  const own = amounts.find((a) => a.currency === invoice.currency) ?? (amounts.length === 1 ? amounts[0] : undefined);
  return !!own && Math.abs(own.amount) > Math.abs(Number(invoice.totalNet)) + TOTAL_ROUNDING;
}

/** An amount to pay in one currency; `withVat`: it is the document's total with VAT, else what the job lines come to. */
export interface PayableAmount {
  currency: string;
  amount: number;
  withVat: boolean;
}

/**
 * What is owed on an invoice, per currency (owner's decision, 23 Dec 2026): the jobs bear the cost without VAT, the
 * supplier is paid the full amount. So it is the document's total with VAT in the document's currency once that is
 * known, else what its lines bill (`amounts`). Lines in more than one currency: the total stands for its own currency
 * only, and the others stay as their lines bill them. A credit note's total may be written without its minus. An
 * invoice with no amount on its lines yet owes nothing anyone could pay (NO_AMOUNT). A total below what the lines
 * bill can't be all that is owed (a second document posted under the same number): the lines stay.
 */
export function payableAmounts(
  invoice: { kind: string; currency: string; totalNet: string | null; vatAmount: string | null; totalGross: string | null },
  amounts: readonly { currency: string; amount: number }[],
): PayableAmount[] {
  const lines = amounts.map((a) => ({ ...a, withVat: false }));
  const gross =
    invoice.totalGross !== null ? Number(invoice.totalGross) : invoice.totalNet !== null && invoice.vatAmount !== null ? Number(invoice.totalNet) + Number(invoice.vatAmount) : null;
  if (!lines.length || gross === null || !Number.isFinite(gross) || gross === 0) return lines;
  const currency = invoice.currency || lines[0]!.currency;
  const own = lines.find((a) => a.currency === currency) ?? (lines.length === 1 ? lines[0]! : null);
  if (!own) return lines;
  const credit = invoice.kind === "credit_note";
  const amount = round2(credit ? -Math.abs(gross) : gross);
  // Lines that go the other way than the document are not that document's total (an invoice and its credit once kept as one).
  if (Math.sign(own.amount) !== Math.sign(amount) || Math.abs(own.amount) > Math.abs(amount) + TOTAL_ROUNDING) return lines;
  return lines.map((a) => (a === own ? { currency, amount, withVat: true } : a));
}

export type DueSource = "invoice" | "terms" | "none";

/**
 * When the invoice is due: the date on the invoice; else the day it was booked plus the supplier's payment
 * days; else not known. A credit note is never due.
 */
export function dueDayOf(
  invoice: { dueDate: string | null; receivedAt: Date | string | null; kind: string },
  paymentDays: number | null,
): { due: string | null; source: DueSource } {
  if (invoice.kind === "credit_note") return { due: null, source: "none" };
  if (invoice.dueDate) return { due: invoice.dueDate, source: "invoice" };
  if (invoice.receivedAt && paymentDays !== null && paymentDays !== undefined) {
    return { due: addDays(businessDay(new Date(invoice.receivedAt)), paymentDays), source: "terms" };
  }
  return { due: null, source: "none" };
}

// Days past the due day (0 when not overdue or not known): the one sum of lib/businessDate, which Trucking counts its haulier invoices by too.
export { daysOverdue };

/** What a supplier's record in the Customer Database says (customers _internalSupplierFacts). */
export interface SupplierFactsLike {
  dic: string;
  country: string;
  paymentDays: number | null;
  vatUnreliable: boolean;
  bankAccountPublished: boolean;
  /** When the VAT register was last asked (null: never - then "not published" only means "not known") */
  vatCheckedAt: string | null;
  bankAccountsChangedAt: string | null;
  approvalStatus: string;
  rating: number | null;
}

export type PayableMark =
  | "not_linked"
  | "vat_unreliable"
  | "account_not_published"
  | "bank_changed"
  | "supplier_pending"
  | "supplier_declined"
  | "low_rating"
  | "no_terms"
  | "same_number_other_supplier"
  | "lines_above_total";

/** A Czech VAT payer: the one the VAT register checks (ručení za DPH) apply to. */
export const isCzechVatPayer = (facts: Pick<SupplierFactsLike, "dic">) => /^CZ/i.test(facts.dic.trim());

/**
 * The VAT register said the supplier's bank account is not published: only once it was asked. A supplier never
 * checked is not known either way, and is not stopped for it (D14 stops on what the register says).
 */
const accountNotPublished = (facts: Pick<SupplierFactsLike, "dic" | "bankAccountPublished" | "vatCheckedAt">) =>
  isCzechVatPayer(facts) && !!facts.vatCheckedAt && !facts.bankAccountPublished;

const BANK_CHANGE_DAYS = 30;

/** The marks a row shows, from what the Customer Database knows of its supplier and the other invoices. */
export function marksOf(
  invoice: { supplierCustomerId: string | null; haulierId: string | null; dueDate: string | null; kind: string },
  facts: SupplierFactsLike | null,
  sameNumberElsewhere: boolean,
  now: Date,
): PayableMark[] {
  const marks: PayableMark[] = [];
  if (!invoice.supplierCustomerId && !invoice.haulierId) marks.push("not_linked");
  if (facts) {
    if (facts.vatUnreliable) marks.push("vat_unreliable");
    if (accountNotPublished(facts)) marks.push("account_not_published");
    if (facts.bankAccountsChangedAt && now.getTime() - Date.parse(facts.bankAccountsChangedAt) < BANK_CHANGE_DAYS * 86_400_000) marks.push("bank_changed");
    if (facts.approvalStatus === "pending") marks.push("supplier_pending");
    if (facts.approvalStatus === "declined") marks.push("supplier_declined");
    if (facts.rating !== null && facts.rating <= 2) marks.push("low_rating");
    if (facts.paymentDays === null && !invoice.dueDate && invoice.kind !== "credit_note") marks.push("no_terms");
  } else if (!invoice.dueDate && invoice.kind !== "credit_note") {
    marks.push("no_terms");
  }
  if (sameNumberElsewhere) marks.push("same_number_other_supplier");
  return marks;
}

// An invoice none of whose lines has a real cost owes nothing anyone could pay: the list shows "—" and the export
// 0. It is neither approved nor paid until its amount is in (User Council A1, owner's answer Q1).
const NO_AMOUNT = "This invoice has no amount yet: fill in the real cost on its job's buying line, with the invoice number";

/** Whether none of an invoice's lines has a real cost, so the invoice has no amount (the list's "—"). */
export const hasNoAmount = (lines: readonly { realAmount: string | number | null }[]) => lines.every((l) => l.realAmount === null);

/** A line of an invoice as missingAmountProblem names it: what it bills (null: no real cost yet) and where. */
export interface AmountLineLike {
  amount: number | null;
  jobNumber: string;
  category: string;
  description: string;
}

/**
 * Why the invoice can't be approved or paid for its amounts yet, or null (mock council M2): while ANY of its lines has
 * no real cost - an invoice on two lines with one amount typed was approved and paid short, and once paid the second
 * amount could no longer be typed. None with an amount: NO_AMOUNT, as before (User Council A1). Else it names the job
 * and the line still empty. The list sends it per invoice (missingAmount), so the page greys Approve and Mark paid alike.
 */
export function missingAmountProblem(lines: readonly AmountLineLike[]): string | null {
  const missing = lines.filter((l) => l.amount === null);
  if (!lines.length || missing.length === lines.length) return NO_AMOUNT;
  if (!missing.length) return null;
  const first = missing[0]!;
  const where = [first.jobNumber, first.description.trim() || first.category].filter(Boolean).join(" · ") || "one of its lines";
  const more = missing.length > 1 ? ` and ${missing.length - 1} more line${missing.length > 2 ? "s" : ""}` : "";
  return `The real cost of ${where}${more} is not in yet: fill it in on the job's buying line before this invoice is approved or paid`;
}

/**
 * Why this manager may not approve the invoice, or null (D8, D9, D13, D14). `enteredByUserId` is null for an
 * invoice gathered from lines, whose enterer is not known. Returns whether the approval is the enterer's own.
 * `noAmount`: none of its lines has a real cost (hasNoAmount). `missingAmount`: missingAmountProblem's reason (a line
 * with no real cost, mock council M2), which comes first.
 */
export function approvalProblem(input: {
  status: string;
  noAmount?: boolean;
  missingAmount?: string | null;
  linked: boolean;
  facts: SupplierFactsLike | null;
  enteredByUserId: string | null;
  approverUserId: string;
  anotherManager: boolean;
}): { problem: string | null; selfDecision: boolean } {
  if (input.status === "approved") return { problem: "This invoice is approved already", selfDecision: false };
  if (input.status === "refused") return { problem: "This invoice was refused: the corrected invoice is booked as a new one", selfDecision: false };
  if (input.missingAmount) return { problem: input.missingAmount, selfDecision: false };
  if (input.noAmount) return { problem: NO_AMOUNT, selfDecision: false };
  if (!input.linked) return { problem: "Link the supplier first: an invoice is approved only for a supplier of the Customer Database", selfDecision: false };
  if (input.facts && isCzechVatPayer(input.facts)) {
    if (input.facts.vatUnreliable) return { problem: "The supplier is an unreliable VAT payer: its invoice can't be approved", selfDecision: false };
    if (accountNotPublished(input.facts)) {
      return { problem: "The supplier's bank account is not published in the VAT register: its invoice can't be approved", selfDecision: false };
    }
  }
  const own = !!input.enteredByUserId && input.enteredByUserId === input.approverUserId;
  if (own && input.anotherManager) return { problem: "You entered this invoice: another manager approves it", selfDecision: false };
  return { problem: null, selfDecision: own };
}

/** A cost claim as the shipments service answers it (_internalCostClaims). */
export interface CostClaimLike {
  id: string;
  shipmentId: string;
  supplierInvoiceId: string | null;
  invoiceNumber: string;
  status: string;
}

/**
 * The cost claims that dispute an invoice: those tied to it, and - for claims typed before they could be - one on
 * a job of the invoice that names its number.
 */
export function claimsOf<T extends CostClaimLike>(invoice: { id: string; numberKey: string; shipmentIds: readonly string[] }, claims: readonly T[]): T[] {
  return claims.filter(
    (c) => c.supplierInvoiceId === invoice.id || (!c.supplierInvoiceId && invoice.shipmentIds.includes(c.shipmentId) && invoiceNumberKey(c.invoiceNumber) === baseNumberKey(invoice.numberKey)),
  );
}

/** Whether an open claim holds the payment (D15). */
export const holdsPayment = (claims: readonly { status: string }[]) => claims.some((c) => c.status === "open");

/**
 * Why the invoice may not be marked paid on `day`, or null (D11, D15). `noAmount`: none of its lines has a real cost;
 * `missingAmount`: missingAmountProblem's reason (any line with no real cost, mock council M2).
 */
export function paymentProblem(input: {
  status: string;
  paidOn: string | null;
  day: string;
  today: string;
  bookedOn: string | null;
  openClaim: boolean;
  noAmount?: boolean;
  missingAmount?: string | null;
}): string | null {
  if (input.status !== "approved") return "Approve the invoice first: only an approved invoice is paid";
  if (input.paidOn) return `This invoice is marked paid already (${input.paidOn})`;
  if (input.missingAmount) return input.missingAmount;
  if (input.noAmount) return NO_AMOUNT;
  if (input.openClaim) return "A claim on this invoice is open: settle or withdraw it before paying";
  if (input.day > input.today) return "The day it was paid cannot be after today";
  if (input.bookedOn && input.day < input.bookedOn) return `The day it was paid cannot be before it was booked (${input.bookedOn})`;
  return null;
}
