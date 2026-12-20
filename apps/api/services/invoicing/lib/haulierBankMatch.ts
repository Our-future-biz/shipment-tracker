import { addDays } from "../../../lib/businessDate";
import { normaliseBankAccount } from "../../../lib/bankAccount";
import { invoiceNumberIn, sameSymbol } from "./bankMatch";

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
  /** by_hand: noted as paid by hand; from_bank: noted as paid from a bank entry not asked about; noted: by one asked about */
  state: "to_pay" | "not_approved" | "by_hand" | "from_bank" | "noted";
  paidOn: string | null;
  paidBy: string;
  bankEntryId: string | null;
  /** Noted as paid from a bank statement: which one, in words; "" otherwise */
  paidFrom: string;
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
 * by_hand: what it seems to pay was noted as paid by hand already; from_bank: what it names was noted as paid from
 * another bank entry already (it may pay it a second time); none: nothing of a haulier's.
 */
export type HaulierPaymentState = "noted" | "waiting" | "by_hand" | "from_bank" | "none";

export interface HaulierMatch {
  state: HaulierPaymentState;
  candidates: HaulierCandidate[];
  /** The candidates that add up to the payment best: ticked on the screen, for the manager to check */
  suggested: string[];
  /** Named in the payment, but Trucking never approved them: nothing should have been paid on them yet */
  notApproved: PayableDocument[];
  byHand: PayableDocument[];
  /** Named in the payment, and noted as paid from another bank entry already */
  fromBank: PayableDocument[];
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

const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/**
 * invoiceNumberIn finds no number shorter than this; a text that holds a number (with or without its letter prefix)
 * holds its last so many characters. The last, not the first: a year's numbers all start alike ("FV2026…").
 */
const GRAM = 6;
const stripZeros = (s: string) => s.replace(/^0+/, "");

/**
 * Trucking's documents made ready once, so a statement of thousands of entries is matched quickly (review of step 8:
 * every entry against every document took 22 s for 5,000 of each). An entry looks only at the documents its account,
 * payee, variable symbol or a piece of its text can point at; `rest` holds them by position, the indexes those positions.
 */
export interface PreparedDocuments {
  noted: Map<string, PayableDocument[]>;
  rest: { doc: PayableDocument; symbol: string; account: string | null; name: string }[];
  byAccount: Map<string, number[]>;
  byName: Map<string, number[]>;
  bySymbol: Map<string, number[]>;
  /** By the last GRAM characters of the number */
  byNumberEnd: Map<string, number[]>;
  /** The credit notes still to settle, by haulier */
  creditsOf: Map<string, number[]>;
}

export function prepareDocuments(docs: readonly PayableDocument[]): PreparedDocuments {
  const noted = new Map<string, PayableDocument[]>();
  const rest: PreparedDocuments["rest"] = [];
  const [byAccount, byName, bySymbol, byNumberEnd, creditsOf] = [0, 1, 2, 3, 4].map(() => new Map<string, number[]>());
  const put = (map: Map<string, number[]>, key: string | null, at: number) => {
    if (!key) return;
    const list = map.get(key);
    if (!list) map.set(key, [at]);
    else if (list.at(-1) !== at) list.push(at);
  };
  for (const doc of docs) {
    // Paid by an entry asked about: that entry's payment - and, for every other entry, one paid from the bank already.
    if (doc.state === "noted" && doc.bankEntryId) noted.set(doc.bankEntryId, [...(noted.get(doc.bankEntryId) ?? []), doc]);
    const at = rest.length;
    const item = { doc, symbol: symbolOf(doc.invoiceNumber), account: normaliseBankAccount(doc.bankAccount), name: plainName(doc.haulierName) };
    rest.push(item);
    put(byAccount, item.account, at);
    put(byName, item.name, at);
    put(bySymbol, stripZeros(item.symbol), at);
    const full = compact(doc.invoiceNumber);
    if (full.length >= GRAM) put(byNumberEnd, full.slice(-GRAM), at);
    if (doc.creditNote && doc.state === "to_pay") put(creditsOf, doc.haulierCustomerId, at);
  }
  return { noted, rest, byAccount, byName, bySymbol, byNumberEnd, creditsOf };
}

/** What a statement's payments can name a document by, for Trucking to look its documents up by (namesIn). */
export interface DocumentNames {
  /** Pieces of the payments' texts as a number's last GRAM characters are compared (no spaces or punctuation, capitals) */
  numberEnds: string[];
  /** Variable symbols, without their leading zeros */
  symbols: string[];
}

/**
 * What these payments can name a haulier's document by, so Trucking hands over every document noted as paid from another
 * bank entry that one of them names, whenever it was paid - a second payment of it is then seen, also long after the
 * first. A payment names a document by its symbol, or by its number in a text (matchOutgoing): the number's last GRAM
 * characters are then a piece of the text (inReach). Only pieces that hold a digit are asked for - an invoice number
 * ends in digits, and the pieces of plain words would be most of a long message.
 */
export function namesIn(entries: readonly Pick<OutgoingEntry, "variableSymbol" | "message" | "endToEndId">[]): DocumentNames {
  const ends = new Set<string>();
  const symbols = new Set<string>();
  for (const e of entries) {
    // A document's symbol has at most ten digits (symbolOf).
    const symbol = stripZeros(e.variableSymbol.trim());
    if (/^\d{1,10}$/.test(symbol)) symbols.add(symbol);
    for (const text of [e.message, e.endToEndId]) {
      const whole = compact(text);
      for (let at = 0; at + GRAM <= whole.length; at++) {
        const piece = whole.slice(at, at + GRAM);
        if (/\d/.test(piece)) ends.add(piece);
      }
    }
  }
  return { numberEnds: [...ends].sort(), symbols: [...symbols].sort() };
}

/** The positions in `rest` of the documents this entry can be about at all: the others are neither named nor its payee's. */
function inReach(docs: PreparedDocuments, account: string | null, payee: string, variableSymbol: string, texts: readonly string[]): number[] {
  const found = new Set<number>();
  const add = (list: number[] | undefined) => list?.forEach((at) => found.add(at));
  if (account) add(docs.byAccount.get(account));
  if (payee) add(docs.byName.get(payee));
  const symbol = variableSymbol.trim();
  if (/^\d+$/.test(symbol)) add(docs.bySymbol.get(stripZeros(symbol)));
  for (const text of texts) {
    const whole = compact(text);
    for (let at = 0; at + GRAM <= whole.length; at++) add(docs.byNumberEnd.get(whole.slice(at, at + GRAM)));
  }
  return [...found].sort((a, b) => a - b);
}

// One collator for every sort: localeCompare on each pair made a haulier with a hundred open invoices take milliseconds.
const BY_NUMBER = new Intl.Collator();
const byDay = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const NOTHING: HaulierMatch = { state: "none", candidates: [], suggested: [], notApproved: [], byHand: [], fromBank: [], noted: [] };

/**
 * The payment's documents: those that add up to it, named ones first; those named when nothing adds up. One payment
 * pays one haulier (Trucking refuses more): only the credit notes of the hauliers whose invoices it names are taken
 * off, and documents of several hauliers are never ticked together.
 */
function suggest(amount: number, candidates: readonly HaulierCandidate[], named: ReadonlySet<string>): string[] {
  const want = cents(amount);
  const all = candidates.map((c) => c.doc);
  const namedDocs = all.filter((d) => named.has(d.id));
  const paid = new Set(namedDocs.filter((d) => !d.creditNote).map((d) => d.haulierCustomerId));
  const credits = all.filter((d) => d.creditNote && !named.has(d.id) && paid.has(d.haulierCustomerId));
  const pick = (): PayableDocument[] => {
    if (namedDocs.length && net(namedDocs) === want) return namedDocs;
    if (namedDocs.length && credits.length && net([...namedDocs, ...credits]) === want) return [...namedDocs, ...credits];
    if (!namedDocs.length) {
      const exact = all.filter((d) => !d.creditNote && cents(d.totalGross) === want);
      if (exact.length) return exact.length === 1 ? exact : [];
      if (net(all) === want) return all;
    }
    return namedDocs;
  };
  const docs = pick();
  return new Set(docs.map((d) => d.haulierCustomerId)).size > 1 ? [] : docs.map((d) => d.id);
}

/**
 * What one entry of money out is, against Trucking's documents as they are now. `everyDocument` looks at each one
 * instead of only those in reach: the same answer, slowly (the tests compare the two).
 */
export function matchOutgoing(entry: OutgoingEntry, docs: PreparedDocuments, everyDocument = false): HaulierMatch {
  const noted = docs.noted.get(entry.id);
  if (noted?.length) return { ...NOTHING, state: "noted", noted };
  const texts = [entry.message, entry.endToEndId].filter(Boolean);
  const account = normaliseBankAccount(entry.counterpartyAccount);
  const payee = plainName(entry.counterpartyName);
  const candidates: HaulierCandidate[] = [];
  const named = new Set<string>();
  // Not approved, or noted as paid already: those the payment names, and those only its payee and amount point at.
  const others: { doc: PayableDocument; isNamed: boolean }[] = [];
  const hauliers = new Set<string>();
  const reach = everyDocument ? docs.rest.map((_, at) => at) : inReach(docs, account, payee, entry.variableSymbol, texts);
  for (const at of reach) {
    const { doc, symbol, account: docAccount, name } = docs.rest[at]!;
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
    // Paid from another entry of the bank (this one's own returned above): one that names it again may pay it twice,
    // whenever it was booked - Trucking hands every such document the statement's payments name, whenever it was paid
    // (namesIn; its haulierInvoice.repository forBank). The payee and the amount alone say nothing - that was another payment.
    if (doc.state === "from_bank" || doc.state === "noted") {
      if (isNamed) others.push({ doc, isNamed });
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
  const credits = [...hauliers].flatMap((h) => docs.creditsOf.get(h) ?? []).sort((a, b) => a - b);
  for (const at of credits) {
    const { doc } = docs.rest[at]!;
    if (known.has(doc.id) || doc.currency !== entry.currency) continue;
    if (entry.day && doc.issueDate > entry.day) continue;
    candidates.push({ doc, reasons: [REASON_CREDIT], score: 0 });
  }
  candidates.sort((a, b) => b.score - a.score || byDay(a.doc.dueDate ?? "9999", b.doc.dueDate ?? "9999") || BY_NUMBER.compare(a.doc.invoiceNumber, b.doc.invoiceNumber));
  // Credit notes alone were never paid by us.
  const payable = candidates.some((c) => !c.doc.creditNote) ? candidates.slice(0, CANDIDATE_LIMIT) : [];
  // What the payment names decides; the payee and the amount only when it names nothing, and then an invoice to pay goes
  // first: a haulier has many invoices of one amount, and those are not all "paid before approval" or "noted by hand".
  const anyNamed = named.size > 0 || others.some((o) => o.isNamed);
  const exactToPay = payable.some((c) => c.reasons.includes(REASON_AMOUNT));
  const said = others.filter((o) => (anyNamed ? o.isNamed : !exactToPay)).map((o) => o.doc);
  const byHand = said.filter((d) => d.state === "by_hand");
  const fromBank = said.filter((d) => d.state === "from_bank" || d.state === "noted");
  const notApproved = said.filter((d) => d.state === "not_approved" && (anyNamed || !byHand.length));
  const sure = anyNamed ? named.size > 0 : exactToPay;
  // Noted as paid already: the haulier's other invoices on the same account are not this payment's.
  if ((byHand.length || fromBank.length) && !sure && !notApproved.length) return { ...NOTHING, state: fromBank.length ? "from_bank" : "by_hand", byHand, fromBank };
  if (!payable.length && !notApproved.length) return NOTHING;
  // It names only documents not to pay (not approved, noted already): the haulier's others are listed, none ticked -
  // confirming one the payee and the amount point at would note the wrong invoice paid, with no reason asked.
  const suggested = anyNamed && !named.size ? [] : suggest(entry.amount, payable, named);
  return { ...NOTHING, state: "waiting", candidates: payable, suggested, notApproved, byHand, fromBank };
}
