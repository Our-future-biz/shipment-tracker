import { addDays } from "../../../lib/businessDate";
import { normaliseBankAccount } from "../../../lib/bankAccount";
import { invoiceNumberIn, sameSymbol } from "./bankMatch";
import { round2 } from "./invoiceCalc";

// Which haulier invoices a bank statement's money out paid (Owl Council 4, step 8: payments read back). Pure, and only
// a proposal: a manager confirms, and Trucking notes the payment on its invoices (it keeps what is paid, not we).
// A haulier's invoice is recognised by its number in the message, by its number's digits as the variable symbol (as
// Czech payments carry them), or by the haulier's account. Same currency only, never one issued after the payment.

/** A haulier's document as Trucking hands it over (its BankPayableDocument). */
export interface PayableDocument {
  id: string;
  invoiceNumber: string;
  haulierCustomerId: string;
  haulierName: string;
  creditNote: boolean;
  issueDate: string;
  dueDate: string | null;
  /** Positive, a credit note's too */
  totalGross: number;
  currency: string;
  bankAccount: string;
  state: "to_pay" | "not_approved" | "by_hand" | "noted";
  paidOn: string | null;
  paidBy: string;
  bankEntryId: string | null;
  version: number;
}

export interface OutgoingEntry {
  id: string;
  amount: number;
  currency: string;
  /** The day it was booked, else its value day */
  day: string | null;
  variableSymbol: string;
  endToEndId: string;
  message: string;
  counterpartyName: string;
  counterpartyAccount: string;
}

export interface HaulierCandidate {
  doc: PayableDocument;
  reasons: string[];
  score: number;
}

/**
 * noted: Trucking has it as the payment of `noted`; waiting: it seems to pay haulier invoices, a manager confirms;
 * by_hand: what it seems to pay was noted as paid by hand already; none: nothing of a haulier's.
 */
export type HaulierPaymentState = "noted" | "waiting" | "by_hand" | "none";

export interface HaulierMatch {
  state: HaulierPaymentState;
  candidates: HaulierCandidate[];
  /** The candidates that add up to the payment best: ticked on the screen, for the manager to check */
  suggested: string[];
  /** Named in the payment, but Trucking never approved them: nothing should have been paid on them yet */
  notApproved: PayableDocument[];
  byHand: PayableDocument[];
  noted: PayableDocument[];
}

export const REASON_NUMBER = "Invoice number in the payment";
export const REASON_SYMBOL = "Variable symbol";
export const REASON_AMOUNT = "Exact amount";
export const REASON_ACCOUNT = "The haulier's account";
export const REASON_NAME = "The haulier's name";
export const REASON_CREDIT = "Credit note not settled yet";

/** A payment noted by hand is the entry's only when its day is this near to the day booked. */
export const BY_HAND_DAYS = 10;
/** A variable symbol shorter than this names an invoice only when the account, the name or the amount agrees. */
const SURE_SYMBOL_DIGITS = 6;
const CANDIDATE_LIMIT = 100;

const cents = (n: number) => Math.round(n * 100);
const net = (docs: readonly PayableDocument[]) => docs.reduce((sum, d) => sum + (d.creditNote ? -cents(d.totalGross) : cents(d.totalGross)), 0);

/** The variable symbol a payment of this invoice carries: its number's digits, the last ten of a longer one. */
export const symbolOf = (invoiceNumber: string): string => invoiceNumber.replace(/\D/g, "").slice(-10);

const LEGAL = /\b(s\s?r\s?o|spol|a\s?s|v\s?o\s?s|k\s?s|gmbh|sp\s?z\s?o\s?o|ltd|llc|inc)\b/g;
/** A company's name to compare: no accents, case, punctuation or legal form; "" when too little is left of it. */
export function plainName(name: string): string {
  const plain = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(LEGAL, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length < 3 ? "" : plain;
}

/** Trucking's documents made ready once, so a statement of thousands of entries is matched quickly. */
export interface PreparedDocuments {
  noted: Map<string, PayableDocument[]>;
  rest: { doc: PayableDocument; symbol: string; account: string | null; name: string }[];
}

export function prepareDocuments(docs: readonly PayableDocument[]): PreparedDocuments {
  const noted = new Map<string, PayableDocument[]>();
  const rest: PreparedDocuments["rest"] = [];
  for (const doc of docs) {
    if (doc.state === "noted") {
      if (doc.bankEntryId) noted.set(doc.bankEntryId, [...(noted.get(doc.bankEntryId) ?? []), doc]);
    } else rest.push({ doc, symbol: symbolOf(doc.invoiceNumber), account: normaliseBankAccount(doc.bankAccount), name: plainName(doc.haulierName) });
  }
  return { noted, rest };
}

const NOTHING: HaulierMatch = { state: "none", candidates: [], suggested: [], notApproved: [], byHand: [], noted: [] };

/** The payment's documents: those that add up to it, named ones first; those named when nothing adds up. */
function suggest(amount: number, candidates: readonly HaulierCandidate[], named: ReadonlySet<string>): string[] {
  const want = cents(amount);
  const ids = (docs: readonly PayableDocument[]) => docs.map((d) => d.id);
  const all = candidates.map((c) => c.doc);
  const namedDocs = all.filter((d) => named.has(d.id));
  const credits = all.filter((d) => d.creditNote && !named.has(d.id));
  if (namedDocs.length && net(namedDocs) === want) return ids(namedDocs);
  if (namedDocs.length && credits.length && net([...namedDocs, ...credits]) === want) return ids([...namedDocs, ...credits]);
  if (!namedDocs.length) {
    const exact = all.filter((d) => !d.creditNote && cents(d.totalGross) === want);
    if (exact.length) return exact.length === 1 ? ids(exact) : [];
    if (net(all) === want) return ids(all);
  }
  return ids(namedDocs);
}

/** What one entry of money out is, against Trucking's documents as they are now. */
export function matchOutgoing(entry: OutgoingEntry, docs: PreparedDocuments): HaulierMatch {
  const noted = docs.noted.get(entry.id);
  if (noted?.length) return { ...NOTHING, state: "noted", noted };
  const texts = [entry.message, entry.endToEndId].filter(Boolean);
  const account = normaliseBankAccount(entry.counterpartyAccount);
  const payee = plainName(entry.counterpartyName);
  const candidates: HaulierCandidate[] = [];
  const named = new Set<string>();
  // Not approved, or noted by hand: those the payment names, and those only its payee and amount point at.
  const others: { doc: PayableDocument; isNamed: boolean }[] = [];
  const hauliers = new Set<string>();
  for (const { doc, symbol, account: docAccount, name } of docs.rest) {
    if (doc.currency !== entry.currency) continue;
    if (entry.day && doc.issueDate > entry.day) continue;
    const sameAccount = !!account && account === docAccount;
    const sameName = !!payee && payee === name;
    const exact = cents(doc.totalGross) === cents(entry.amount) && !doc.creditNote;
    const bySymbol = !!entry.variableSymbol && sameSymbol(entry.variableSymbol, symbol) && (symbol.replace(/^0+/, "").length >= SURE_SYMBOL_DIGITS || sameAccount || sameName || exact);
    const byNumber = invoiceNumberIn(doc.invoiceNumber, texts);
    const isNamed = byNumber || bySymbol;
    const samePayee = sameAccount || sameName;
    if (!isNamed && !samePayee) continue;
    if (doc.state === "by_hand") {
      const near = !entry.day || (!!doc.paidOn && doc.paidOn >= addDays(entry.day, -BY_HAND_DAYS) && doc.paidOn <= addDays(entry.day, BY_HAND_DAYS));
      if (near && (isNamed || exact)) others.push({ doc, isNamed });
      continue;
    }
    if (doc.state === "not_approved") {
      if (isNamed || (samePayee && exact)) others.push({ doc, isNamed });
      continue;
    }
    if (isNamed) named.add(doc.id);
    if (!doc.creditNote) hauliers.add(doc.haulierCustomerId);
    candidates.push({
      doc,
      reasons: [
        ...(byNumber ? [REASON_NUMBER] : []),
        ...(bySymbol ? [`${REASON_SYMBOL} ${entry.variableSymbol.replace(/^0+/, "")}`] : []),
        ...(exact ? [REASON_AMOUNT] : []),
        ...(sameAccount ? [REASON_ACCOUNT] : sameName ? [REASON_NAME] : []),
      ],
      score: (byNumber ? 8 : 0) + (bySymbol ? 4 : 0) + (exact ? 2 : 0) + (samePayee ? 1 : 0),
    });
  }
  // A credit note of a haulier paid here may have been taken off the payment, also when nothing in it says so.
  const known = new Set(candidates.map((c) => c.doc.id));
  for (const { doc } of docs.rest) {
    if (!doc.creditNote || doc.state !== "to_pay" || known.has(doc.id) || doc.currency !== entry.currency || !hauliers.has(doc.haulierCustomerId)) continue;
    if (entry.day && doc.issueDate > entry.day) continue;
    candidates.push({ doc, reasons: [REASON_CREDIT], score: 0 });
  }
  candidates.sort((a, b) => b.score - a.score || (a.doc.dueDate ?? "9999").localeCompare(b.doc.dueDate ?? "9999") || a.doc.invoiceNumber.localeCompare(b.doc.invoiceNumber));
  // Credit notes alone were never paid by us.
  const payable = candidates.some((c) => !c.doc.creditNote) ? candidates.slice(0, CANDIDATE_LIMIT) : [];
  // What the payment names decides; the payee and the amount only when it names nothing, and then an invoice to pay goes
  // first: a haulier has many invoices of one amount, and those are not all "paid before approval" or "noted by hand".
  const anyNamed = named.size > 0 || others.some((o) => o.isNamed);
  const exactToPay = payable.some((c) => c.reasons.includes(REASON_AMOUNT));
  const said = others.filter((o) => (anyNamed ? o.isNamed : !exactToPay)).map((o) => o.doc);
  const byHand = said.filter((d) => d.state === "by_hand");
  const notApproved = said.filter((d) => d.state === "not_approved" && (anyNamed || !byHand.length));
  const sure = anyNamed ? named.size > 0 : exactToPay;
  // Noted by hand already: the haulier's other invoices on the same account are not this payment's.
  if (byHand.length && !sure && !notApproved.length) return { ...NOTHING, state: "by_hand", byHand };
  if (!payable.length && !notApproved.length) return NOTHING;
  return { ...NOTHING, state: "waiting", candidates: payable, suggested: suggest(entry.amount, payable, named), notApproved, byHand };
}

/** What the documents come to: invoices less credit notes. */
export const documentsTotal = (docs: readonly PayableDocument[]): number => round2(net(docs) / 100);
