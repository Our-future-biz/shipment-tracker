import type { GateEvent } from "../schemas/gateMovement.schema";

// How the money lines of the release gates are settled (Owl Council 2, F6): "Storage settled" and
// "Charges" were ticks with no reason - anybody ticked them, and after a hand tick the cockpit went
// silent. That is a waiver nobody approved. A tick now says what happened: invoiced (anybody, with
// the invoice or line it is on), or waived (a manager, with a reason and the amount given away).
// Every waiver is kept for the month's waiver list. Pure.

/** The release lines that are settled this way. */
export const SETTLED_GATES: readonly string[] = ["Storage settled", "Charges"];
export const isSettledGate = (gate: string): boolean => SETTLED_GATES.includes(gate);

export const WAIVER_EVENT = "releaseLineWaived";
export const WAIVER_REASON_MIN = 5;
export const REFERENCE_MAX = 100;
export const WAIVER_REASON_MAX = 500;
export const WAIVER_AMOUNT_MAX = 10_000_000;

/** What the tick says. */
export interface SettlementInput {
  /** invoiced | waived */
  how?: string;
  /** Invoiced: the invoice number or the selling line it is on. */
  reference?: string;
  /** Waived: why. */
  reason?: string;
  /** Waived: the amount given away, in CZK (0 when nothing was due). */
  amountCzk?: number;
}

export type Settlement = { how: "invoiced"; reference: string } | { how: "waived"; reason: string; amountCzk: number };

/** The settlement as it is recorded, or why it is not taken. */
export function settlementOf(gate: string, input: SettlementInput | null | undefined, isManager: boolean): { settlement: Settlement } | { denied: string } | { refused: string } {
  const how = (input?.how ?? "").trim();
  if (how === "invoiced") {
    const reference = (input?.reference ?? "").trim();
    if (reference.length < 2) return { refused: `${gate}: name the invoice or the selling line it is on` };
    if (reference.length > REFERENCE_MAX) return { refused: `Keep the invoice or line to ${REFERENCE_MAX} characters` };
    return { settlement: { how: "invoiced", reference } };
  }
  if (how === "waived") {
    if (!isManager) return { denied: `${gate}: only a manager waives it — or say which invoice or selling line it is on` };
    const reason = (input?.reason ?? "").trim();
    if (reason.length < WAIVER_REASON_MIN) return { refused: `Give the reason for the waiver (at least ${WAIVER_REASON_MIN} characters)` };
    if (reason.length > WAIVER_REASON_MAX) return { refused: `Keep the reason to ${WAIVER_REASON_MAX} characters` };
    const amountCzk = input?.amountCzk;
    if (typeof amountCzk !== "number" || !Number.isFinite(amountCzk) || amountCzk < 0 || amountCzk > WAIVER_AMOUNT_MAX) return { refused: "Give the amount waived in CZK (0 when nothing was due)" };
    return { settlement: { how: "waived", reason, amountCzk: Math.round(amountCzk * 100) / 100 } };
  }
  return { refused: `${gate}: say how it is settled — invoiced (name the invoice or the selling line) or waived (a manager, with a reason and the amount)` };
}

// Money as the warehouse's other lines write it (services/storage: "est. CZK 1,240").
const czk = (n: number) => `CZK ${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;

/** The line's note once settled: "invoiced: FV2026001 · Eva" / "waived CZK 1,240 — agreed with sales · Max". */
export const settlementNote = (s: Settlement, by: string): string =>
  s.how === "invoiced" ? `invoiced: ${s.reference}${by ? ` · ${by}` : ""}` : `waived ${czk(s.amountCzk)} — ${s.reason}${by ? ` · ${by}` : ""}`;

/** Whether a line's stored note says how it was settled (the "Storage settled" line shows it before its storage clock). */
export const isSettlementNote = (note: string | null | undefined): boolean => /^(invoiced: |waived CZK )/.test(note ?? "");

/** The History label of the tick ("Storage settled: OK — invoiced: FV2026001"). It keeps the "<gate>:" start the cockpit reads a hand tick by. */
export const settlementLabel = (gate: string, s: Settlement): string => `${gate}: OK — ${s.how === "invoiced" ? `invoiced: ${s.reference}` : `waived ${czk(s.amountCzk)}`}`;

/** A waiver as History keeps it, for the month's list. */
export type WaiverEvent = GateEvent & { gate?: string; amountCzk?: number };

export const waiverEvent = (gate: string, s: Extract<Settlement, { how: "waived" }>, at: string, by: string): WaiverEvent => ({
  kind: WAIVER_EVENT,
  label: `${gate} waived: ${czk(s.amountCzk)}`,
  at,
  by,
  detail: s.reason,
  gate,
  amountCzk: s.amountCzk,
});

/** One line of the month's waiver list. */
export interface WaiverRow {
  movementId: string;
  ref: string;
  jobNumber: string;
  customer: string;
  gate: string;
  amountCzk: number;
  reason: string;
  by: string;
  at: string;
}

/** The waivers of `month` (YYYY-MM, by the Prague day they were made on), newest first, with their total. */
export function waiversOf(
  movements: readonly { id: string; positionRef?: string | null; gateRef: string; jobNumber?: string | null; customer?: string | null; events: readonly GateEvent[] }[],
  month: string,
  dayOf: (at: Date) => string,
): { rows: WaiverRow[]; totalCzk: number } {
  const rows: WaiverRow[] = [];
  for (const m of movements) {
    for (const e of m.events as readonly WaiverEvent[]) {
      if (e.kind !== WAIVER_EVENT || !dayOf(new Date(e.at)).startsWith(month)) continue;
      rows.push({ movementId: m.id, ref: m.positionRef || m.gateRef, jobNumber: m.jobNumber ?? "", customer: m.customer ?? "", gate: e.gate ?? "", amountCzk: e.amountCzk ?? 0, reason: e.detail ?? "", by: e.by, at: e.at });
    }
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return { rows, totalCzk: Math.round(rows.reduce((sum, r) => sum + r.amountCzk, 0) * 100) / 100 };
}
