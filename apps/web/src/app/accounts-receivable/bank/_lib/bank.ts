import type { PillTone } from "@/components/Pill";
import { ErrCode, isAPIError } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { parseMoney, round2 } from "@/lib/money";
import { amountText } from "../../_lib/receivables";

// Finance → Accounts Receivable → Bank statements (step 7): the pure rules of the page. A statement's incoming entries
// wait for a manager, who puts each on one or several invoices and confirms it; the server checks everything again
// (api lib/bankMatch allocationProblem) and these rules only say it sooner, in the same words. Nothing is ever
// confirmed without that click.

/** What a user who is not a manager is told on the page (mock test council X6: the server refuses them the statements). */
export const MANAGERS_ONLY_TEXT = "Only a manager sees the bank statements: they show every payment in and out of the company's account.";

/** At most this many invoices in one payment (the server's MAX_ALLOCATIONS). */
export const MAX_ALLOCATIONS = 100;
/** A reason to set an entry aside: at least this many characters (the server's MIN_REASON). */
export const MIN_REASON = 3;
/** The largest file the server reads. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export type EntryStatus = "proposed" | "no_match" | "confirmed" | "ignored" | "not_incoming";

/** What an entry needs for its label. */
export interface EntryFacts {
  status: EntryStatus;
  credit: boolean;
  /** Money out: what it is to Trucking's haulier invoices (Owl Council 4, step 8) */
  haulier?: { state: "noted" | "waiting" | "by_hand" | "from_bank" | "none" } | null;
  /** Money out the bank marked as a reversal: a customer's payment that came back; done once it is taken back on its invoice */
  returned?: { done: boolean } | null;
  amount?: number;
  /** Confirmed: what of it is on no invoice */
  unallocated?: number;
}

const isOut = (e: EntryFacts): boolean => !e.credit && e.status === "not_incoming";

/** Money out that names a haulier invoice paid from another entry already: paid twice, or the earlier note is wrong. */
export const isHaulierTwice = (e: EntryFacts): boolean => isOut(e) && e.haulier?.state === "from_bank";

/** A customer's payment that came back and is still noted as paid: it is taken back on its invoice, or the entry set aside. */
export const isReturnOpen = (e: EntryFacts): boolean => isOut(e) && !!e.returned && !e.returned.done;

/** A confirmed payment with a part on no invoice: it may be put on another one or set aside. */
export const isOverpaid = (e: EntryFacts): boolean => e.credit && e.status === "confirmed" && (e.unallocated ?? 0) > 0;

/** Money out that seems to pay haulier invoices: a manager confirms it or sets it aside. */
export const isHaulierOpen = (e: EntryFacts): boolean => !e.credit && e.status === "not_incoming" && e.haulier?.state === "waiting";

/** The entry's state in words. Money out (and a reversal) is never a customer's payment. */
export function entryStatusLabel(e: EntryFacts): string {
  if (isHaulierOpen(e)) return "Haulier payment to confirm";
  if (isReturnOpen(e)) return "Customer payment that came back";
  if (isOut(e) && e.returned?.done) return "Came back, taken back on its invoice";
  if (isOverpaid(e)) return "Confirmed, part of it on no invoice";
  if (e.credit && e.status === "not_incoming" && e.amount === 0) return "Nothing paid (0.00)";
  if (!e.credit && e.status === "not_incoming" && e.haulier?.state === "noted") return "Haulier paid";
  if (!e.credit && e.status === "not_incoming" && e.haulier?.state === "by_hand") return "Haulier paid, noted by hand";
  // What it names was paid from another entry of the bank already: a second payment, or the earlier note is wrong.
  if (!e.credit && e.status === "not_incoming" && e.haulier?.state === "from_bank") return "Haulier paid already: twice?";
  if (e.status === "not_incoming") return e.credit ? "Not a customer payment (a reversal)" : "Money out (not a customer payment)";
  if (e.status === "proposed") return "To confirm";
  if (e.status === "no_match") return "No invoice found";
  if (e.status === "confirmed") return "Confirmed";
  return "Set aside";
}

export function entryStatusTone(e: EntryFacts): PillTone {
  if (isHaulierOpen(e)) return "indigo";
  if (isReturnOpen(e) || isOverpaid(e)) return "amber";
  if (isOut(e) && e.returned?.done) return "green";
  if (!e.credit && e.status === "not_incoming" && e.haulier?.state === "noted") return "green";
  if (!e.credit && e.status === "not_incoming" && e.haulier?.state === "from_bank") return "amber";
  if (e.status === "proposed") return "indigo";
  if (e.status === "no_match") return "amber";
  if (e.status === "confirmed") return "green";
  return "slate";
}

/** Still waiting for a manager (an incoming entry that is neither confirmed nor set aside). */
export const isOpenEntry = (e: EntryFacts): boolean => e.credit && (e.status === "proposed" || e.status === "no_match");

/** Waits for a manager under To decide, whatever it is. */
export const isWaiting = (e: EntryFacts): boolean => isOpenEntry(e) || isHaulierOpen(e) || isHaulierTwice(e) || isReturnOpen(e);

export type EntryTab = "decide" | "confirmed" | "ignored" | "out" | "all";

export const ENTRY_TABS: { key: EntryTab; label: string; dividerBefore?: boolean }[] = [
  { key: "decide", label: "To decide" },
  { key: "confirmed", label: "Confirmed" },
  { key: "ignored", label: "Set aside" },
  { key: "out", label: "Money out" },
  { key: "all", label: "All", dividerBefore: true },
];

/** Whether an entry is listed under a tab: under one of them beside All, so the tabs' counts add up to it. */
export function inEntryTab(e: EntryFacts, tab: EntryTab): boolean {
  if (tab === "all") return true;
  if (tab === "decide") return isWaiting(e);
  if (tab === "confirmed") return e.status === "confirmed";
  if (tab === "ignored") return e.status === "ignored";
  return e.status === "not_incoming" && !isWaiting(e);
}

/** The tab a statement opens on: To decide while something waits, else All. */
export const firstEntryTab = (entries: readonly EntryFacts[]): EntryTab => (entries.some(isWaiting) ? "decide" : "all");

/** "01.11.2026 – 30.11.2026"; one day once; "—" for none. */
export function periodText(from: string | null, to: string | null): string {
  if (!from && !to) return "—";
  if (!from || !to || from === to) return formatDate(from ?? to);
  return `${formatDate(from)} – ${formatDate(to)}`;
}

/** One invoice the manager puts (part of) the entry on, as the form holds it. */
export interface AllocationRow {
  invoiceId: string;
  number: string;
  customer: string;
  currency: string;
  leftToPay: number;
  /** The receivable's version the manager saw: sent back on confirm */
  version: number;
  payableFrom?: string | null;
  /** The amount as typed */
  amountText: string;
}

/** A candidate or an owed invoice, as the form takes it. */
export interface InvoiceChoice {
  invoiceId: string;
  number: string;
  customer: string;
  currency: string;
  leftToPay: number;
  version: number;
  /** The first day a payment of it may be noted on; null or none: any day */
  payableFrom?: string | null;
}

const cents = (n: number) => Math.round(n * 100);

/** The amount a newly chosen invoice starts with: what is left of the entry, at most what is left to pay on it. */
export function startAmount(entryAmount: number, alreadyAllocated: number, leftToPay: number): string {
  const rest = Math.max(0, cents(entryAmount) - cents(alreadyAllocated));
  const amount = Math.min(rest, cents(leftToPay));
  return amount > 0 ? (amount / 100).toFixed(2) : "";
}

/** What the form needs to know about the entry's money. */
export interface EntryMoney {
  amount: number;
  /** Confirmed before, and a payment it noted was taken back since: only what is free on it is decided again */
  reopened: boolean;
  /** For a reopened or confirmed entry, the part still free (its amount less its payments not taken back) */
  unallocated: number;
  /** "confirmed": only the part put on no invoice (an overpayment) is decided */
  status?: EntryStatus;
}

/**
 * What of the entry can be put on invoices now: all of it, or for a reopened or an overpaid entry only the part still free. The
 * server checks a confirmation against that part, so the form starts from it and checks against it too.
 */
export const freeAmount = (entry: EntryMoney): number => (entry.reopened || entry.status === "confirmed" ? entry.unallocated : entry.amount);

/** The form's first row: the best candidate (the server orders them), with min(what is free on the entry, its left to pay). None without one. */
export function prefillAllocations(entry: EntryMoney, candidates: readonly InvoiceChoice[]): AllocationRow[] {
  const best = candidates[0];
  if (!best) return [];
  return [{ ...best, amountText: startAmount(freeAmount(entry), 0, best.leftToPay) }];
}

/** The form with one more invoice (none when it is chosen already), starting with what is left of the entry's free part. */
export function addAllocation(rows: readonly AllocationRow[], entry: EntryMoney, choice: InvoiceChoice): AllocationRow[] {
  if (rows.some((r) => r.invoiceId === choice.invoiceId)) return [...rows];
  const allocated = rows.reduce((sum, r) => sum + (parseMoney(r.amountText) ?? 0), 0);
  return [...rows, { ...choice, amountText: startAmount(freeAmount(entry), allocated, choice.leftToPay) }];
}

/**
 * The form's rows with each invoice as it is now (its left to pay and version from the last read), so what the
 * manager checks against and what confirm sends are the same and current. An invoice no longer found keeps what was
 * seen: the server then says it is not owed any more.
 */
export function withFreshFacts(rows: readonly AllocationRow[], fresh: ReadonlyMap<string, InvoiceChoice>): AllocationRow[] {
  return rows.map((r) => {
    const now = fresh.get(r.invoiceId);
    return now ? { ...r, ...now, amountText: r.amountText } : r;
  });
}

/** Booked after today: it waits for that day (the server's words). */
export const bookedAhead = (day: string): string => `The bank booked this on ${formatDate(day)}, after today: confirm it on that day`;

/** Booked before the invoice could be paid: what to do instead (the server's words). */
export const bookedTooEarly = (number: string, day: string, from: string): string =>
  `This was booked on ${formatDate(day)}, before ${number} could be paid (${formatDate(from)}): note the payment on the invoice by hand from that day on, then set this entry aside`;

export interface AllocationCheck {
  /** Why it cannot be confirmed as it is ("" when it can) */
  problem: string;
  /** The amounts together, in the entry's currency */
  total: number;
  /** What of the entry's free part is put on no invoice (an overpayment, money for something else); below 0 when too much */
  rest: number;
  /** What confirm sends, when there is no problem */
  items: { invoiceId: string; receivableVersion: number; amount: number }[];
}

/**
 * Whether the form can be confirmed: at least one invoice, each once, each amount above 0 with at most 2 decimals, in
 * the entry's currency and at most what is left to pay on it, and together at most what is free on the entry. The
 * words are the server's.
 */
export function checkAllocations(entry: EntryMoney & { currency: string; day?: string | null; today?: string }, rows: readonly AllocationRow[]): AllocationCheck {
  const free = freeAmount(entry);
  let totalCents = 0;
  let problem = "";
  const ids = new Set<string>();
  const items: AllocationCheck["items"] = [];
  const fail = (p: string) => {
    if (!problem) problem = p;
  };
  if (entry.day && entry.today && entry.day > entry.today) fail(bookedAhead(entry.day));
  if (!rows.length) fail("Choose at least one invoice this payment pays");
  if (rows.length > MAX_ALLOCATIONS) fail(`At most ${MAX_ALLOCATIONS} invoices in one payment`);
  for (const r of rows) {
    if (ids.has(r.invoiceId)) fail("An invoice is chosen twice: give it one amount");
    ids.add(r.invoiceId);
    const label = r.number || "An invoice";
    if (!r.amountText.trim()) {
      fail(`Give the amount paid on ${label}`);
      continue;
    }
    const amount = parseMoney(r.amountText);
    if (amount === null) {
      fail(`The amount on ${label} must be a number with at most 2 decimals`);
      continue;
    }
    if (amount <= 0) fail("Each amount must be above 0");
    if (r.currency !== entry.currency) fail(`${label} is in ${r.currency}, the payment in ${entry.currency}`);
    if (cents(amount) > cents(r.leftToPay)) fail(`More than is left to pay on ${label} (${amountText(r.leftToPay, r.currency)})`);
    if (entry.day && r.payableFrom && entry.day < r.payableFrom) fail(bookedTooEarly(label, entry.day, r.payableFrom));
    if (amount > 0) totalCents += cents(amount);
    items.push({ invoiceId: r.invoiceId, receivableVersion: r.version, amount: round2(amount) });
  }
  if (totalCents > cents(free)) fail(`Together more than the payment (${amountText(free, entry.currency)})`);
  const total = totalCents / 100;
  const rest = (cents(free) - totalCents) / 100;
  return { problem, total, rest, items: problem ? [] : items };
}

/** Setting an entry aside needs a reason (the server's words). */
export const ignoreProblem = (reason: string): string => (reason.trim().length < MIN_REASON ? "Say why this entry is set aside" : "");

export const haulierInvoicePath = (id: string) => `/trucking/haulier-invoices/${id}`;

/**
 * The haulier documents shown at once: those that fit the payment. All of them when nothing fits; none of the others
 * when the payment names an invoice that is not approved - that one is what it paid.
 */
export const haulierShownFirst = (h: { candidates: readonly { id: string }[]; suggested: readonly string[]; notApproved: readonly unknown[] }): ReadonlySet<string> =>
  new Set(h.suggested.length || h.notApproved.length ? h.suggested : h.candidates.map((c) => c.id));

export interface HaulierCheck {
  /** Why it cannot be confirmed as it is ("" when it can) */
  problem: string;
  /** The invoices chosen less the credit notes */
  total: number;
  /** What was paid less that: below 0 = less was paid. Not a refusal: the server then asks for a reason */
  off: number;
  items: { id: string; version: number }[];
}

/** The haulier documents ticked as paid by an entry of `amount`. */
export function haulierCheck(amount: number, documents: readonly { id: string; version: number; total: number; creditNote: boolean }[], chosen: readonly string[]): HaulierCheck {
  const picked = documents.filter((d) => chosen.includes(d.id));
  const totalCents = picked.reduce((sum, d) => sum + (d.creditNote ? -cents(d.total) : cents(d.total)), 0);
  const problem = !picked.length ? "Choose at least one haulier invoice this payment pays" : totalCents <= 0 ? "The credit notes chosen are not less than the invoices" : "";
  return { problem, total: totalCents / 100, off: (cents(amount) - totalCents) / 100, items: picked.map((d) => ({ id: d.id, version: d.version })) };
}

/** Why a chosen file is not sent ("" when it is): a CAMT.053 statement is an .xml file of at most 10 MB. */
export function fileProblem(file: { name: string; size: number }): string {
  if (!/\.xml$/i.test(file.name)) return "Choose the bank's CAMT.053 statement: an .xml file";
  if (file.size === 0) return "The file is empty";
  if (file.size > MAX_FILE_BYTES) return "The file is larger than 10 MB";
  return "";
}

/**
 * What the list says of its haulier payments to confirm ("" when its counts are whole): Trucking not read, or more than
 * it counted - only the money out of the last 60 days, the newest 5,000 entries, is counted there.
 */
export function haulierListNote(l: { hauliersRead: boolean; hauliersCapped: boolean }): string {
  if (!l.hauliersRead) return "Trucking could not be read just now: haulier payments to confirm are not counted here.";
  if (l.hauliersCapped) return "There is more money out than this list counts: a statement may hold more haulier payments to confirm than it says here. Open it to see them all.";
  return "";
}

/** The counts of a statement in words: "3 to decide · 5 confirmed · 1 set aside · 4 money out (not customer payments)". */
export function countsText(c: { toDecide: number; confirmed: number; ignored: number; notIncoming: number; seenBefore: number; hauliersToDecide?: number }): string {
  const parts = [
    c.toDecide ? `${c.toDecide} to decide` : "",
    c.hauliersToDecide ? `${c.hauliersToDecide} haulier ${c.hauliersToDecide === 1 ? "payment" : "payments"} to confirm` : "",
    c.confirmed ? `${c.confirmed} confirmed` : "",
    c.ignored ? `${c.ignored} set aside` : "",
    c.notIncoming ? `${c.notIncoming} money out (not customer payments)` : "",
    c.seenBefore ? `${c.seenBefore} read before from another file` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No entries";
}

/**
 * What is settled on a statement, beside the pills of what waits: money out that waits is not counted twice. "" when
 * everything on it waits; "No entries" only when it has none.
 */
export function settledText(c: Parameters<typeof countsText>[0] & { hauliersToDecide: number; hauliersTwice: number; returned: number }): string {
  const settled = { ...c, toDecide: 0, hauliersToDecide: 0, notIncoming: Math.max(0, c.notIncoming - c.hauliersToDecide - c.hauliersTwice - c.returned) };
  const waits = c.toDecide + c.hauliersToDecide + c.hauliersTwice + c.returned > 0;
  return waits && !(settled.confirmed + settled.ignored + settled.notIncoming + settled.seenBefore) ? "" : countsText(settled);
}

// ── What the server asks before it goes on ──

const refusalDetail = (err: unknown, name: string): unknown => (isAPIError(err) && err.code === ErrCode.FailedPrecondition && err.details && typeof err.details === "object" ? (err.details as Record<string, unknown>)[name] : undefined);

export type NotedPayment = interfaces.BankEntryNotedItem;

/** The payments noted already that a confirm was refused for (Finance mock test 226); null when it was refused for something else. */
export function notedAlreadyOf(err: unknown): NotedPayment[] | null {
  const list = refusalDetail(err, "notedAlready");
  return Array.isArray(list) && list.length ? (list as NotedPayment[]) : null;
}

/** The account a file was not read for, as it is not among the company's own; "" when it was refused for something else. */
export function unknownAccountOf(err: unknown): string {
  const account = refusalDetail(err, "unknownAccount");
  return typeof account === "string" ? account : "";
}

/** The reason an entry is set aside with in one click, when its payment is noted already. */
export const notedAlreadyReason = (noted: readonly Pick<NotedPayment, "number" | "from">[]): string => {
  const numbers = [...new Set(noted.map((n) => n.number))];
  return `${noted.every((n) => n.from === "hand") ? "Noted by hand already" : "Noted already"} on ${numbers.join(", ")}`.slice(0, 1000);
};
