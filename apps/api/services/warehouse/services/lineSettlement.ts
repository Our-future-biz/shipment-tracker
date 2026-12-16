import type { GateEvent } from "../schemas/gateMovement.schema";

// How the money lines of the release gates are settled (Owl Council 2, F6): "Storage settled" and
// "Charges" were ticks with no reason - anybody ticked them, and after a hand tick the cockpit went
// silent. That is a waiver nobody approved. A tick now says what happened: invoiced (anybody, with
// the invoice or line it is on), or waived (a manager, with a reason and the amount given away).
// Every waiver is kept for the month's waiver list. Pure.
//
// Test Council, slice S4:
// - S4-04: the month's list counted every waiver ever made - one taken back still stood, a corrected
//   one counted twice. A waiver stands until a person sets its line back to Pending (a manager's to
//   do, as the waiver was); the list shows a taken-back one struck through, outside the total.
// - S4-06: cargo that left within its free time owes no storage, yet the line could only be ticked
//   "invoiced" (users typed "n/a") or waived at CZK 0 by a manager. A third answer: "nothing due",
//   anybody's, taken only while the storage clock shows no chargeable day.
// - S4-Q2 (b): a tick of "Storage settled" remembers the chargeable days it settled, so the line goes
//   back to Pending when the cargo stays on and the days grow (storageSettled.ts); and "invoiced" may
//   name a selling line of the job, picked from the list and checked by the server.

/** The release lines that are settled this way. */
export const SETTLED_GATES: readonly string[] = ["Storage settled", "Charges"];
export const isSettledGate = (gate: string): boolean => SETTLED_GATES.includes(gate);

export const WAIVER_EVENT = "releaseLineWaived";
export const WAIVER_REASON_MIN = 5;
export const REFERENCE_MAX = 100;
export const WAIVER_REASON_MAX = 500;
export const WAIVER_AMOUNT_MAX = 10_000_000;

/** The line of the storage clock: only it can have "nothing due". */
const STORAGE_GATE = "Storage settled";

/** What the tick says. */
export interface SettlementInput {
  /** invoiced | waived | nothing_due (the release-gate request takes only these); anything else is refused in words. */
  how?: string;
  /** Invoiced: the invoice number or the selling line it is on. */
  reference?: string;
  /** Invoiced: the selling line of the job picked from the list (its id); the server checks it and writes the reference. */
  sellingId?: string;
  /** Waived: why. */
  reason?: string;
  /** Waived: the amount given away, in CZK (0 when nothing was due). */
  amountCzk?: number;
}

export type Settlement = { how: "invoiced"; reference: string } | { how: "waived"; reason: string; amountCzk: number } | { how: "nothing_due" };

/**
 * The settlement as it is recorded, or why it is not taken. `chargeableDays`: what the record's
 * storage clock shows now ("nothing due" is true only at 0); left out when it is not known.
 */
export function settlementOf(
  gate: string,
  input: SettlementInput | null | undefined,
  isManager: boolean,
  chargeableDays?: number | null,
): { settlement: Settlement } | { denied: string } | { refused: string } {
  const how = (input?.how ?? "").trim();
  if (how === "nothing_due") {
    if (gate !== STORAGE_GATE) return { refused: `${gate}: say how it is settled — invoiced (name the invoice or the selling line) or waived (a manager, with a reason and the amount)` };
    if (typeof chargeableDays !== "number") return { refused: `${gate}: the storage clock could not be read — say which invoice or selling line it is on` };
    if (chargeableDays > 0) {
      return { refused: `${gate}: ${chargeableDays} chargeable day${chargeableDays === 1 ? " is" : "s are"} due — say which invoice or selling line it is on, or a manager waives it` };
    }
    return { settlement: { how: "nothing_due" } };
  }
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
  const nothingDue = gate === STORAGE_GATE ? ", nothing due (within free time)" : "";
  return { refused: `${gate}: say how it is settled — invoiced (name the invoice or the selling line)${nothingDue} or waived (a manager, with a reason and the amount)` };
}

export const NOTHING_DUE_NOTE = "nothing due: within free time";

// Money as the warehouse's other lines write it (services/storage: "est. CZK 1,240").
const czk = (n: number) => `CZK ${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;

/** The line's note once settled: "invoiced: FV2026001 · Eva" / "waived CZK 1,240 — agreed with sales · Max". */
export const settlementNote = (s: Settlement, by: string): string => {
  const who = by ? ` · ${by}` : "";
  if (s.how === "nothing_due") return `${NOTHING_DUE_NOTE}${who}`;
  return s.how === "invoiced" ? `invoiced: ${s.reference}${who}` : `waived ${czk(s.amountCzk)} — ${s.reason}${who}`;
};

/** Whether a line's stored note says how it was settled (the "Storage settled" line shows it before its storage clock). */
export const isSettlementNote = (note: string | null | undefined): boolean => /^(invoiced: |waived CZK |nothing due: )/.test(note ?? "");

/** Whether a line's stored note says a manager waived it: taking that back is a manager's too (S4-04). */
export const isWaiverNote = (note: string | null | undefined): boolean => /^waived CZK /.test(note ?? "");
export const waiverTakeBackDenied = (gate: string): string => `${gate} was waived by a manager — only a manager takes the waiver back`;

/** The History label of the tick ("Storage settled: OK — invoiced: FV2026001"). It keeps the "<gate>:" start the cockpit reads a hand tick by. */
export const settlementLabel = (gate: string, s: Settlement): string =>
  `${gate}: OK — ${s.how === "invoiced" ? `invoiced: ${s.reference}` : s.how === "waived" ? `waived ${czk(s.amountCzk)}` : "nothing due (within free time)"}`;

/** The History label of a line a person set back to Pending; the waiver list reads a taken-back waiver by it. */
export const backToPendingLabel = (gate: string): string => `${gate}: back to Pending`;

/**
 * The reference of a selling line picked from the job's list ("Warehouse storage WCZ…: 5 days — 1,100 CZK"),
 * as the line's note and History keep it; cut to the reference's length.
 */
export function sellingLineReference(line: { description: string; amount: number; currency: string }): string {
  const money = `${line.amount.toLocaleString("en-GB", { maximumFractionDigits: 2 })} ${line.currency}`;
  const text = (line.description ?? "").trim() || "selling line";
  const room = REFERENCE_MAX - money.length - 3;
  return `${text.length > room ? `${text.slice(0, Math.max(1, room - 1))}…` : text} — ${money}`;
}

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
  /** The line was set back to Pending after this waiver: it no longer stands and is not in the total. */
  takenBack: boolean;
  /** Who took it back, and when (ISO); "" while it stands. */
  takenBackBy: string;
  takenBackAt: string;
}

/**
 * The waivers of `month` (YYYY-MM, by the Prague day they were made on), newest first, with the
 * total of those still standing and how many they are. A waiver stands until a person sets its
 * line back to Pending (the record's History, read in order): corrected - back to Pending, waived
 * again - the first is taken back and only the second counts; withdrawn and then invoiced, none
 * counts (Test Council S4-04). The storage clock setting a line back by itself takes no waiver back:
 * what was given away for the days until then stays given away.
 */
export function waiversOf(
  movements: readonly { id: string; positionRef?: string | null; gateRef: string; jobNumber?: string | null; customer?: string | null; events: readonly GateEvent[] }[],
  month: string,
  dayOf: (at: Date) => string,
): { rows: WaiverRow[]; totalCzk: number; standing: number } {
  const rows: WaiverRow[] = [];
  for (const m of movements) {
    // The waivers standing on each line of this record, as the History is read. More than one stands
    // when the storage clock set the line back and a manager waived the days since on top; a person's
    // "back to Pending" takes back every one of them (review B-M2: it reached only the last, so the
    // first could never be taken back and a corrected second one was counted on top of it).
    const standing = new Map<string, WaiverRow[]>();
    const takeBack = (gate: string, by: string, at: string) => {
      for (const row of standing.get(gate) ?? []) Object.assign(row, { takenBack: true, takenBackBy: by, takenBackAt: at });
      standing.delete(gate);
    };
    for (const e of m.events as readonly WaiverEvent[]) {
      if (e.kind === "releaseGate") {
        for (const gate of SETTLED_GATES) if (e.label === backToPendingLabel(gate)) takeBack(gate, e.by, e.at);
        continue;
      }
      if (e.kind !== WAIVER_EVENT) continue;
      const gate = e.gate ?? "";
      const row: WaiverRow = {
        movementId: m.id,
        ref: m.positionRef || m.gateRef,
        jobNumber: m.jobNumber ?? "",
        customer: m.customer ?? "",
        gate,
        amountCzk: e.amountCzk ?? 0,
        reason: e.detail ?? "",
        by: e.by,
        at: e.at,
        takenBack: false,
        takenBackBy: "",
        takenBackAt: "",
      };
      standing.set(gate, [...(standing.get(gate) ?? []), row]);
      // Listed by the day the waiver was made, whatever became of it.
      if (dayOf(new Date(e.at)).startsWith(month)) rows.push(row);
    }
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  const live = rows.filter((r) => !r.takenBack);
  return { rows, totalCzk: Math.round(live.reduce((sum, r) => sum + r.amountCzk, 0) * 100) / 100, standing: live.length };
}

/**
 * What is waived on one line of a record and still stands, in CZK (review B-M2): every waiver since
 * the last time a person set the line back to Pending. The waiver dialog starts from the storage
 * estimate less this, so a waiver made after the clock set the line back is the days since - not
 * the whole storage a second time (CZK 1,200 at 10 days, then 1,800 for all 15: the list said 3,000).
 */
export function waivedStanding(events: readonly GateEvent[], gate: string): number {
  let sum = 0;
  for (const e of events as readonly WaiverEvent[]) {
    if (e.kind === "releaseGate" && e.label === backToPendingLabel(gate)) sum = 0;
    else if (e.kind === WAIVER_EVENT && e.gate === gate) sum += e.amountCzk ?? 0;
  }
  return Math.round(sum * 100) / 100;
}

/** The History label of a manager taking back the waivers on a line that is Pending already (the clock set it back). The same words, so the list reads it as any take-back. */
export const waiverTakenBackDetail = (amountCzk: number): string => `waiver${amountCzk ? ` of ${czk(amountCzk)}` : ""} taken back`;

/**
 * Why a typed invoice number is not taken for "invoiced", or null (review B-M5; S4-Q2 answer b: "invoiced"
 * names a selling line of the job, picked from the list). Two typed characters passed - "invoiced: ok" -
 * and the cargo left with nothing billed. `jobLines`: how many selling lines the job has; null = the
 * record has no job, or Invoicing could not be asked (then the typed number is taken, as before).
 * A manager may still type one: an invoice made outside the job's lines has no line to pick.
 */
export function typedReferenceRefusal(gate: string, jobLines: number | null, isManager: boolean): string | null {
  if (isManager || jobLines === null || jobLines <= 0) return null;
  return `${gate}: pick the selling line of the job it is on — a typed invoice number is taken from a manager only`;
}

/**
 * Why a tick of "Storage settled" on the record's own storage charge is not taken, or null (review
 * B-M5): the line bills `billedDays`, and with what was set aside as billed elsewhere covers
 * `coveredDays`; the clock shows more. The tick remembered today's days whatever was picked, so the
 * days since were "settled" by a line that does not bill them.
 */
export function storageLineShortRefusal(coveredDays: number, clockDays: number): string | null {
  if (clockDays <= coveredDays) return null;
  const more = clockDays - coveredDays;
  // The storage line is on the job's Selling already, so the card adds nothing to it (one line per charge): the line itself is changed.
  return `Storage settled: the storage line covers ${coveredDays} chargeable day${coveredDays === 1 ? "" : "s"}, the clock shows ${clockDays} — change the line on Costs Breakdown to take in the ${more} day${more === 1 ? "" : "s"} since, or a manager waives them`;
}

/**
 * Why a picked selling line is not taken for this record's money line, or null (review of fix step 4):
 * a line the warehouse added for another gate record of the job bills that record's work - its storage
 * days, its stripping - and the covered-days check reads only the record's own storage line, so it passed.
 */
export function otherRecordLineRefusal(gate: string, pickedRef: string, movementId: string): string | null {
  const [, of] = /^warehouse:([0-9a-f-]{36}):/i.exec(pickedRef ?? "") ?? [];
  if (!of || of.toLowerCase() === movementId.toLowerCase()) return null;
  return `${gate}: that selling line bills another gate record of the job — pick this record's line, or one the job's Selling holds for it`;
}

/** A tick of a money line as History keeps it: `days` = the chargeable days "Storage settled" was settled at. */
export type SettledTickEvent = GateEvent & { days?: number };
