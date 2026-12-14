import { businessDayOf } from "@/lib/date";
import { fmtMoney, roundCents } from "@/lib/money";
import { statusLines, type SalesQuote } from "./salesQuote";
import { isSentQuote, type QuoteStatus } from "./types";

/**
 * The month (YYYY-MM) whose ČNB average converts a quote in the Sales Report: when it was sent, or
 * created if never sent, on the company's calendar (Prague). The times are stored in UTC, whose
 * month ends an hour or two before Prague's: a quote sent just after midnight on 1 November in
 * Prague is a November quote.
 */
export function reportMonthOf(q: Pick<SalesQuote, "data" | "createdAt">): string {
  return businessDayOf(q.data.sentAt || q.createdAt).slice(0, 7);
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
