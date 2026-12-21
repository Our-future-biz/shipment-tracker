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

// One collator for every sort: localeCompare on each pair made a haulier with a hundred open invoices take milliseconds.
const BY_NUMBER = new Intl.Collator();
const byDay = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The documents of one account or one name, by position. A credit note is never the exact amount of a payment. */
interface PayeeDocuments {
  hauliers: Set<string>;
  /** To pay, by currency, in the order they are listed (rank) */
  toPay: Map<string, number[]>;
  /** To pay, by currency and amount (amountKey), in that order too */
  toPayExact: Map<string, number[]>;
  /** Not approved, or noted by hand, by currency and amount */
  othersExact: Map<string, number[]>;
  /** By currency, each haulier's invoice to pay issued first: whether the payment can be that haulier's at all */
  firstIssued: Map<string, Map<string, number>>;
}

/**
 * Trucking's documents made ready once, so a statement of thousands of entries is matched quickly (review of step 8:
 * every entry against every document took 22 s for 5,000 of each). An entry looks only at the documents its account,
 * payee, variable symbol or a piece of its text can point at - and of one payee's, only at those that can be listed:
 * a haulier with thousands of invoices held the whole API for minutes (mock test S29-1534). `rest` holds the documents
 * by position, the indexes those positions.
 */
export interface PreparedDocuments {
  noted: Map<string, PayableDocument[]>;
  /** `rank`: its place among candidates of one score - due first, then by number, then as handed over */
  rest: { doc: PayableDocument; symbol: string; account: string | null; name: string; rank: number }[];
  byAccount: Map<string, PayeeDocuments>;
  byName: Map<string, PayeeDocuments>;
  bySymbol: Map<string, number[]>;
  /** By the last GRAM characters of the number */
  byNumberEnd: Map<string, number[]>;
  /** The credit notes still to settle, by haulier, in the order they are listed */
  creditsOf: Map<string, number[]>;
}

const amountKey = (currency: string, amount: number) => `${currency} ${cents(amount)}`;

function put(map: Map<string, number[]>, key: string, at: number): void {
  const list = map.get(key);
  if (list) list.push(at);
  else map.set(key, [at]);
}

function putPayee(map: Map<string, PayeeDocuments>, key: string | null, at: number, doc: PayableDocument, rest: PreparedDocuments["rest"]): void {
  if (!key) return;
  let payee = map.get(key);
  if (!payee) map.set(key, (payee = { hauliers: new Set(), toPay: new Map(), toPayExact: new Map(), othersExact: new Map(), firstIssued: new Map() }));
  payee.hauliers.add(doc.haulierCustomerId);
  const amount = amountKey(doc.currency, doc.totalGross);
  if (doc.state === "to_pay") {
    put(payee.toPay, doc.currency, at);
    if (doc.creditNote) return;
    put(payee.toPayExact, amount, at);
    let first = payee.firstIssued.get(doc.currency);
    if (!first) payee.firstIssued.set(doc.currency, (first = new Map()));
    const earlier = first.get(doc.haulierCustomerId);
    if (earlier === undefined || doc.issueDate < rest[earlier]!.doc.issueDate) first.set(doc.haulierCustomerId, at);
  } else if (!doc.creditNote && (doc.state === "not_approved" || doc.state === "by_hand")) put(payee.othersExact, amount, at);
}

export function prepareDocuments(docs: readonly PayableDocument[]): PreparedDocuments {
  const noted = new Map<string, PayableDocument[]>();
  const rest: PreparedDocuments["rest"] = [];
  const [bySymbol, byNumberEnd, creditsOf] = [0, 1, 2].map(() => new Map<string, number[]>());
  const [byAccount, byName] = [0, 1].map(() => new Map<string, PayeeDocuments>());
  for (const doc of docs) {
    // Paid by an entry asked about: that entry's payment - and, for every other entry, one paid from the bank already.
    if (doc.state === "noted" && doc.bankEntryId) noted.set(doc.bankEntryId, [...(noted.get(doc.bankEntryId) ?? []), doc]);
    const at = rest.length;
    const item = { doc, symbol: symbolOf(doc.invoiceNumber), account: normaliseBankAccount(doc.bankAccount), name: plainName(doc.haulierName), rank: 0 };
    rest.push(item);
    const symbol = stripZeros(item.symbol);
    if (symbol) put(bySymbol, symbol, at);
    const full = compact(doc.invoiceNumber);
    if (full.length >= GRAM) put(byNumberEnd, full.slice(-GRAM), at);
  }
  const ranked = rest
    .map((_, at) => at)
    .sort((a, b) => {
      const [x, y] = [rest[a]!.doc, rest[b]!.doc];
      return byDay(x.dueDate ?? "9999", y.dueDate ?? "9999") || BY_NUMBER.compare(x.invoiceNumber, y.invoiceNumber) || a - b;
    });
  // Filled in the order of the ranks, so each payee's lists are in it.
  ranked.forEach((at, rank) => {
    const item = rest[at]!;
    item.rank = rank;
    putPayee(byAccount, item.account, at, item.doc, rest);
    putPayee(byName, item.name, at, item.doc, rest);
    if (item.doc.creditNote && item.doc.state === "to_pay") put(creditsOf, item.doc.haulierCustomerId, at);
  });
  return { noted, rest, byAccount, byName, bySymbol, byNumberEnd, creditsOf };
}

/**
 * What Trucking looks up the documents paid from a bank entry by, that a statement's payments may name again
 * (namesIn; its BankDocumentNames). Bounded by the entries, never by the length of their texts.
 */
export interface DocumentNames {
  /** The symbols the payments carry, looked up on any account: the matcher asks the payee to agree */
  symbols: string[];
}

/** At most so many numbers of a payment's texts are asked about beside its variable symbol. */
export const TEXT_NUMBERS = 5;

/** A number as a symbol is compared: its digits, the last ten, without leading zeros; "" when none is left. */
const asSymbol = (s: string): string => stripZeros(s.replace(/\D/g, "").slice(-10));

/**
 * The numbers a payment's texts may name a document by, as symbols (symbolOf, as sameSymbol compares them): the digits of
 * each word that holds some ("uhrada FV2026/0400" → 20260400), then of each text without its spaces and punctuation (a
 * number written "FV 2026 0400"). At most TEXT_NUMBERS, in the order written: an invoice number comes early in a
 * payment's message, and the request to Trucking stays bounded whatever the message.
 */
export function textNumbers(texts: readonly string[]): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const symbol = asSymbol(s);
    if (symbol && !out.includes(symbol) && out.length < TEXT_NUMBERS) out.push(symbol);
  };
  for (const text of texts) for (const word of text.split(/[\s,;:]+/)) if (/\d/.test(word)) add(word);
  for (const text of texts) add(text);
  return out;
}

/**
 * What these payments can name a document paid from another bank entry by (re-review of system-29), for Trucking to
 * hand every such document over whenever it was paid - a second payment of one is then seen, also long after the first.
 * Each entry gives its symbols: its variable symbol and the numbers of its texts (textNumbers), looked up on any account
 * - the haulier may have been paid to another of its accounts. A document counts only when the payment goes to the same
 * haulier - its account, another account of that haulier, or its name (matchOutgoing) - so another haulier's invoice
 * with the same digits is never one paid twice.
 */
export function namesIn(entries: readonly Pick<OutgoingEntry, "variableSymbol" | "message" | "endToEndId">[]): DocumentNames {
  const symbols = new Set<string>();
  for (const e of entries) {
    // Its variable symbol as sameSymbol reads it: digits only; a document's has at most ten.
    const raw = e.variableSymbol.trim();
    const vs = /^\d+$/.test(raw) ? stripZeros(raw) : "";
    for (const s of [...(vs && vs.length <= 10 ? [vs] : []), ...textNumbers([e.message, e.endToEndId])]) symbols.add(s);
  }
  return { symbols: [...symbols].sort() };
}

/** A document can be what the entry paid only in its currency, and not when issued after it. */
const fits = (doc: PayableDocument, entry: Pick<OutgoingEntry, "currency" | "day">): boolean => doc.currency === entry.currency && !(entry.day && doc.issueDate > entry.day);

/**
 * The positions in `rest` this entry's answer depends on, in their order. Those it may name (`byNumber`: by a number in
 * its texts), and of its payee's: the first CANDIDATE_LIMIT to pay, the first as many of its exact amount - no more are
 * listed - each of that amount not approved or noted by hand, and one invoice of each haulier, whose credit notes count.
 */
function inReach(docs: PreparedDocuments, entry: OutgoingEntry, account: string | null, payee: string, texts: readonly string[]): { reach: number[]; byNumber: Set<number> } {
  const byNumber = new Set<number>();
  for (const text of texts) {
    const whole = compact(text);
    for (let at = 0; at + GRAM <= whole.length; at++) docs.byNumberEnd.get(whole.slice(at, at + GRAM))?.forEach((d) => byNumber.add(d));
  }
  const found = new Set(byNumber);
  const symbol = entry.variableSymbol.trim();
  if (/^\d+$/.test(symbol)) docs.bySymbol.get(stripZeros(symbol))?.forEach((at) => found.add(at));
  const addFirst = (list: readonly number[] | undefined) => {
    let left = CANDIDATE_LIMIT;
    for (const at of list ?? []) {
      if (!fits(docs.rest[at]!.doc, entry)) continue;
      found.add(at);
      if (--left === 0) return;
    }
  };
  const amount = amountKey(entry.currency, entry.amount);
  for (const of of [account ? docs.byAccount.get(account) : undefined, payee ? docs.byName.get(payee) : undefined]) {
    if (!of) continue;
    addFirst(of.toPay.get(entry.currency));
    addFirst(of.toPayExact.get(amount));
    of.othersExact.get(amount)?.forEach((at) => found.add(at));
    of.firstIssued.get(entry.currency)?.forEach((at) => found.add(at));
  }
  return { reach: [...found].sort((a, b) => a - b), byNumber };
}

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
  // The haulier the account paid is theirs, as their documents give it: a haulier with two accounts is one payee. An
  // account the documents give to two hauliers or more (a factoring company's, two companies of one owner) is no one's own.
  const accountHauliers = account ? docs.byAccount.get(account)?.hauliers : undefined;
  const accountOf = accountHauliers?.size === 1 ? accountHauliers : new Set<string>();
  const found: { rank: number; candidate: HaulierCandidate }[] = [];
  const named = new Set<string>();
  // Not approved, or noted as paid already: those the payment names, and those only its payee and amount point at.
  const others: { doc: PayableDocument; isNamed: boolean }[] = [];
  const hauliers = new Set<string>();
  const near = everyDocument ? null : inReach(docs, entry, account, payee, texts);
  for (const at of near?.reach ?? docs.rest.keys()) {
    const { doc, symbol, account: docAccount, name, rank } = docs.rest[at]!;
    if (!fits(doc, entry)) continue;
    const sameAccount = !!account && account === docAccount;
    const sameName = !!payee && payee === name;
    const exact = cents(doc.totalGross) === cents(entry.amount) && !doc.creditNote;
    const bySymbol = !!entry.variableSymbol && sameSymbol(entry.variableSymbol, symbol) && (symbol.replace(/^0+/, "").length >= SURE_SYMBOL_DIGITS || sameAccount || sameName || exact);
    const byNumber = (!near || near.byNumber.has(at)) && invoiceNumberIn(doc.invoiceNumber, texts);
    const isNamed = byNumber || bySymbol;
    const samePayee = sameAccount || sameName;
    if (!isNamed && !samePayee) continue;
    if (doc.state === "by_hand") {
      const sameDays = !entry.day || (!!doc.paidOn && doc.paidOn >= addDays(entry.day, -BY_HAND_DAYS) && doc.paidOn <= addDays(entry.day, BY_HAND_DAYS));
      if (sameDays && (isNamed || exact)) others.push({ doc, isNamed });
      continue;
    }
    // Paid from another entry of the bank (this one's own returned above): one that names it again and goes to the same
    // haulier - its account, another account of that haulier, or its name - may pay it twice, whenever it was booked
    // (Trucking hands such documents by namesIn). The same digits paid to another haulier are its own invoice, and the
    // payee and the amount alone say nothing - that was another payment.
    if (doc.state === "from_bank" || doc.state === "noted") {
      if (isNamed && (sameAccount || sameName || accountOf.has(doc.haulierCustomerId))) others.push({ doc, isNamed });
      continue;
    }
    if (doc.state === "not_approved") {
      if (isNamed || (samePayee && exact)) others.push({ doc, isNamed });
      continue;
    }
    if (isNamed) named.add(doc.id);
    if (!doc.creditNote) hauliers.add(doc.haulierCustomerId);
    found.push({
      rank,
      candidate: {
        doc,
        reasons: [
          ...(byNumber ? [REASON_NUMBER] : []),
          ...(bySymbol ? [`${REASON_SYMBOL} ${entry.variableSymbol.replace(/^0+/, "")}`] : []),
          ...(exact ? [REASON_AMOUNT] : []),
          // Taken off the payment, not paid by it: said also when the payee points at it.
          ...(doc.creditNote && !isNamed ? [REASON_CREDIT] : []),
          ...(sameAccount ? [REASON_ACCOUNT] : sameName ? [REASON_NAME] : []),
        ],
        score: (byNumber ? 8 : 0) + (bySymbol ? 4 : 0) + (exact ? 2 : 0) + (samePayee ? 1 : 0),
      },
    });
  }
  // A credit note of a haulier paid here may have been taken off the payment, also when nothing in it says so. They
  // come after every other: of one haulier's, no more than are listed.
  const known = new Set(found.map((f) => f.candidate.doc.id));
  for (const haulier of hauliers) {
    let left = everyDocument ? Infinity : CANDIDATE_LIMIT;
    for (const at of docs.creditsOf.get(haulier) ?? []) {
      const { doc, rank } = docs.rest[at]!;
      if (known.has(doc.id) || !fits(doc, entry)) continue;
      found.push({ rank, candidate: { doc, reasons: [REASON_CREDIT], score: 0 } });
      if (--left === 0) break;
    }
  }
  found.sort((a, b) => b.candidate.score - a.candidate.score || a.rank - b.rank);
  // Credit notes alone were never paid by us.
  const payable = hauliers.size ? found.slice(0, CANDIDATE_LIMIT).map((f) => f.candidate) : [];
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
