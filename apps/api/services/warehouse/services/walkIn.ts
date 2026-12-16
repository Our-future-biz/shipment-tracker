import type { GateHandling, GateVisit } from "../interfaces/gate.interfaces";
import { visitOfHandling } from "./direction";
import { pragueDate } from "./storage";

// An unannounced truck recorded at the gate (walk-in), from the office or the warehouse phone
// (owner decisions D3 / D4, 30 Nov 2026). Pure, tested in walkIn.test.ts.

/** In: the truck brings cargo. Out: the truck comes to collect cargo. */
export type WalkInDirection = "In" | "Out";

export const WALK_IN_DIRECTIONS: readonly WalkInDirection[] = ["In", "Out"];

/**
 * Handling and gate visit of a walk-in, agreeing as everywhere else (visitOfHandling): a truck that
 * brings cargo is an inbound visit (příjem, Export), one that collects is outbound (výdej, Import).
 */
export function walkInDirection(direction: WalkInDirection): { handling: GateHandling; visit: GateVisit } {
  const handling: GateHandling = direction === "Out" ? "Import" : "Export";
  return { handling, visit: visitOfHandling(handling) };
}

/**
 * The status a walk-in is born with. Its gate-in is stamped at once (the truck is at the gate), and
 * the status follows the stamps as everywhere (statusAfterVoid: a gate-in → In Warehouse): for a
 * truck that brings cargo, the cargo is in; for one that collects, the cargo it collects is inside
 * and not yet released.
 */
export const WALK_IN_STATUS = "In Warehouse";

/** "WALKIN-YYMMDD-" of the Prague day of `at`. */
export function walkInRefPrefix(at: Date): string {
  return `WALKIN-${pragueDate(at).slice(2).replace(/-/g, "")}-`;
}

/**
 * The next walk-in ref of the day: one above the highest number among the refs already taken with
 * this prefix (archived ones too), three digits at least. Plain ASCII, so Code 128 B prints it.
 */
export function nextWalkInRef(prefix: string, taken: readonly string[]): string {
  let last = 0;
  for (const ref of taken) {
    if (!ref.startsWith(prefix)) continue;
    const rest = ref.slice(prefix.length);
    if (/^\d+$/.test(rest)) last = Math.max(last, Number(rest));
  }
  return `${prefix}${String(last + 1).padStart(3, "0")}`;
}

/** The note kept on the record: what was scanned or typed at the gate, and the clerk's own words. */
export function walkInNote(plate: string, note: string): string {
  return [plate ? `Scanned / typed at the gate: ${plate}` : "", note].filter(Boolean).join("\n");
}
