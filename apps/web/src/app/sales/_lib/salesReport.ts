import { businessDayOf } from "@/lib/date";
import { fmtMoney, roundCents } from "@/lib/money";
import { plainQuoteRef, revisionRoot, statusLines, type SalesQuote } from "./salesQuote";
import { isSentQuote, type QuoteStatus } from "./types";

// When a quote first went to the customer, or was created if it never did. A sending without a kept
// first one is the last one; a sent quote with neither cannot have gone out before it was created.
const firstOut = (q: Pick<SalesQuote, "data" | "createdAt" | "firstSentAt">): string => q.firstSentAt || q.data.sentAt || q.createdAt;

/**
 * The month (YYYY-MM) a quote belongs to in the Sales Report, whose ČNB average converts it: when it
 * was first sent, or created if never sent, on the company's calendar (Prague). Sending it again does
 * not move it to another month, as in the Pipeline. The times are stored in UTC, whose month ends an
 * hour or two before Prague's: a quote sent just after midnight on 1 November in Prague is a November
 * quote.
 */
export function reportMonthOf(q: Pick<SalesQuote, "data" | "createdAt" | "firstSentAt">): string {
  return businessDayOf(firstOut(q)).slice(0, 7);
}

/**
 * The quotes the Sales Report counts, each with its month. A quote and its revisions (-R1, -R2) are one
 * business case (mock test SA30-3750): of those that went to the customer only the latest is counted, in
 * the month the first of them did - the ones it replaced would count the same business again, in Quotes
 * Sent and in the money. One that hasn't gone out (a Draft, a revision being priced) is a quote of its
 * own, and leaves what the customer has as the counted one. A variant (-2) is another offer.
 */
export function countedQuotes<Q extends SalesQuote>(quotes: readonly Q[]): (Q & { month: string })[] {
  const latest = new Map<string, { quote: Q; revision: number; first: string }>();
  const caseOf = (q: Q) => plainQuoteRef(revisionRoot(q.quoteNumber));
  for (const q of quotes) {
    if (!wentToCustomer(q)) continue;
    const revision = Number(/-R(\d+)$/.exec(q.quoteNumber)?.[1] ?? 0);
    const known = latest.get(caseOf(q));
    const first = known && known.first < firstOut(q) ? known.first : firstOut(q);
    latest.set(caseOf(q), known && known.revision > revision ? { ...known, first } : { quote: q, revision, first });
  }
  return quotes.flatMap((q) => {
    if (!wentToCustomer(q)) return [{ ...q, month: reportMonthOf(q) }];
    const counted = latest.get(caseOf(q))!;
    return counted.quote === q ? [{ ...q, month: businessDayOf(counted.first).slice(0, 7) }] : [];
  });
}

/** A quote's figures in CZK, or null when its month has no ČNB average for its currency. */
export type CzkFigures = { selling: number; profit: number } | null;

/**
 * The margin of a set of quotes, weighted by money: their profit over their selling, in CZK, as a
 * whole percentage (user council S6, owner's answer Q11). A plain mean of each quote's margin let a
 * small quote at 60 % count as much as a large one at 5 %. Quotes without CZK figures are left out,
 * as they are from the sums beside it. Null when nothing is sold - no margin rather than 0 %.
 */
export function weightedMargin(figures: CzkFigures[]): number | null {
  let selling = 0;
  let profit = 0;
  for (const f of figures) {
    if (!f) continue;
    selling += f.selling;
    profit += f.profit;
  }
  return selling > 0 ? Math.round((profit / selling) * 100) : null;
}

/**
 * Won over the quotes decided either way (won + lost), as a whole percentage, as the Managers page
 * counts its hit rate. Open, expired and replaced quotes are not in it, and nothing becomes Lost by
 * itself (Sales council D19), so the counts are shown beside it. Null when none is decided yet.
 */
export function hitRate(won: number, lost: number): number | null {
  const decided = won + lost;
  return decided ? Math.round((won / decided) * 100) : null;
}

/** A percentage in the report, or a dash when there is none. */
export const percentText = (v: number | null) => (v === null ? "—" : `${v}%`);

/** Whether a report month (YYYY-MM) is within a range of months, both ends included. */
export function inMonthRange(month: string, [from, to]: [string, string]): boolean {
  return month !== "" && month >= from && month <= to;
}

/**
 * A sum of CZK as a report tile shows it: in whole crowns, the exact sum with its haléře on hover
 * (User Council S23: "181,969.03 CZK" was cut off in its tile at 1440 px). "—" for none.
 */
export function tileCzk(amount: number): { value: string; exact?: string } {
  if (!roundCents(amount)) return { value: "—" };
  return { value: fmtMoney(Math.round(amount), "CZK"), exact: fmtMoney(amount, "CZK", true) };
}

// The statuses that prove the customer got the quote (the server's SENT_EVIDENCE in
// apps/api/services/quotes/utils/quoteLifecycle.utils.ts). Not Lost: a quote may be lost straight from Draft.
const SENT_EVIDENCE: readonly QuoteStatus[] = ["quoted", "feedback", "won", "expired", "replaced"];

/**
 * Whether a quote counts as sent in the Sales Report (Quotes Sent, Won, Lost, margin, hit rate): it
 * is in a status of a quote that went out, and a Lost one only when something says it went out
 * first - a sent date, or a line of its history in a status that proves it (as the server's
 * wasEverSent reads it). A quote lost straight from Draft never reached the customer (SAL-2876).
 */
export function wentToCustomer(q: Pick<SalesQuote, "status" | "firstSentAt" | "sentAt" | "data">): boolean {
  if (!isSentQuote(q.status)) return false;
  if (q.status !== "lost") return true;
  if (q.firstSentAt || q.sentAt) return true;
  const proves = (status: QuoteStatus | undefined) => !!status && SENT_EVIDENCE.includes(status);
  // A Won a shipment made proves nothing: no sending was invented for it.
  return statusLines(q.data).some((l) => proves(l.from) || (proves(l.status) && !(l.status === "won" && l.shipmentId)));
}
