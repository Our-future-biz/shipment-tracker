import { addDays, businessDay, daysOverdue } from "../../../lib/businessDate";
import { chargeLabel } from "../../../lib/chargeCodes";
import { legalFormOf, nameKey } from "../../../lib/companyName";
import { invoiceNumberKey, isCreditNoteRow, isSameDocument, looseNumberKey } from "./invoiceLines";
import { qtyOrOne, round2 } from "./invoiceCalc";
import { dayText } from "./issueWarnings";

/**
 * Accounts Payable's rules for a supplier invoice (Council Outlay 9, 17 Nov 2026), kept pure so they can be
 * tested on their own: how lines are matched to an invoice, its due day, its marks, and who may approve it.
 */

/** Who a line says its invoice is from. `ownerId`: its job (or master job), which tells lines naming nobody apart. */
export interface SupplierOfLine {
  supplierCustomerId: string | null;
  haulierId: string | null;
  vendor: string;
  ownerId?: string | null;
}

/**
 * Who an invoice is from, as its lines are matched: a Customer Database supplier, a haulier, or a typed name. With no
 * name at all nothing says that two jobs mean one supplier: the lines of one job are one invoice, another job's another.
 */
export function supplierKeyOf(line: SupplierOfLine): string {
  if (line.supplierCustomerId) return `c:${line.supplierCustomerId.toLowerCase()}`;
  if (line.haulierId) return `h:${line.haulierId.toLowerCase()}`;
  const name = nameKey(line.vendor);
  return !name && line.ownerId ? `n:?${line.ownerId.toLowerCase()}` : `n:${name}`;
}

/** Two names written with different legal forms ("Jeřáb s.r.o.", "Jeřáb a.s."): two companies. One without a form may be either. */
export function otherLegalForm(a: string, b: string): boolean {
  const [x, y] = [legalFormOf(a), legalFormOf(b)];
  return !!x && !!y && x !== y;
}

/** The key of a typed supplier told from another of the same name by its legal form; "" when the name says none. */
function formKeyOf(line: SupplierOfLine): string {
  const key = supplierKeyOf(line);
  const form = key.startsWith("n:") && nameKey(line.vendor) ? legalFormOf(line.vendor) : "";
  return form ? `${key}~${form}` : "";
}

/** The keys a line's invoice may be kept under. */
export const supplierKeysOf = (line: SupplierOfLine): string[] => [supplierKeyOf(line), formKeyOf(line)].filter(Boolean);

/**
 * The key a line's invoice is kept under, given the invoices of its number (`vendorOf` answers the name on the one of
 * a key): the plain one, unless the invoice there is of a company of another legal form.
 */
export function recordSupplierKey(line: SupplierOfLine, vendorOf: (key: string) => string | undefined): string {
  const key = supplierKeyOf(line);
  const formKey = formKeyOf(line);
  if (!formKey) return key;
  const held = vendorOf(key);
  if (held === undefined) return vendorOf(formKey) === undefined ? key : formKey;
  return otherLegalForm(held, line.vendor) ? formKey : key;
}

/** Whether a line's supplier is still that of the invoice it is on. An invoice of no name keeps its nameless lines: one from before jobs told them apart, or a document read onto several jobs. */
export function staysWithSupplier(invoice: { supplierKey: string; vendor: string }, line: SupplierOfLine): boolean {
  const key = supplierKeyOf(line);
  if (key.startsWith("n:?") && (invoice.supplierKey === "n:" || invoice.supplierKey.startsWith("n:?"))) return true;
  if (invoice.supplierKey === formKeyOf(line)) return true;
  return invoice.supplierKey === key && !(key.startsWith("n:") && otherLegalForm(invoice.vendor, line.vendor));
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
 * may name its supplier by text only: a new such line of the same master job, supplier text and number joins that invoice,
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
  // Amounts of two currencies are never compared as numbers.
  const own = amounts.find((a) => a.currency === (invoice.currency || a.currency));
  return !!own && Math.abs(own.amount) > Math.abs(Number(invoice.totalNet)) + TOTAL_ROUNDING;
}

/** The amount to pay on an invoice; `withVat`: it is the document's total with VAT, else what the job lines come to. */
export interface PayableAmount {
  currency: string;
  amount: number;
  withVat: boolean;
  /** Its lines in several currencies turned into one at the ČNB rate, until the document's own total is entered: shown, never paid */
  estimated?: boolean;
}

/** What to pay per currency; a sum with an estimate in it is marked as one. */
export function sumPayable(amounts: readonly PayableAmount[]): { currency: string; amount: number; estimated?: boolean }[] {
  const estimated = new Set(amounts.filter((a) => a.estimated).map((a) => a.currency));
  return sumByCurrency([...amounts]).map((sum) => (estimated.has(sum.currency) ? { ...sum, estimated: true } : sum));
}

type DocumentTotals = { kind: string; currency: string; totalNet: string | null; vatAmount: string | null; totalGross: string | null };
type LineAmount = { currency: string; amount: number };

/** The document's total with VAT, a credit note's always a minus; null while it is not known (0 is none). */
function documentTotal(invoice: DocumentTotals): number | null {
  const gross =
    invoice.totalGross !== null ? Number(invoice.totalGross) : invoice.totalNet !== null && invoice.vatAmount !== null ? Number(invoice.totalNet) + Number(invoice.vatAmount) : null;
  if (gross === null || !Number.isFinite(gross) || gross === 0) return null;
  return round2(invoice.kind === "credit_note" ? -Math.abs(gross) : gross);
}

/** What the lines bill, a credit note's as a minus; a currency whose lines cancel out counts only when there is no other. */
function billedAmounts(kind: string, amounts: readonly LineAmount[]): LineAmount[] {
  const billed = amounts.filter((a) => a.amount !== 0);
  return (billed.length ? billed : amounts.slice(0, 1)).map((a) => ({ currency: a.currency, amount: kind === "credit_note" && a.amount > 0 ? -a.amount : a.amount }));
}

/** Whether the total can't be what these lines come to: it goes the other way, or is below those of its own currency alone. */
const belowItsLines = (total: number, own: LineAmount): boolean => Math.sign(own.amount) !== Math.sign(total) || Math.abs(own.amount) > Math.abs(total) + TOTAL_ROUNDING;

/**
 * Why an invoice whose lines are in several currencies can't be approved or paid yet, or null (owner's decision, 30 Dec
 * 2026): an invoice is owed in ONE currency, the one its supplier printed, so its total with VAT and its currency have
 * to be entered. A total its own currency's lines come to by themselves, or exceed, is no total of all of them: the
 * others would never be paid. Compared without VAT where that total is known - and not when some lines are a minus,
 * which may well bring it below.
 */
export function mixedCurrencyProblem(invoice: DocumentTotals, amounts: readonly LineAmount[]): string | null {
  const lines = billedAmounts(invoice.kind, amounts);
  if (lines.length < 2) return null;
  const total = documentTotal(invoice);
  const enter = "enter the total with VAT and the currency printed on the supplier's document (Edit details…): that one amount is what is paid";
  if (total === null || !invoice.currency) return `Its lines are in ${lines.map((l) => l.currency).sort().join(" and ")}: ${enter}`;
  const own = lines.find((l) => l.currency === invoice.currency);
  const oneWay = lines.every((l) => Math.sign(l.amount) === Math.sign(lines[0]!.amount));
  if (!oneWay || !own) return null;
  if (belowItsLines(total, own)) return `Its total of ${total.toFixed(2)} ${invoice.currency} is less than its ${own.currency} lines alone come to: ${enter}`;
  const net = Math.abs(Number(invoice.totalNet));
  const others = lines.filter((l) => l !== own).map((l) => l.currency).sort().join(" and ");
  if (round2(net || Math.abs(total)) <= round2(Math.abs(own.amount))) return `Its total covers only its ${own.currency} lines, not those in ${others}: correct the job's lines, or ${enter}`;
  return null;
}

/**
 * What is owed on an invoice: one amount in one currency, or none while no line has one (owner's decisions, 23 and 30 Dec
 * 2026). The jobs bear the cost without VAT, the supplier is paid the full amount: the document's total with VAT in the
 * document's currency once that is known, else what its lines bill (`amounts`). A credit note is always a minus, its
 * total or its lines written with one or without (creditNoteProblem stops one whose lines add to the jobs' costs). An
 * invoice with no amount on its lines yet owes nothing anyone could pay (NO_AMOUNT). A total below what lines of its own
 * currency bill can't be all that is owed (a second document posted under the same number): the lines stay. Lines all in
 * one other currency are never compared with the total: it is what is owed, in the document's currency.
 * Lines in several currencies are never two amounts to pay: until the document's total stands for them
 * (mixedCurrencyProblem) they are shown as an estimate at `rates` (CZK per 1 unit), and as nothing without those.
 */
export function payableAmounts(invoice: DocumentTotals, amounts: readonly LineAmount[], rates?: ReadonlyMap<string, number> | null): PayableAmount[] {
  const lines = billedAmounts(invoice.kind, amounts);
  if (!lines.length) return [];
  const total = documentTotal(invoice);
  if (lines.length > 1) {
    if (total !== null && !mixedCurrencyProblem(invoice, amounts)) return [{ currency: invoice.currency, amount: total, withVat: true }];
    const currency = invoice.currency || "CZK";
    const czkOf = (code: string) => (code === "CZK" ? 1 : (rates?.get(code) ?? null));
    const [to, from] = [czkOf(currency), lines.map((l) => czkOf(l.currency))];
    if (to === null || from.some((r) => r === null)) return [];
    return [{ currency, amount: round2(lines.reduce((sum, l, i) => sum + (l.currency === currency ? l.amount : (l.amount * from[i]!) / to), 0)), withVat: false, estimated: true }];
  }
  const own = lines[0]!;
  const asBilled = [{ ...own, withVat: false }];
  if (total === null) return asBilled;
  const currency = invoice.currency || own.currency;
  if (own.currency === currency && belowItsLines(total, own)) return asBilled;
  return [{ currency, amount: total, withVat: true }];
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
  | "same_invoice_typed"
  | "lines_above_total"
  | "due_before_issue"
  | "issue_in_future"
  | "totals_differ"
  | "credit_adds_cost";

/** A Czech VAT payer: the one the VAT register checks (ručení za DPH) apply to. */
export const isCzechVatPayer = (facts: Pick<SupplierFactsLike, "dic">) => /^CZ/i.test(facts.dic.trim());

/**
 * The VAT register said the supplier's bank account is not published: only once it was asked. A supplier never
 * checked is not known either way, and is not stopped for it (D14 stops on what the register says).
 */
const accountNotPublished = (facts: Pick<SupplierFactsLike, "dic" | "bankAccountPublished" | "vatCheckedAt">) =>
  isCzechVatPayer(facts) && !!facts.vatCheckedAt && !facts.bankAccountPublished;

/**
 * Why the VAT register's checks stop the invoice's approval and its payment, or "" (D14; owner's decision, 23 Dec 2026:
 * a supplier that became unreliable after the approval is not paid either; 24 Dec 2026: nor one whose bank account
 * left the register). Only a Czech VAT payer's: the company would
 * be liable for its VAT. One text for the page and the refusals.
 */
export function vatStopOf(facts: Pick<SupplierFactsLike, "dic" | "vatUnreliable" | "bankAccountPublished" | "vatCheckedAt"> | null): string {
  if (!facts || !isCzechVatPayer(facts)) return "";
  if (facts.vatUnreliable) return "The supplier is an unreliable VAT payer: its invoice can't be approved or paid";
  if (accountNotPublished(facts)) return "The supplier's bank account is not published in the VAT register: its invoice can't be approved or paid";
  return "";
}

const BANK_CHANGE_DAYS = 30;

/** Another live invoice of the same number, as sameNumberOf looks at it. */
export interface SameNumberInvoice {
  id: string;
  supplierKey: string;
  vendor: string;
}

/**
 * Whether the invoice's number is used by another supplier's too (maybe one invoice booked twice), or by its own
 * supplier's once linked and once under a typed name ("typed": linking the typed one makes them one).
 */
export function sameNumberOf(invoice: SameNumberInvoice, supplierName: string, others: readonly SameNumberInvoice[]): false | "other" | "typed" {
  const rest = others.filter((o) => o.id !== invoice.id && o.supplierKey !== invoice.supplierKey);
  if (!rest.length) return false;
  const typed = (i: SameNumberInvoice) => i.supplierKey.startsWith("n:");
  const names = [invoice.vendor, supplierName].filter((n) => !!nameKey(n));
  const own = rest.some((o) => typed(o) !== typed(invoice) && names.some((n) => nameKey(n) === nameKey(o.vendor) && !otherLegalForm(n, o.vendor)));
  return own ? "typed" : "other";
}

/** The marks a row shows, from what the Customer Database knows of its supplier (`factsRead` false: it could not be asked) and the other invoices. */
export function marksOf(
  invoice: { supplierCustomerId: string | null; haulierId: string | null; dueDate: string | null; kind: string },
  facts: SupplierFactsLike | null,
  sameNumber: false | "other" | "typed",
  now: Date,
  factsRead = true,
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
  } else if (!invoice.dueDate && invoice.kind !== "credit_note" && (factsRead || marks.includes("not_linked"))) {
    marks.push("no_terms");
  }
  if (sameNumber) marks.push(sameNumber === "typed" ? "same_invoice_typed" : "same_number_other_supplier");
  return marks;
}

/** The marks for what the document's own dates, totals and kind say, a slip in typing or reading them; nothing is refused for one but credit_adds_cost. */
export function detailMarksOf(
  invoice: { kind: string; issueDate: string | null; dueDate: string | null; currency: string; totalNet: string | null; vatAmount: string | null; totalGross: string | null },
  amounts: readonly { currency: string; amount: number }[],
  today: string,
): PayableMark[] {
  const marks: PayableMark[] = [];
  if (linesAboveTotal(invoice, amounts)) marks.push("lines_above_total");
  if (invoice.issueDate && invoice.dueDate && invoice.dueDate < invoice.issueDate) marks.push("due_before_issue");
  if (invoice.issueDate && invoice.issueDate > today) marks.push("issue_in_future");
  if (invoice.totalNet !== null && invoice.vatAmount !== null && invoice.totalGross !== null) {
    const [net, vat, gross] = [Number(invoice.totalNet), Number(invoice.vatAmount), Number(invoice.totalGross)];
    // A credit note's totals may be written with their minus or without.
    if (Math.abs(net + vat - gross) > TOTAL_ROUNDING && Math.abs(Math.abs(net + vat) - Math.abs(gross)) > TOTAL_ROUNDING) marks.push("totals_differ");
  }
  if (creditNoteProblem(invoice.kind, amounts)) marks.push("credit_adds_cost");
  return marks;
}

/** Why a credit note can't be approved or paid for its lines, or null: they add to the jobs' costs instead of lowering them. */
export const creditNoteProblem = (kind: string, amounts: readonly { amount: number }[]): string | null =>
  kind === "credit_note" && amounts.some((a) => a.amount > 0)
    ? "This is a credit note, but its lines add to the jobs' costs: type their real cost with a minus before it is approved or paid"
    : null;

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
  const where = [first.jobNumber, first.description.trim() || chargeLabel(first.category)].filter(Boolean).join(" · ") || "one of its lines";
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
  /** Linked to a company the Customer Database no longer has */
  supplierGone?: boolean;
  facts: SupplierFactsLike | null;
  enteredByUserId: string | null;
  approverUserId: string;
  anotherManager: boolean;
}): { problem: string | null; selfDecision: boolean } {
  if (input.status === "approved") return { problem: "This invoice is approved already", selfDecision: false };
  if (input.status === "refused") return { problem: "This invoice was refused: the corrected invoice is booked as a new one", selfDecision: false };
  if (input.missingAmount) return { problem: input.missingAmount, selfDecision: false };
  if (input.noAmount) return { problem: NO_AMOUNT, selfDecision: false };
  if (input.supplierGone) return { problem: SUPPLIER_GONE, selfDecision: false };
  if (!input.linked) return { problem: "Link the supplier first: an invoice is approved only for a supplier of the Customer Database", selfDecision: false };
  const vatStop = vatStopOf(input.facts);
  if (vatStop) return { problem: vatStop, selfDecision: false };
  const own = !!input.enteredByUserId && input.enteredByUserId === input.approverUserId;
  if (own && input.anotherManager) return { problem: "You entered this invoice: another manager approves it", selfDecision: false };
  return { problem: null, selfDecision: own };
}

const SUPPLIER_GONE = "The supplier was deleted from the Customer Database: link the invoice to another company first";
// An approved invoice is linked to another company only once its approval is taken back.
const SUPPLIER_GONE_APPROVED = "The supplier was deleted from the Customer Database: take back the approval, then link the invoice to another company";

/** A cost claim as the shipments service answers it (_internalCostClaims). */
export interface CostClaimLike {
  id: string;
  shipmentId: string;
  supplierInvoiceId: string | null;
  invoiceNumber: string;
  status: string;
  /** When it was raised (ISO) */
  createdAt?: string;
}

/** A number an invoice had until it was corrected, or its record merged into another, at `until` (ISO). */
export interface EarlierNumber {
  number: string;
  until: string;
}

/**
 * The cost claims that dispute an invoice: those tied to it, and - for claims typed before they could be - one on
 * a job of the invoice (a master job's: any of its shipments) that names its number, however it is punctuated.
 * `earlierNumbers`: the numbers it had before they were corrected - a claim raised by one of them while it had it still
 * disputes it; one raised later is about the invoice that has that number now.
 */
export function claimsOf<T extends CostClaimLike>(invoice: { id: string; numberKey: string; shipmentIds: readonly string[]; earlierNumbers?: readonly EarlierNumber[] }, claims: readonly T[]): T[] {
  const own = looseNumberKey(baseNumberKey(invoice.numberKey));
  const names = (c: CostClaimLike) => {
    const typed = looseNumberKey(c.invoiceNumber);
    if (!typed) return false;
    return typed === own || (invoice.earlierNumbers ?? []).some((e) => looseNumberKey(e.number) === typed && (!c.createdAt || Date.parse(c.createdAt) <= Date.parse(e.until)));
  };
  return claims.filter((c) => c.supplierInvoiceId === invoice.id || (!c.supplierInvoiceId && invoice.shipmentIds.includes(c.shipmentId) && names(c)));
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
  /** vatStopOf's reason: a supplier the register warns of is not paid, whenever it was approved */
  vatStop?: string;
  /** Linked to a company the Customer Database no longer has: its VAT checks can't be asked, as for an approval */
  supplierGone?: boolean;
}): string | null {
  if (input.status !== "approved") return "Approve the invoice first: only an approved invoice is paid";
  if (input.paidOn) return `This invoice is marked paid already (${dayText(input.paidOn)})`;
  if (input.supplierGone) return SUPPLIER_GONE_APPROVED;
  if (input.vatStop) return input.vatStop;
  if (input.missingAmount) return input.missingAmount;
  if (input.noAmount) return NO_AMOUNT;
  if (input.openClaim) return "A claim on this invoice is open: settle or withdraw it before paying";
  if (input.day > input.today) return "The day it was paid cannot be after today";
  if (input.bookedOn && input.day < input.bookedOn) return `The day it was paid cannot be before it was booked (${dayText(input.bookedOn)})`;
  return null;
}
