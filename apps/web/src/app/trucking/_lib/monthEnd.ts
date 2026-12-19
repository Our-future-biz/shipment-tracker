import { businessDateTime } from "@/lib/date";

// Trucking's month-end on screen (Owl Council 3, F1 · M6): which months to pick and how the trend reads.

/** The last `count` months, newest first ("2026-11"), from today's Prague day. */
export function monthOptions(today: string, count = 12): { value: string; label: string }[] {
  const y0 = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7));
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y0, m0 - 1 - i, 1));
    const value = d.toISOString().slice(0, 7);
    return { value, label: d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
}

/**
 * Where the haulier invoice of a cost still to accrue stands (Test Council S11-03): a trip stays on the list until its
 * invoice is approved and exported to Pohoda, so one that is typed in but held is neither lost nor counted as booked.
 */
export function accrualInvoiceText(invoice: { number: string; state: "WAITING" | "APPROVED" } | null): string {
  if (!invoice) return "Not in";
  return invoice.state === "APPROVED" ? `${invoice.number} · approved, not in Pohoda yet` : `${invoice.number} · waits for approval`;
}

/**
 * What the month-end list counts, by the month's last day (Owl Council 3, F1 · M6): a full truck delivered, or cancelled
 * with a charge; an LTL delivery run with every delivery made, a pick-up run with all its cargo in at our gate, a line
 * haul arrived (D6); a partner delivery delivered.
 */
export const accrualScopeText = (monthEnd: string) =>
  `Haulier costs done by ${monthEnd}: full trucks delivered or cancelled with a charge; LTL delivery runs with every delivery made, pick-up runs with all their cargo in at our gate, line hauls arrived; partner deliveries delivered`;

/**
 * The consignments and jobs a row carries, as the server names them: one booking and its job, or an LTL run's bookings
 * and jobs (the first booking and "+ N more", the first three jobs). A run of bookings without a job number names the bookings only.
 */
export const accrualCarriedText = (a: { consignmentRef: string; jobNumber: string }) => [a.consignmentRef, a.jobNumber].filter((t) => t.trim()).join(" · ");

const STATE_LABEL: Record<"NONE" | "WAITING" | "APPROVED", string> = {
  NONE: "no haulier invoice in",
  WAITING: "invoice in, waits for approval",
  APPROVED: "approved, not in Pohoda yet",
};

/**
 * The accrual's CZK total by where the haulier invoice stands (Review 3 R3A-3), the states with rows only: what is
 * "approved, not in Pohoda yet" may be booked there already, so the accountant sees it apart.
 */
export function stateTotals(byState: readonly { state: "NONE" | "WAITING" | "APPROVED"; rows: number; czk: number }[]): { state: string; label: string; rows: number; czk: number }[] {
  return byState.filter((s) => s.rows > 0).map((s) => ({ state: s.state, label: STATE_LABEL[s.state], rows: s.rows, czk: s.czk }));
}

/** "23.11." from a week's Monday. */
export const weekLabel = (monday: string) => `${Number(monday.slice(8, 10))}.${Number(monday.slice(5, 7))}.`;

/** "12.5 %" or "—". */
export const percentText = (p: number | null) => (p === null ? "—" : `${p.toLocaleString("en-GB", { maximumFractionDigits: 1 })} %`);

const NOW_LABEL: Record<"NONE" | "WAITING" | "APPROVED" | "SETTLED", string> = {
  NONE: "No invoice in",
  WAITING: "Waits for approval",
  APPROVED: "Approved, not in Pohoda",
  SETTLED: "Settled",
};

/** Of a closed month: where a stored cost stands today. */
export const accrualNowText = (now: keyof typeof NOW_LABEL | undefined): string => (now ? NOW_LABEL[now] : "—");

/** "Closed on 04.01.2027 09:12 by Jana": the list stays as it was then. */
export const closedText = (closed: { at: string; by: string; byApp: boolean }): string =>
  `Closed ${businessDateTime(closed.at)} by ${closed.byApp ? "the app, on the 3rd working day" : closed.by}. The list and the sums are as stored then`;
