// "Ready for pick-up" (Owl Council 2, S9): the call customer service takes most at an import hub is
// "can my driver come?". One state says it: the cargo is in the warehouse, has not left, and every
// release line is clear - all but the driver's pick-up PIN, which is checked when the driver comes,
// and the empty-return line, which never holds cargo. Read from the lines as the WH release reads
// them (releaseGatesFor), so the state can never say ready where the release would refuse. Cargo
// for export leaves in a box, not to a driver: it is never "ready for pick-up". Pure.

import { isDomestic } from "./direction";
import { customsHolds, CUSTOMS_GATE, releaseGatesFor, type TransitInputs } from "./overrideCustoms";
import { PICKUP_PIN_GATE } from "./pickupPin";
import { pragueDayStart } from "./storage";
import { typedReceivedDay } from "./voidTakeBack";

export const REFUSED_AT_GATE = "A release was refused at the gate";

export interface PickupReadyInput extends TransitInputs {
  handling?: string | null;
  status: string;
  overridden: boolean;
  releaseGates: { g: string; s: string; note?: string }[];
  gateIn: Date | null;
  receivedAt: Date | null;
  expReceipt: Date | null;
  /** The "Received in warehouse" day (YYYY-MM-DD), as typed on the record or set by its receipt. */
  loadInDate?: string | null;
  /** Its receipt is the tick at the stripping tally of its container (houses.ts tallyRequired): a typed day is none then. */
  tallyDue?: boolean;
  impRelease: Date | null;
  leftAt: Date | null;
  gateOut: Date | null;
}

/**
 * When the cargo was received: its receipt or tally, else - import cargo in no container to tally - the
 * start of the "Received in warehouse" day typed on its record, which the WH release takes for its
 * receipt too (houses.ts looseReceivedOkSql, houseBlocksRelease). Null while it is not received.
 */
export function receivedWhen(m: Pick<PickupReadyInput, "visit" | "receivedAt" | "expReceipt" | "loadInDate" | "tallyDue">): Date | null {
  const typed = m.tallyDue ? "" : typedReceivedDay(m);
  return m.receivedAt ?? m.expReceipt ?? (typed ? pragueDayStart(typed) : null);
}

/** The cargo is in: received (the receipt, the tally or the typed day), or, for domestic cargo, its gate-in (its receipt). */
export const cargoIsIn = (m: Pick<PickupReadyInput, "visit" | "handling" | "gateIn" | "receivedAt" | "expReceipt" | "loadInDate" | "tallyDue">): boolean =>
  !!(receivedWhen(m) ?? (isDomestic(m.handling) ? m.gateIn : null));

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

// ---- Test Council S5-01: "ready" also asks the money, as the WH release does ----
// The lines alone said "ready" for a prepayment job not paid (an LCL import starts with Charges and
// Storage OK), and the gate then refused the truck. The record's card and the customer's page now
// ask the release's own verdict for the shipment, as a plain user with no reason would get it.

/** The name the pick-up waits under while the prepayment stop would refuse the release. */
export const PAYMENT_WAIT = "Payment (on prepayment and not paid)";
/** ... and while nobody could say whether the job is paid: never "ready" on an unknown. */
export const PAYMENT_UNCHECKED_WAIT = "Payment (could not be checked)";

/** How the release's prepayment stop stands for a pick-up: clear, held, or not known. */
export type PickupPayment = "clear" | "held" | "unchecked";

/**
 * The stop's verdict for a plain user, read for the pick-up. `asked`: Invoicing answered; `unchecked`:
 * the release would go through with part of the payment not checked.
 */
export function pickupPaymentOf(verdict: { refusal: string } | { override: unknown }, asked: boolean, unchecked: boolean): PickupPayment {
  if ("refusal" in verdict) return asked ? "held" : "unchecked";
  return unchecked || !asked ? "unchecked" : "clear";
}

/** What the pick-up waits for, with the money: only cargo the lines call ready is asked about. */
export function withPayment(waitingFor: string[] | null, payment: PickupPayment | null): string[] | null {
  if (!waitingFor || waitingFor.length > 0 || !payment || payment === "clear") return waitingFor;
  return [payment === "held" ? PAYMENT_WAIT : PAYMENT_UNCHECKED_WAIT];
}

// ---- Test Council S5-02: who collects the cargo ----
// "Ready for pick-up" asked the customer for a haulier and a plate also where we deliver the cargo
// ourselves. The shipment's Pick-up section now says who collects; a Trucking trip on the OUT leg or
// in the pick-up rows says "us" by itself. Until somebody says, the customer is told only that the
// cargo is in our warehouse.

/** Who takes the cargo from the warehouse: the customer (or their haulier), we deliver it, or not said. */
export type PickupCollection = "customer" | "us" | "unknown";

/** The stored choice of the Pick-up section, read safely. */
export const collectionOf = (stored: unknown): "customer" | "us" | "" => (stored === "customer" || stored === "us" ? stored : "");

/** `byTrip`: a Trucking trip is planned to take it (the OUT leg, or a pick-up row, is the trip's). */
export const pickupCollection = (stored: unknown, byTrip: boolean): PickupCollection => (byTrip ? "us" : collectionOf(stored) || "unknown");
