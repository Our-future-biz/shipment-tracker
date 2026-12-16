// Rules of the import into Warehouse (Owl Council 2, M6 / T2 / T5): cargo already in stock came
// into the Concept as Expected, and cargo already released came in at all. Pure rules.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What the import reads of a shipment to carry it over. */
export interface CarriedShipment {
  jobNumber?: string | null;
  warehouseReceivedDate?: string | null;
  warehouseReleasedDate?: string | null;
}

/**
 * Why a shipment is not imported as a position, or null: one the warehouse already released has
 * no cargo left to receive or release - importing it made a position "Expected" for cargo long gone.
 */
export function importRefusal(s: CarriedShipment): string | null {
  const released = (s.warehouseReleasedDate ?? "").trim();
  return released ? `Already released from the warehouse on ${dmy(released)} — there is no cargo left to bring in` : null;
}

/** The day the live Warehouse received the shipment's cargo (YYYY-MM-DD), carried into its position; "" when it has none. */
export const carriedReceivedDay = (s: CarriedShipment): string => {
  const day = (s.warehouseReceivedDate ?? "").trim().slice(0, 10);
  return DAY.test(day) ? day : "";
};

export const CARRIED_OVER_EVENT = "carriedOver";

const dayOf = (value: string | null | undefined): string => {
  const day = (value ?? "").trim().slice(0, 10);
  return DAY.test(day) ? day : "";
};

/** The Warehouse Received / Released days this gate itself gave a shipment, by any of its records. */
export interface GateDays {
  received: readonly string[];
  released: readonly string[];
}

/** History kinds of a record's own arrival stamped here (an inbound gate-in, the export draft or receipt): a carried gate-in has none. */
const OWN_ARRIVAL_EVENTS: readonly string[] = ["gateIn", "expDraft", "expReceipt"];
/** History kinds of a record's own departure here: the WH release, or the container it left in. A carried release has none. */
const OWN_DEPARTURE_EVENTS: readonly string[] = ["impRelease", "leftInContainer"];

/**
 * The days a record of the shipment stands stamped on by its own stamps here - its receipt, tally or inbound
 * gate-in, its WH release or the container it left in - as the shipment was told them (the Prague day). A day
 * the carry-over took from the shipment is no stamp of its own and is not one.
 */
export function ownStampDays(
  m: { visit?: string | null; gateIn?: Date | null; receivedAt?: Date | null; impRelease?: Date | null; leftAt?: Date | null; events: readonly { kind: string }[] },
  dayOfTime: (at: Date) => string,
): { received: string; released: string } {
  const has = (kinds: readonly string[]) => m.events.some((e) => kinds.includes(e.kind));
  const arrived = m.receivedAt ?? (m.visit !== "výdej" && m.gateIn && has(OWN_ARRIVAL_EVENTS) ? m.gateIn : null);
  const left = m.impRelease ?? m.leftAt ?? null;
  return { received: arrived ? dayOfTime(arrived) : "", released: left && has(OWN_DEPARTURE_EVENTS) ? dayOfTime(left) : "" };
}

/**
 * The shipment as the carry-over may read it (review of Test Council system-26): without a Warehouse Received
 * or Released day this gate gave it itself. A shipment has several gate records - a split pick-up, a second
 * truck - and the day record A's own WH release (or receipt) wrote to the shipment was read on record B as the
 * live Warehouse's: B, still on the floor, turned Released, its storage stopped and its own WH release - the
 * PIN, the hand-over, the customs check - was refused. `gate`: the days the gate's outbox wrote to the
 * shipment, with the days another record of it stands stamped on here.
 */
export function withoutGateDays(s: CarriedShipment, gate: GateDays): CarriedShipment {
  const received = dayOf(s.warehouseReceivedDate);
  const released = dayOf(s.warehouseReleasedDate);
  return {
    ...s,
    warehouseReceivedDate: received && gate.received.includes(received) ? "" : s.warehouseReceivedDate,
    warehouseReleasedDate: released && gate.released.includes(released) ? "" : s.warehouseReleasedDate,
  };
}

/** Why a person cannot change a job with a position's warehouse dates in Shipments or its live Warehouse sections. */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";

const dmy = (day: string) => (DAY.test(day.slice(0, 10)) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
