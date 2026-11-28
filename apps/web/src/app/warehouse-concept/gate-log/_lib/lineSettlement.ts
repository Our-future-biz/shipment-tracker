import type { LineSettlement } from "@/hooks/useGateLog";

// How the money lines of the release gates are settled (Owl Council 2, F6): a tick of "Storage
// settled" or "Charges" says what happened - invoiced (anybody, naming the invoice or the selling
// line), or waived (a manager, with a reason and the amount given away). The server's twin is
// warehouseConcept/services/lineSettlement.ts, which decides; this only keeps the dialog honest.
// Test Council S4-06 / S4-Q2: "Storage settled" also takes "nothing due" within free time, and
// "invoiced" names a selling line of the job picked from its list (a typed invoice number still works).

export const SETTLED_GATES: readonly string[] = ["Storage settled", "Charges"];
export const isSettledGate = (gate: string): boolean => SETTLED_GATES.includes(gate);

export const WAIVER_REASON_MIN = 5;
export const REFERENCE_MAX = 100;
export const WAIVER_REASON_MAX = 500;
export const WAIVER_AMOUNT_MAX = 10_000_000;

export interface SettlementDraft {
  how: "invoiced" | "waived" | "nothing_due";
  reference: string;
  /** Invoiced: the selling line of the job picked from the list (its id); "" = the reference typed by hand. */
  sellingId?: string;
  reason: string;
  /** null = not typed yet. */
  amountCzk: number | null;
}

/** What is still missing before the tick can be sent, or null. */
export function settlementProblem(d: SettlementDraft, isManager: boolean, jobLines = 0): string | null {
  if (d.how === "nothing_due") return null;
  if (d.how === "invoiced") {
    if (d.sellingId) return null;
    // A job that has selling lines takes a picked one; a typed invoice number is a manager's (review B-M5; the server's typedReferenceRefusal).
    if (!typedReferenceAllowed(isManager, jobLines)) return "Pick the selling line it is on.";
    return d.reference.trim().length >= 2 ? null : jobLines > 0 ? "Pick the selling line it is on, or name the invoice." : "Name the invoice or the selling line it is on.";
  }
  if (!isManager) return "Only a manager waives it.";
  if (d.reason.trim().length < WAIVER_REASON_MIN) return `Give the reason for the waiver (at least ${WAIVER_REASON_MIN} characters).`;
  if (d.amountCzk === null || !Number.isFinite(d.amountCzk) || d.amountCzk < 0 || d.amountCzk > WAIVER_AMOUNT_MAX) return "Give the amount waived in CZK (0 when nothing was due).";
  return null;
}

/** The draft as it is sent. */
export const settlementOf = (d: SettlementDraft): LineSettlement => {
  if (d.how === "nothing_due") return { how: "nothing_due" };
  // A picked selling line goes by its id: the server reads the line and writes the reference itself.
  if (d.how === "invoiced") return d.sellingId ? { how: "invoiced", sellingId: d.sellingId } : { how: "invoiced", reference: d.reference.trim() };
  return { how: "waived", reason: d.reason.trim(), amountCzk: Math.round((d.amountCzk ?? 0) * 100) / 100 };
};

/**
 * Whether "nothing due" is offered (Test Council S4-06): on "Storage settled" only, while the storage
 * clock shows no chargeable day - cargo that leaves within its free time owes no storage, and the
 * only honest ticks were a made-up invoice or a manager's CZK 0 waiver. The server decides the same.
 */
export const nothingDueOffered = (gate: string, storage: { chargeableDays: number } | null | undefined): boolean => gate === "Storage settled" && !!storage && storage.chargeableDays === 0;

/** Whether "invoiced" may be a typed invoice number: when the job has no selling line to pick, or for a manager. */
export const typedReferenceAllowed = (isManager: boolean, jobLines: number): boolean => isManager || jobLines <= 0;

/**
 * What is waived on one line of a record and still stands, in CZK (review B-M2; the server's
 * waivedStanding): every waiver since a person last set the line back to Pending.
 */
export function waivedStanding(events: readonly { kind: string; label: string }[], gate: string): number {
  let sum = 0;
  for (const e of events as readonly { kind: string; label: string; gate?: string; amountCzk?: number }[]) {
    if (e.kind === "releaseGate" && e.label === `${gate}: back to Pending`) sum = 0;
    else if (e.kind === "releaseLineWaived" && e.gate === gate) sum += e.amountCzk ?? 0;
  }
  return Math.round(sum * 100) / 100;
}

/** Whether a waiver stands on the line at all (CZK 0 counts): what a manager can take back on a line that is Pending already. */
export function waiverStands(events: readonly { kind: string; label: string }[], gate: string): boolean {
  let stands = false;
  for (const e of events as readonly { kind: string; label: string; gate?: string }[]) {
    if (e.kind === "releaseGate" && e.label === `${gate}: back to Pending`) stands = false;
    else if (e.kind === "releaseLineWaived" && e.gate === gate) stands = true;
  }
  return stands;
}

/** A selling line of the job, as the "invoiced" pick-list reads it. */
export interface SellingPick {
  sellingId: string;
  description: string;
  amount: number;
  currency: string;
  /** The warehouse charge it was accepted from; "" for the job's other lines. */
  charge: string;
}

/**
 * The job's selling lines in the order the tick offers them (Test Council S4-Q2): for "Storage
 * settled" the accepted storage charge first, then the warehouse's other lines, then the rest.
 */
export function sellingPicks(gate: string, selling: readonly SellingPick[]): SellingPick[] {
  const rank = (l: SellingPick) => (gate === "Storage settled" && l.charge === "storage" ? 0 : l.charge ? 1 : 2);
  return selling.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l);
}

/** The amount a waiver starts from: the storage estimate for "Storage settled" once it is chargeable, else nothing typed. */
export const waiverStartAmount = (gate: string, storage: { chargeableDays: number; estimatedCzk: number } | null | undefined, alreadyWaived = 0): number | null =>
  // Less what is waived on the line already (review B-M2): after the clock set the line back, the next
  // waiver is the days since - the whole estimate again put CZK 3,000 on the month's list for 1,800 given.
  gate === "Storage settled" && storage && storage.chargeableDays > 0 && storage.estimatedCzk > 0 ? Math.max(0, Math.round((storage.estimatedCzk - alreadyWaived) * 100) / 100) : null;
