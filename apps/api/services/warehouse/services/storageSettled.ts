import type { GateEvent, GateReleaseLine } from "../schemas/gateMovement.schema";
import { isDomestic } from "./direction";
import { movementStorage, type StorageMovement } from "./storage";

// "Storage settled" goes back to Pending once storage is charged (Council Outlay 5, decision 19).
// The line is born OK for LCL and Domestic cargo, so cargo past its free days could leave with
// the storage never settled. When the storage clock of outbound cargo still here turns Chargeable
// and nobody has ticked the line by hand, it is set to Pending (logged), as the Customs line
// follows the customs status. A person's tick (OK or back to Pending) always stands. Pure (tested
// in tests/storageSettled.test.ts); the write is storageSettled.service.ts.

//
// Test Council S4-Q2 (b): "a person's tick always stands" let cargo ticked "invoiced" on day 9 stay
// three more weeks and leave with those weeks never settled. A tick now remembers the chargeable
// days it settled (lineSettlement: `days` on its History event); once the storage clock shows more,
// the line goes back to Pending again, saying how many days were settled and how many there are.
// A tick from before this rule carries no days and stands as it always did.

export const STORAGE_SETTLED_GATE = "Storage settled";
export const STORAGE_REOPENED_EVENT = "storageSettledReopened";
export const STORAGE_REOPENED_NOTE = "storage chargeable — settle it before the release";
/** The line went back because the days grew past what a person settled; it may happen again after the next tick. */
export const STORAGE_GREW_EVENT = "storageSettledGrew";

export type StorageLineRecord = StorageMovement & {
  visit: string;
  handling?: string | null;
  impRelease: Date | null;
  leftAt: Date | null;
  releaseGates: GateReleaseLine[];
  events: GateEvent[];
};

/** A person ticked the "Storage settled" line (OK or back to Pending) at some point. */
const tickedByHand = (events: GateEvent[]) => events.some((e) => e.kind === "releaseGate" && e.label.startsWith(`${STORAGE_SETTLED_GATE}:`));

/** The chargeable days the last tick of the line settled; null when nobody ticked it, or the tick is from before days were kept. */
export function settledDays(events: readonly GateEvent[]): number | null {
  const last = [...events].reverse().find((e) => e.kind === "releaseGate" && e.label.startsWith(`${STORAGE_SETTLED_GATE}:`)) as (GateEvent & { days?: number }) | undefined;
  return last && last.label.startsWith(`${STORAGE_SETTLED_GATE}: OK`) && typeof last.days === "number" ? last.days : null;
}

/** Why the record's "Storage settled" line is to go back to Pending now, or null. */
export function storageReopening(m: StorageLineRecord, now = new Date()): { grown: false } | { grown: true; settled: number; days: number } | null {
  if (m.impRelease || m.leftAt) return null;
  // Inbound cargo has no WH release: its release gates are not used.
  if (m.visit !== "výdej" && !isDomestic(m.handling)) return null;
  const line = m.releaseGates.find((g) => g.g === STORAGE_SETTLED_GATE);
  if (!line || line.s !== "OK") return null;
  const storage = movementStorage(m, now);
  if (tickedByHand(m.events)) {
    // Settled by a person at so many days: only more days than that open it again.
    const settled = settledDays(m.events);
    return settled !== null && storage.chargeableDays > settled ? { grown: true, settled, days: storage.chargeableDays } : null;
  }
  if (m.events.some((e) => e.kind === STORAGE_REOPENED_EVENT)) return null;
  return storage.state === "Chargeable" ? { grown: false } : null;
}

/** The record's "Storage settled" line is to go back to Pending now. */
export const storageLineToReopen = (m: StorageLineRecord, now = new Date()): boolean => storageReopening(m, now) !== null;

const daysText = (n: number) => `${n} chargeable day${n === 1 ? "" : "s"}`;
/**
 * The line's note once the days grew past what was settled. `said`: what the line said until then
 * ("invoiced: FV2026001 · Eva") - kept in the note, so the person at the release sees what is
 * already invoiced or waived and settles only the rest (review B-M4).
 */
export const storageGrewNote = (settled: number, days: number, said = ""): string =>
  `storage grew to ${daysText(days)} — ${settled} settled${said.trim() ? ` (${said.trim()})` : ""}, settle the rest before the release`;
/** Whether a stored note is that one: the line shows it before the storage clock's words, as it shows a settlement. */
export const isStorageGrewNote = (note: string | null | undefined): boolean => /^storage grew to /.test(note ?? "");
/** The History label of that. */
export const storageGrewLabel = (settled: number, days: number): string => `Storage settled back to Pending — storage grew to ${daysText(days)} (${settled} settled)`;

/** The release gates with the "Storage settled" line back to Pending. */
export const reopenedGates = (gates: GateReleaseLine[], note = STORAGE_REOPENED_NOTE): GateReleaseLine[] =>
  gates.map((g) => (g.g === STORAGE_SETTLED_GATE ? { ...g, s: "Pending" as const, note } : g));
