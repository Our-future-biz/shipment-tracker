// "Ready for pick-up" (Owl Council 2, S9): the call customer service takes most at an import hub is
// "can my driver come?". One state says it: the cargo is in the warehouse, has not left, and every
// release line is clear - all but the driver's pick-up PIN, which is checked when the driver comes,
// and the empty-return line, which never holds cargo. Read from the lines as the WH release reads
// them (releaseGatesFor), so the state can never say ready where the release would refuse. Cargo
// for export leaves in a box, not to a driver: it is never "ready for pick-up". Pure.

import { isDomestic } from "./direction";
import { customsHolds, CUSTOMS_GATE, releaseGatesFor, type TransitInputs } from "./overrideCustoms";
import { PICKUP_PIN_GATE } from "./pickupPin";

export const REFUSED_AT_GATE = "A release was refused at the gate";

export interface PickupReadyInput extends TransitInputs {
  handling?: string | null;
  status: string;
  overridden: boolean;
  releaseGates: { g: string; s: string; note?: string }[];
  gateIn: Date | null;
  receivedAt: Date | null;
  expReceipt: Date | null;
  impRelease: Date | null;
  leftAt: Date | null;
  gateOut: Date | null;
}

/** The cargo is in: received (the receipt or the tally), or, for domestic cargo, its gate-in (its receipt). */
export const cargoIsIn = (m: Pick<PickupReadyInput, "handling" | "gateIn" | "receivedAt" | "expReceipt">): boolean =>
  !!(m.receivedAt ?? m.expReceipt ?? (isDomestic(m.handling) ? m.gateIn : null));

/**
 * What the pick-up still waits for, by the release lines' names; [] when the cargo is ready for
 * pick-up; null when the question does not arise - the cargo is not in yet, has left, or is for export.
 */
export function pickupWaitingFor(m: PickupReadyInput): string[] | null {
  if (m.handling === "Export") return null;
  if (m.impRelease || m.leftAt || m.gateOut) return null;
  if (!cargoIsIn(m)) return null;
  const gates = releaseGatesFor(m, m.releaseGates);
  const refused = m.status === "Refused" ? [REFUSED_AT_GATE] : [];
  // A supervisor's override clears every line but Customs (Q18 (b)).
  if (m.overridden) return customsHolds(gates) ? [...refused, CUSTOMS_GATE] : refused;
  return [...refused, ...gates.filter((x) => x.s !== "OK" && x.g !== PICKUP_PIN_GATE && !/empty return/i.test(x.g)).map((x) => x.g)];
}

/** Ready for pick-up: in, not left, and nothing but the driver's PIN left to check. */
export const readyForPickup = (m: PickupReadyInput): boolean => pickupWaitingFor(m)?.length === 0;
