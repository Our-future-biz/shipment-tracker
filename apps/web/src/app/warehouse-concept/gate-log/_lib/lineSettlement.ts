import type { LineSettlement } from "@/hooks/useGateLog";

// How the money lines of the release gates are settled (Owl Council 2, F6): a tick of "Storage
// settled" or "Charges" says what happened - invoiced (anybody, naming the invoice or the selling
// line), or waived (a manager, with a reason and the amount given away). The server's twin is
// warehouseConcept/services/lineSettlement.ts, which decides; this only keeps the dialog honest.

export const SETTLED_GATES: readonly string[] = ["Storage settled", "Charges"];
export const isSettledGate = (gate: string): boolean => SETTLED_GATES.includes(gate);

export const WAIVER_REASON_MIN = 5;
export const REFERENCE_MAX = 100;
export const WAIVER_REASON_MAX = 500;
export const WAIVER_AMOUNT_MAX = 10_000_000;

export interface SettlementDraft {
  how: "invoiced" | "waived";
  reference: string;
  reason: string;
  /** null = not typed yet. */
  amountCzk: number | null;
}

/** What is still missing before the tick can be sent, or null. */
export function settlementProblem(d: SettlementDraft, isManager: boolean): string | null {
  if (d.how === "invoiced") return d.reference.trim().length < 2 ? "Name the invoice or the selling line it is on." : null;
  if (!isManager) return "Only a manager waives it.";
  if (d.reason.trim().length < WAIVER_REASON_MIN) return `Give the reason for the waiver (at least ${WAIVER_REASON_MIN} characters).`;
  if (d.amountCzk === null || !Number.isFinite(d.amountCzk) || d.amountCzk < 0 || d.amountCzk > WAIVER_AMOUNT_MAX) return "Give the amount waived in CZK (0 when nothing was due).";
  return null;
}

/** The draft as it is sent. */
export const settlementOf = (d: SettlementDraft): LineSettlement =>
  d.how === "invoiced" ? { how: "invoiced", reference: d.reference.trim() } : { how: "waived", reason: d.reason.trim(), amountCzk: Math.round((d.amountCzk ?? 0) * 100) / 100 };

/** The amount a waiver starts from: the storage estimate for "Storage settled" once it is chargeable, else nothing typed. */
export const waiverStartAmount = (gate: string, storage: { chargeableDays: number; estimatedCzk: number } | null | undefined): number | null =>
  gate === "Storage settled" && storage && storage.chargeableDays > 0 && storage.estimatedCzk > 0 ? storage.estimatedCzk : null;
