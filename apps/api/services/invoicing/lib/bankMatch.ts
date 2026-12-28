import { addDays } from "../../../lib/businessDate";
import { amountText } from "./amountText";
import { round2 } from "./invoiceCalc";
import { czDate, variableSymbol } from "./invoicePdf";
import { MIN_REASON } from "./receivables";
import type { BankEntryAllocation, BankEntryCandidate, BankEntryStatus } from "../schemas/bankStatement.schema";

// Which invoices a bank entry may pay (the bank statement import, step 7). Pure. Only a proposal: nothing here ever
// notes a payment; a manager confirms each entry (D11). The app's payment reference (variabilní symbol) is the job
// number's digits (lib/invoicePdf variableSymbol), shared by every invoice of the job, so a symbol alone may name
// several invoices, and the invoice number in the payer's message ranks above it.

/** An invoice still owed, as Accounts Receivable shows it now. */
export interface OpenInvoice {
  invoiceId: string;
  number: string;
  customer: string;
  jobNumber: string;
  leftToPay: number;
  currency: string;
  dueDate: string;
  /** The receivable's version (a confirm sends it back) */
  version: number;
  /**
   * The first day a payment of it may be booked on (payableFromOf): an entry booked earlier is not proposed for it,
   * as a confirm would refuse it (mock test council Y2). null or left out: any day (an invoice on prepayment).
   */
  payableFrom?: string | null;
}

export interface MatchableEntry {
  credit: boolean;
  amount: number;
  currency: string;
  variableSymbol: string;
  endToEndId: string;
  message: string;
  /** The day it was booked (the day a confirm notes as paid); null or left out: not known, no invoice is left out for it */
  day?: string | null;
}

/**
 * The first day a payment of an invoice may be booked on - the day a payment may be noted from (lib/receivables
 * paymentProblem): its issue day; any day for an invoice on prepayment (the customer pays before it is issued); for an
 * invoice issued again after a credit note, the day the invoice it replaces was issued (the customer may have paid
 * that one). Mock test council Y2.
 */
export function payableFromOf(inv: { issueDate: string | null; prepayment?: boolean; issuedAgainFrom?: string | null }): string | null {
  if (inv.prepayment || !inv.issueDate) return null;
  return inv.issuedAgainFrom && inv.issuedAgainFrom < inv.issueDate ? inv.issuedAgainFrom : inv.issueDate;
}

/** A candidate as stored (BankEntryCandidate) with what the screen needs now. */
export type MatchedCandidate = BankEntryCandidate & { dueDate: string; version: number };

export const CANDIDATE_LIMIT = 20;

export const REASON_NUMBER = "Invoice number in the payment";
export const REASON_AMOUNT = "Exact amount left to pay";
export const REASON_SYMBOL = "Variable symbol";

// The invoice number in the message outweighs an exact amount, which outweighs the symbol alone.
const SCORE_NUMBER = 4;
const SCORE_AMOUNT = 2;
const SCORE_SYMBOL = 1;

/** Two symbols are the same number (banks drop leading zeros: 00000028 = 28); an empty or all-zero one matches nothing. */
export function sameSymbol(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (!/^\d+$/.test(x) || !/^\d+$/.test(y)) return false;
  const nx = x.replace(/^0+/, "");
  const ny = y.replace(/^0+/, "");
  return nx !== "" && nx === ny;
}

const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Whether the invoice number appears in the texts, spaces, dashes and case aside ("inv 2026CZ00000028-001"), also
 * without its letter prefix ("2026CZ00000028-001"), never as part of a longer number (…-0012 is not …-001).
 */
export function invoiceNumberIn(number: string, texts: readonly string[]): boolean {
  const full = compact(number);
  if (full.length < 6) return false;
  const bare = full.replace(/^[A-Z]+/, "");
  const runsOn = (h: string, at: number, f: string) => /\d/.test(h[at + f.length] ?? "");
  const wholes = texts.flatMap((t) => [compact(t), ...t.split(/[\s,;]+/).map(compact)]).filter(Boolean);
  // The full number anywhere, as long as it does not run on into more digits.
  const fullFound = wholes.some((h) => {
    for (let at = h.indexOf(full); at >= 0; at = h.indexOf(full, at + 1)) if (!runsOn(h, at, full)) return true;
    return false;
  });
  if (fullFound || bare.length < 6 || bare === full) return fullFound;
  // Without its prefix only at the start of a word: "CN2026CZ00000028-001" (a credit note) is not the invoice.
  return texts.some((t) =>
    t
      .split(/[\s,;:/]+/)
      .map(compact)
      .some((h) => h.startsWith(bare) && !runsOn(h, 0, bare)),
  );
}

const cents = (n: number) => Math.round(n * 100);
const stripZeros = (s: string) => s.replace(/^0+/, "");

/** invoiceNumberIn finds no number shorter than this; a text that holds a number holds its last so many characters. */
const GRAM = 6;

/**
 * The owed invoices made ready once, so a statement of thousands of entries is matched quickly (Finance mock test N1:
 * every entry against every invoice held the whole API for a minute). An entry looks only at the invoices its variable
 * symbol or a piece of its texts can point at; the answer is the same as looking at every one (the tests compare the two).
 */
export interface PreparedInvoices {
  invoices: readonly OpenInvoice[];
  /** Positions by the job's symbol, without leading zeros */
  bySymbol: ReadonlyMap<string, readonly number[]>;
  /** Positions by the last GRAM characters of the number */
  byNumberEnd: ReadonlyMap<string, readonly number[]>;
}

export function prepareInvoices(invoices: readonly OpenInvoice[]): PreparedInvoices {
  const bySymbol = new Map<string, number[]>();
  const byNumberEnd = new Map<string, number[]>();
  const put = (map: Map<string, number[]>, key: string, at: number) => {
    const list = map.get(key);
    if (list) list.push(at);
    else map.set(key, [at]);
  };
  invoices.forEach((inv, at) => {
    const symbol = stripZeros(variableSymbol(inv.jobNumber));
    if (symbol) put(bySymbol, symbol, at);
    const full = compact(inv.number);
    if (full.length >= GRAM) put(byNumberEnd, full.slice(-GRAM), at);
  });
  return { invoices, bySymbol, byNumberEnd };
}

const isPrepared = (x: readonly OpenInvoice[] | PreparedInvoices): x is PreparedInvoices => !Array.isArray(x);

/** The invoices this entry may name, in their order: all of them unprepared, else only those in its reach. */
function inReach(entry: Pick<MatchableEntry, "variableSymbol">, texts: readonly string[], open: readonly OpenInvoice[] | PreparedInvoices): readonly OpenInvoice[] {
  if (!isPrepared(open)) return open;
  const found = new Set<number>();
  const symbol = entry.variableSymbol.trim();
  if (/^\d+$/.test(symbol)) open.bySymbol.get(stripZeros(symbol))?.forEach((at) => found.add(at));
  for (const text of texts) {
    const whole = compact(text);
    for (let at = 0; at + GRAM <= whole.length; at++) open.byNumberEnd.get(whole.slice(at, at + GRAM))?.forEach((d) => found.add(d));
  }
  return [...found].sort((a, b) => a - b).map((at) => open.invoices[at]!);
}

const textsOf = (entry: Pick<MatchableEntry, "message" | "endToEndId">) => [entry.message, entry.endToEndId].filter(Boolean);

/** Whether the payment names an invoice: by its number in the texts, by its job's variable symbol. */
const namesInvoice = (entry: Pick<MatchableEntry, "variableSymbol" | "message" | "endToEndId">, inv: { number: string; jobNumber: string }) => ({
  byNumber: invoiceNumberIn(inv.number, textsOf(entry)),
  bySymbol: !!entry.variableSymbol && sameSymbol(entry.variableSymbol, variableSymbol(inv.jobNumber)),
});

/**
 * What an entry is now: money out, or an entry of 0.00 → not_incoming (nothing to put on an invoice); money in → the owed invoices in its currency whose job's symbol is
 * its variable symbol or whose number is in its message or end-to-end id, best first (at most 20) → proposed, or
 * no_match when none. An invoice the entry was booked too early for (before its payableFrom) is left out. Never
 * confirmed here.
 */
export function matchEntry(
  entry: MatchableEntry,
  invoices: readonly OpenInvoice[] | PreparedInvoices,
): { status: Extract<BankEntryStatus, "proposed" | "no_match" | "not_incoming">; candidates: MatchedCandidate[] } {
  if (!entry.credit || cents(entry.amount) <= 0) return { status: "not_incoming", candidates: [] };
  const out: MatchedCandidate[] = [];
  for (const inv of inReach(entry, textsOf(entry), invoices)) {
    if (inv.currency !== entry.currency || !(inv.leftToPay > 0)) continue;
    if (entry.day && inv.payableFrom && entry.day < inv.payableFrom) continue;
    const { byNumber, bySymbol } = namesInvoice(entry, inv);
    if (!byNumber && !bySymbol) continue;
    const exact = cents(entry.amount) === cents(inv.leftToPay);
    const reasons = [
      ...(byNumber ? [REASON_NUMBER] : []),
      ...(exact ? [REASON_AMOUNT] : []),
      ...(bySymbol ? [`${REASON_SYMBOL} ${entry.variableSymbol.replace(/^0+/, "")}`] : []),
    ];
    out.push({
      invoiceId: inv.invoiceId,
      number: inv.number,
      customer: inv.customer,
      jobNumber: inv.jobNumber,
      leftToPay: round2(inv.leftToPay),
      currency: inv.currency,
      reasons,
      score: (byNumber ? SCORE_NUMBER : 0) + (exact ? SCORE_AMOUNT : 0) + (bySymbol ? SCORE_SYMBOL : 0),
      dueDate: inv.dueDate,
      version: inv.version,
    });
  }
  out.sort((a, b) => b.score - a.score || a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number));
  const candidates = out.slice(0, CANDIDATE_LIMIT);
  return { status: candidates.length ? "proposed" : "no_match", candidates };
}

/** At most so many invoices are named as booked too early for. */
const EARLY_LIMIT = 5;

/**
 * The owed invoices an incoming entry names but was booked too early for (before their payableFrom), so they are not
 * proposed: the page says so instead of "no invoice named" (Finance mock test 213).
 */
export function bookedTooEarlyFor(entry: MatchableEntry, invoices: readonly OpenInvoice[] | PreparedInvoices): { invoiceId: string; number: string; payableFrom: string }[] {
  if (!entry.credit || !entry.day) return [];
  const out: { invoiceId: string; number: string; payableFrom: string }[] = [];
  for (const inv of inReach(entry, textsOf(entry), invoices)) {
    if (inv.currency !== entry.currency || !(inv.leftToPay > 0) || !inv.payableFrom || entry.day >= inv.payableFrom) continue;
    const { byNumber, bySymbol } = namesInvoice(entry, inv);
    if (byNumber || bySymbol) out.push({ invoiceId: inv.invoiceId, number: inv.number, payableFrom: inv.payableFrom });
    if (out.length === EARLY_LIMIT) break;
  }
  return out;
}

// ── A payment noted already, and one that went back (Finance mock test 226, 313, 212, 222) ──

/** A payment of an invoice as it is noted in Accounts Receivable, read to compare a bank entry with. */
export interface NotedPayment {
  id: string;
  invoiceId: string;
  number: string;
  jobNumber: string;
  amount: number;
  currency: string;
  paidOn: string;
  by: string;
  /** What it was noted with: `bank:…` from a statement's entry, `batch:<key>:<invoice>` one payment over several invoices */
  idempotencyKey: string | null;
  /** null while it counts; how it was taken back otherwise */
  takenBack: "mistake" | "reversed" | null;
  /** The day a reversed one went back */
  reversedOn: string | null;
}

/** A payment noted by hand is the entry's only when its day is this near to the day booked (as for the hauliers). */
export const NOTED_DAYS = 10;
/** A payment that came back is looked for among the payments of so many days before it. */
export const RETURN_DAYS = 90;
const RETURN_DAY_OFF = 3;

const nearDay = (a: string, b: string, days: number) => a >= addDays(b, -days) && a <= addDays(b, days);

/** The payments of one bank payment noted by hand together: the batch dialog's share one key, any other is its own. */
function handGroups(payments: readonly NotedPayment[]): NotedPayment[][] {
  const groups = new Map<string, NotedPayment[]>();
  for (const p of payments) {
    if (p.takenBack || p.idempotencyKey?.startsWith("bank:")) continue;
    const key = p.idempotencyKey?.startsWith("batch:") ? p.idempotencyKey.slice(0, p.idempotencyKey.lastIndexOf(":")) : p.id;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()];
}

/** Payments noted by hand made ready once for all entries of a statement: the groups by currency and total. */
export type PreparedPayments = ReadonlyMap<string, readonly NotedPayment[][]>;
const amountKey = (currency: string, amount: number) => `${currency} ${cents(amount)}`;

export function prepareHandPayments(payments: readonly NotedPayment[]): PreparedPayments {
  const out = new Map<string, NotedPayment[][]>();
  for (const group of handGroups(payments)) {
    const key = amountKey(group[0]!.currency, group.reduce((sum, p) => sum + cents(p.amount), 0) / 100);
    out.set(key, [...(out.get(key) ?? []), group]);
  }
  return out;
}

/**
 * The payments noted by hand that this entry seems to be: of the same amount and currency, paid within NOTED_DAYS of the
 * day booked, on an invoice the payment names. Confirming the entry as well would count the money twice, so the page
 * says so and the confirm asks. `amount`: what of the entry is still to decide.
 */
export function notedByHand(entry: MatchableEntry, amount: number, payments: PreparedPayments): NotedPayment[] {
  if (!entry.credit || !entry.day) return [];
  const day = entry.day;
  return (payments.get(amountKey(entry.currency, amount)) ?? [])
    .filter((group) => {
      if (!nearDay(group[0]!.paidOn, day, NOTED_DAYS)) return false;
      return group.some((p) => {
        const { byNumber, bySymbol } = namesInvoice(entry, p);
        return byNumber || bySymbol;
      });
    })
    .flat();
}

/** As notedByHand for what a manager puts on the invoices: a payment by hand of the same invoice, amount and days. */
export function notedOnInvoices(entry: { currency: string; day: string }, items: readonly AllocationItem[], payments: readonly NotedPayment[]): NotedPayment[] {
  return handGroups(payments)
    .flat()
    .filter((p) => p.currency === entry.currency && nearDay(p.paidOn, entry.day, NOTED_DAYS) && items.some((i) => i.invoiceId === p.invoiceId && cents(i.amount) === cents(p.amount)));
}

/** A payment that came back, as an entry of a statement. */
export type ReturnedEntry = Omit<MatchableEntry, "credit"> & { id: string };

/**
 * The payments that came back (money out marked by the bank as a reversal), each with the customers' payments it may be:
 * of the same amount and currency, paid at most RETURN_DAYS before it; those whose invoice it names, when it names any.
 * `done`: one of them was taken back as reversed, so nothing waits any more. One take-back settles one return, the
 * earliest first: an invoice paid again and returned again waits again (`returns` holds the earlier ones too).
 */
export function returnedPaymentsOf(returns: readonly ReturnedEntry[], payments: readonly NotedPayment[]): Map<string, { payments: NotedPayment[]; done: boolean }> {
  const out = new Map<string, { payments: NotedPayment[]; done: boolean }>();
  const used = new Set<string>();
  const byDay = [...returns].sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || a.id.localeCompare(b.id));
  for (const entry of byDay) {
    const { day } = entry;
    if (!day) {
      out.set(entry.id, { payments: [], done: false });
      continue;
    }
    const same = payments.filter((p) => p.currency === entry.currency && cents(p.amount) === cents(entry.amount) && p.takenBack !== "mistake" && p.paidOn <= day && p.paidOn >= addDays(day, -RETURN_DAYS));
    const named = same.filter((p) => {
      const { byNumber, bySymbol } = namesInvoice(entry, p);
      return byNumber || bySymbol;
    });
    const found = named.length ? named : same;
    // One that went back before this return was booked was another return's (a few days: a day typed a little off).
    const back = found.filter((p) => p.takenBack === "reversed" && !!p.reversedOn && p.reversedOn >= addDays(day, -RETURN_DAY_OFF));
    // Without a name, one taken back among several of the same amount says nothing sure of this return.
    const sure = named.length > 0 || found.length === back.length;
    const settles = sure ? back.filter((p) => !used.has(p.id)).sort((a, b) => a.reversedOn!.localeCompare(b.reversedOn!) || a.paidOn.localeCompare(b.paidOn))[0] : undefined;
    if (settles) used.add(settles.id);
    out.set(entry.id, { payments: found.slice(0, CANDIDATE_LIMIT), done: !!settles });
  }
  return out;
}

/** The bank's own reference in an entry's key (lib/camt053: "IBAN|reference", "IBAN|tx:reference", "IBAN|h:hash"); "" without one. */
export function bankReferenceOf(entryKey: string): string {
  const ref = entryKey.slice(entryKey.indexOf("|") + 1).replace(/#\d+$/, "");
  if (ref.startsWith("h:")) return "";
  return ref.replace(/^tx:/, "").split("|").join(" / ");
}

/** The key without the number a repeated entry of one statement gets: the same for each of them. */
export const keyOnce = (entryKey: string): string => entryKey.replace(/#\d+$/, "");

/** An incoming bank entry no manager has decided yet (proposed or no match), as the "payment waiting" check reads it. */
export interface OpenBankEntry extends MatchableEntry {
  statementId: string;
  /** The statement file it was read from */
  fileName: string;
  bookingDate: string | null;
  /** The entry's value day: its day when it has no booking date, as a confirm notes it (bankStatement.service paidDayOf) */
  valueDate?: string | null;
  /** The day the statement was read: the entry's day when it has neither */
  readOn?: string | null;
}

/** An owed invoice as the "payment waiting" check reads it: with its issue day, and what lets an earlier entry pay it. */
export interface WaitingInvoice extends OpenInvoice {
  issueDate: string | null;
  /** The customer's terms on the invoice are prepayment: an entry booked before it was issued may pay it (Y2) */
  prepayment?: boolean;
  /** Issued again after a credit note: the day the invoice it replaces was issued (Y2) */
  issuedAgainFrom?: string | null;
}

/** An open entry booked longer ago than this no longer holds an invoice's reminders. */
export const WAITING_ENTRY_DAYS = 30;

/** A payment that may be for the invoice, waiting on a bank statement for a manager to confirm it. */
export interface WaitingPayment {
  statementId: string;
  fileName: string;
  bookingDate: string | null;
  amount: number;
  currency: string;
}

/**
 * Mock test council X5 (19 Nov 2026): the invoices an open bank entry may pay, each with the entry - the oldest booked
 * first. "May pay" is the statement's own proposal (matchEntry), worked out again against the invoices as they are
 * now, so an invoice issued after the file was read is found too. The automatic reminders leave such an invoice alone;
 * the drawer and the reminder form say so.
 *
 * The variable symbol is the job number, shared by all the job's invoices, so an entry nobody decides would otherwise
 * hold every later invoice of the job for good: an entry booked before the invoice was issued is not its payment -
 * unless the invoice is on prepayment (the customer pays before it is issued) or issued again after a credit note (the
 * customer may have paid the one it replaces; then from that one's issue day): payableFromOf, the same day a confirm
 * accepts (mock test council Y2). One booked more than WAITING_ENTRY_DAYS before `today` holds nothing any more, the
 * early ones too (it waits on its statement all the same).
 */
export function waitingPaymentsOf(entries: readonly OpenBankEntry[], invoices: readonly WaitingInvoice[], today: string): Map<string, WaitingPayment> {
  const out = new Map<string, WaitingPayment>();
  if (!invoices.length) return out;
  const oldest = addDays(today, -WAITING_ENTRY_DAYS);
  const dayOf = (e: OpenBankEntry) => e.bookingDate ?? e.valueDate ?? e.readOn ?? null;
  const ordered = [...entries]
    .filter((e) => e.credit && !((dayOf(e) ?? today) < oldest))
    .sort((a, b) => (a.bookingDate ?? "9999").localeCompare(b.bookingDate ?? "9999"));
  const payable = prepareInvoices(invoices.map((inv) => ({ ...inv, payableFrom: payableFromOf(inv) })));
  for (const e of ordered) {
    // An entry of no known day is held against every invoice, as before.
    for (const c of matchEntry({ ...e, day: dayOf(e) }, payable).candidates) {
      if (out.has(c.invoiceId)) continue;
      out.set(c.invoiceId, { statementId: e.statementId, fileName: e.fileName, bookingDate: e.bookingDate, amount: round2(e.amount), currency: e.currency });
    }
  }
  return out;
}

/** "A payment that may be for this invoice is waiting on bank statement x.xml (booked 12.11.2026, 1,210.00 EUR): …" */
export function waitingPaymentText(w: WaitingPayment): string {
  const booked = w.bookingDate ? `booked ${w.bookingDate.slice(8, 10)}.${w.bookingDate.slice(5, 7)}.${w.bookingDate.slice(0, 4)}, ` : "";
  return `A payment that may be for this invoice is waiting on bank statement ${w.fileName || "(no name)"} (${booked}${amountText(w.amount, w.currency)}): a manager confirms it there`;
}

/** A candidate as it is stored (the version and due day are read fresh whenever the statement is opened). */
export const storedCandidate = ({ dueDate: _d, version: _v, ...c }: MatchedCandidate): BankEntryCandidate => c;

export const DECIDABLE: readonly BankEntryStatus[] = ["proposed", "no_match"];

/** Whether an entry can still be confirmed or ignored; the message when not. */
export function decidableProblem(entry: { status: BankEntryStatus; decidedBy: string; decidedOn: string | null }): string | null {
  if (DECIDABLE.includes(entry.status)) return null;
  const who = entry.decidedBy ? ` by ${entry.decidedBy}` : "";
  const when = entry.decidedOn ? ` on ${entry.decidedOn}` : "";
  if (entry.status === "confirmed") return `This entry was confirmed already${who}${when}`;
  if (entry.status === "ignored") return `This entry was set aside already${who}${when}`;
  return "This entry is money out of the account: it is not a customer's payment";
}

/** What a confirmed entry's allocations stand at now that some of its payments may have been taken back. */
export interface EntryAllocationState {
  /** Allocated on payments not taken back */
  live: number;
  /**
   * The entry's amount less what is live and what went back (a reversed payment): what a new confirmation may put on
   * invoices. Its rest set aside, only what was taken back by mistake since, less what was confirmed again since
   */
  free: number;
  /**
   * Confirmed, or its rest set aside, a payment of it taken back by mistake since then, and something free: a manager may
   * confirm it again (or set it aside)
   */
  reopened: boolean;
  /** Confirmed, none taken back by mistake, and something of it on no invoice (an overpayment): it may be put on another or set aside */
  overpaid: boolean;
  /** The allocations of the latest confirmation (a double click of it is answered, not noted twice) */
  lastRound: BankEntryAllocation[];
  /**
   * The latest confirmation stands as it was noted: none of its payments taken back and - its rest set aside - all of
   * them noted after that decision (a confirmation again since). Set aside after a round taken back by mistake before
   * it, the entry was decided by the set-aside, not by that round.
   */
  lastRoundStands: boolean;
  /** The number of the next confirmation (its idempotency keys are `bank:<entryId>:<round>` from the second one on) */
  nextRound: number;
}

/** The payments of entries as they are now (repositories/bankStatement takenBackKinds). */
export interface PaymentsNow {
  takenBack: ReadonlySet<string>;
  reversed: ReadonlySet<string>;
  /** Each payment's amount now: below what its entry noted, a part of it was refunded */
  amounts?: ReadonlyMap<string, number>;
  /** When each one taken back was */
  takenBackAt?: ReadonlyMap<string, Date>;
  /** When each one was noted: one noted after an entry was set aside came from confirming it again since */
  notedAt?: ReadonlyMap<string, Date>;
}

/** The part of an allocation that went back to the customer (its payment is smaller now by a part refund). */
export function refundedOf(a: Pick<BankEntryAllocation, "paymentId" | "amount">, amounts?: ReadonlyMap<string, number>): number {
  const now = amounts?.get(a.paymentId);
  return now === undefined ? 0 : Math.max(0, cents(Number(a.amount)) - cents(now)) / 100;
}

/** entryAllocationState of an entry as stored. */
export const storedEntryState = (e: { status: BankEntryStatus; amount: string | number; allocations: readonly BankEntryAllocation[]; decidedAt: Date | null }, now: PaymentsNow): EntryAllocationState =>
  entryAllocationState({ status: e.status, amount: Number(e.amount), allocations: e.allocations, decidedAt: e.decidedAt }, now.takenBack, now.reversed, now);

/**
 * `takenBack`: the entry's payments taken back since. `reversed`: those of them taken back as reversed (mock test council
 * P8: a bank return or a refund) - the money went back to the customer, so it is not free on the entry to put on
 * another invoice; only a payment noted by mistake frees its amount. `now`: the payments' amounts as they are - a part
 * refund makes one smaller, and that part went back whatever becomes of the rest - when each was noted and when each was
 * taken back: an entry set aside waits again only for what was taken back after that, less what was confirmed of it again
 * since (it stays set aside then); the rest set aside stays so.
 */
export function entryAllocationState(
  entry: { status: BankEntryStatus; amount: number; allocations: readonly BankEntryAllocation[]; decidedAt?: Date | null },
  takenBack: ReadonlySet<string>,
  reversed: ReadonlySet<string> = new Set(),
  now: Pick<PaymentsNow, "amounts" | "takenBackAt" | "notedAt"> = {},
): EntryAllocationState {
  const roundOf = (a: BankEntryAllocation) => (Number.isInteger(a.round) && a.round! > 0 ? a.round! : 1);
  const mistaken = (a: BankEntryAllocation) => takenBack.has(a.paymentId) && !reversed.has(a.paymentId);
  const { decidedAt } = entry;
  const sinceDecided = (at: Date | undefined) => !!decidedAt && (at?.getTime() ?? 0) > decidedAt.getTime();
  let live = 0;
  let gone = 0;
  // Set aside: what was taken back by mistake since frees money again, and what was confirmed again since uses it.
  let freedSince = 0;
  let usedSince = 0;
  for (const a of entry.allocations) {
    const refunded = cents(refundedOf(a, now.amounts));
    const kept = cents(Number(a.amount)) - refunded;
    gone += refunded;
    if (!takenBack.has(a.paymentId)) live += kept;
    else if (!mistaken(a)) gone += kept;
    if (sinceDecided(now.notedAt?.get(a.paymentId))) usedSince += cents(Number(a.amount)) - (mistaken(a) ? kept : 0);
    else if (mistaken(a) && sinceDecided(now.takenBackAt?.get(a.paymentId))) freedSince += kept;
  }
  const unallocated = Math.max(0, cents(entry.amount) - live - gone);
  const free = entry.status === "ignored" ? Math.min(unallocated, Math.max(0, freedSince - usedSince)) : unallocated;
  const last = entry.allocations.reduce((max, a) => Math.max(max, roundOf(a)), 0);
  const anyTakenBack = entry.allocations.some(mistaken);
  const lastRound = entry.allocations.filter((a) => roundOf(a) === last);
  const lastRoundStands =
    lastRound.length > 0 && lastRound.every((a) => !takenBack.has(a.paymentId) && (entry.status !== "ignored" || sinceDecided(now.notedAt?.get(a.paymentId))));
  return {
    live: live / 100,
    free: free / 100,
    reopened: free > 0 && ((entry.status === "confirmed" && anyTakenBack) || entry.status === "ignored"),
    overpaid: entry.status === "confirmed" && entry.allocations.length > 0 && !anyTakenBack && free > 0,
    lastRound,
    lastRoundStands,
    nextRound: last + 1,
  };
}

/** The idempotency key prefix of an entry's n-th confirmation: the first keeps `bank:<entryId>`, each later one its own. */
export const bankKeyPrefix = (entryId: string, round: number) => (round <= 1 ? `bank:${entryId}` : `bank:${entryId}:${round}`);

export interface AllocationItem {
  invoiceId: string;
  amount: number;
}

export const MAX_ALLOCATIONS = 100;

/** Booked after today: a payment is noted on the day the bank booked it, so it waits for that day. */
export const bookedAhead = (day: string): string => `The bank booked this on ${czDate(day)}, after today: confirm it on that day`;

/** Booked before the invoice may be paid: what the manager does instead. */
export const bookedTooEarly = (number: string, day: string, from: string): string =>
  `This was booked on ${czDate(day)}, before ${number} could be paid (${czDate(from)}): note the payment on the invoice by hand from that day on, then set this entry aside`;

/**
 * A manager's allocation of an incoming entry: one or several invoices, each once, each amount above 0 with at most
 * 2 decimals and at most what is left to pay on it, every invoice owed and in the entry's currency, together at most
 * the entry's amount. `invoices` are the invoices as read now (an invoice missing there is not owed).
 */
export function allocationProblem(
  entry: { amount: number; currency: string; day?: string | null; today?: string },
  items: readonly AllocationItem[],
  invoices: ReadonlyMap<string, { number: string; leftToPay: number; currency: string; owed: boolean; payableFrom?: string | null }>,
): string | null {
  if (entry.day && entry.today && entry.day > entry.today) return bookedAhead(entry.day);
  if (!items.length) return "Choose at least one invoice this payment pays";
  if (items.length > MAX_ALLOCATIONS) return `At most ${MAX_ALLOCATIONS} invoices in one payment`;
  const ids = new Set<string>();
  let total = 0;
  for (const item of items) {
    if (ids.has(item.invoiceId)) return "An invoice is chosen twice: give it one amount";
    ids.add(item.invoiceId);
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0) return "Each amount must be above 0";
    if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return "An amount has at most 2 decimals";
    const inv = invoices.get(item.invoiceId);
    if (!inv || !inv.owed) return `${inv?.number ?? "An invoice chosen"} is not owed any more: open the statement again`;
    if (inv.currency !== entry.currency) return `${inv.number} is in ${inv.currency}, the payment in ${entry.currency}`;
    if (cents(amount) > cents(inv.leftToPay)) return `More than is left to pay on ${inv.number} (${amountText(inv.leftToPay, inv.currency)})`;
    if (entry.day && inv.payableFrom && entry.day < inv.payableFrom) return bookedTooEarly(inv.number, entry.day, inv.payableFrom);
    total += cents(amount);
  }
  if (total > cents(entry.amount)) return `Together more than the payment (${amountText(entry.amount, entry.currency)})`;
  return null;
}

/** Setting an entry aside needs a reason of at least 3 characters. */
export function ignoreProblem(reason: string): string | null {
  return reason.trim().length < MIN_REASON ? "Say why this entry is set aside" : null;
}
