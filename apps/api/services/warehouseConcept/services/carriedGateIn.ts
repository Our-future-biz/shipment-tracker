import type { GateEvent } from "../schemas/gateMovement.schema";
import { CARRIED_OVER_EVENT } from "./switchOver";
import { takeBackSettledEvent } from "./voidTakeBack";

/**
 * Whether the gate-in a void clears was only carried over from Shipments (warehouseImport, linkedRecord /
 * carryAgain: an inbound record takes the shipment's Warehouse Received day as its gate-in) and never
 * stamped here: the record was carried over and has no gate-in of its own in its History. Such a gate-in
 * wrote nothing to the shipment - the day was set in Shipments - so it has no outbox row and is not a
 * stamp from before the outbox (mock test WHC-2479).
 */
export function gateInCarriedOver(kind: string, m: { visit?: string | null; gateIn?: Date | null; events: readonly { kind: string }[] }): boolean {
  return (
    kind === "gateIn" &&
    m.visit !== "výdej" &&
    !!m.gateIn &&
    m.events.some((e) => e.kind === CARRIED_OVER_EVENT) &&
    !m.events.some((e) => e.kind === "gateIn")
  );
}

/** The History line of such a void: the shipment's day was set in Shipments, and the void leaves it (no "may need correcting", nothing to dismiss). */
export function carriedDayKeptEvent(day: string, at: string, by: string): GateEvent {
  return { ...takeBackSettledEvent({ which: "received", day }, { takenBack: false, holds: day, typed: true }, at), by };
}
