// The switch-over from the live Warehouse to Warehouse Concept (Owl Council 2, M6 / T2 / T5): go-live
// would have been a code change for every company at once, both warehouses wrote the same received
// and released dates with only a sentence in the help as the guard, and cargo already in stock or
// already released came into the Concept as Expected. Pure rules; the switch itself is one row per
// company (warehouseSwitch.schema), set by a superadmin.

import { isRealYmd } from "../../../lib/businessDate";

export type WarehouseMode = "live" | "concept";

export interface WarehouseSwitch {
  mode: WarehouseMode;
  /** YYYY-MM-DD (Prague); "" = from the day it was set. */
  cutoverDay: string;
}

export const LIVE_SWITCH: WarehouseSwitch = { mode: "live", cutoverDay: "" };

/**
 * The company's positions that still hold or expect cargo, as the switch-over card shows them
 * before the switch is changed (Test Council S4-03 / S4-13 / X-Q1): switching to the Concept fences
 * each of their jobs - prototype ones too; switching back to Live closes them to the company's people.
 */
export interface SwitchPositions {
  /** Not released and not gone in a container. */
  open: number;
  /** Of those: cargo in the warehouse. */
  inStock: number;
  /** Of those: still expected. */
  expected: number;
}

export function switchPositions(byStatus: readonly { status: string; n: number }[]): SwitchPositions {
  const of = (status: string) => byStatus.filter((r) => r.status === status).reduce((n, r) => n + r.n, 0);
  return { open: byStatus.reduce((n, r) => n + r.n, 0), inStock: of("In Warehouse"), expected: of("Expected") };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The company works in Warehouse Concept today: switched, and the cut-over day has come. */
export const warehouseSwitched = (s: WarehouseSwitch | null | undefined, today: string): boolean =>
  !!s && s.mode === "concept" && (!s.cutoverDay || s.cutoverDay <= today);

/** Why this switch setting is not saved, or null. */
export function switchRefusal(input: { mode: string; cutoverDay: string }): string | null {
  if (input.mode !== "live" && input.mode !== "concept") return "The warehouse is Live or Concept";
  // A day that exists (2026-02-31 is refused: parsed, it rolled over into March).
  if (input.cutoverDay && !isRealYmd(input.cutoverDay)) return "The cut-over day must be a date (YYYY-MM-DD), or empty for now";
  return null;
}

/**
 * The roles of a company that work in Warehouse Concept once the company is switched (each endpoint
 * keeps the roles it names). "warehouse" is the warehouse hand's account (Owl Council 2, M5): it
 * reaches nothing else in the app (lib/warehouseRole).
 */
export const SWITCHED_ROLES: readonly string[] = ["admin", "manager", "user", "warehouse"];

/**
 * Why a call to Warehouse Concept's own endpoints is refused, or null: a superadmin always goes
 * through (the prototype, and preparing a company's carry-over before its cut-over day); a
 * company's own people once the company is switched.
 */
export function warehouseConceptCallRefusal(role: string | null | undefined, switched: boolean): string | null {
  if (role === "superadmin") return null;
  if (switched && SWITCHED_ROLES.includes(role ?? "")) return null;
  return "Warehouse Concept is not open to your account.";
}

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

// ---------- The carry-over kept up to date until the cut-over day (Test Council S4-03) ----------
// A position took its shipment's Warehouse Received day only when it was made, and released cargo
// was refused only at that moment. But the stock is carried over BEFORE the cut-over day, while the
// live Warehouse still works the jobs: cargo it received meanwhile stayed "Expected" here (the floor
// then received it again and wrote a new received day over the real one - free time restarted, days
// of storage lost), and cargo it released meanwhile stayed "In Warehouse" for good (ghost stock, a
// storage clock that never stopped, charges to bill that kept growing). The follow, which reads each
// open position's shipment every few minutes, now takes those two days in - for a position nobody
// has worked here yet, of a company set to Warehouse Concept.

/** History kinds that say the position was worked in Warehouse Concept: a stamp, a receipt, a tally, their voids, or a day the gate wrote to the shipment. */
export const WORKED_HERE_EVENTS: readonly string[] = [
  "gateIn",
  "gateOut",
  "impRelease",
  "expDraft",
  "expReceipt",
  "stampVoided",
  "voided",
  "received",
  "released",
  "positionReceived",
  "positionReceiptVoided",
  "tallyReceived",
  "tallyNotArrived",
  "tallyVoided",
  "leftInContainer",
  "leftInContainerVoided",
  "shipmentUpdated",
  "shipmentUpdateFailed",
  "shipmentUpdateRetry",
  "shipmentUpdateCancelled",
];
export const CARRIED_OVER_EVENT = "carriedOver";

/** A position as the carry-over reads it. */
export interface CarriedPosition {
  /** The received day the record holds: its "Received in warehouse" day (outbound), the day of its gate-in (inbound); "" when none. */
  receivedDay: string;
  events: readonly { kind: string }[];
  /** lastWorkedDay of its events; needed only for a position worked here. */
  lastWorkedDay?: string;
}

export interface CarryAgain {
  /** The shipment's Warehouse Received day to take in ("" = nothing to take: the record holds it, or the shipment has none). */
  received: string;
  /** The shipment's Warehouse Released day: the cargo left the live Warehouse ("" = still there). */
  released: string;
  /** The position was worked here before: only a later release is carried (the off-and-on-again leg). */
  worked?: boolean;
}

/** The Prague day of the last event that says the position was worked here; "" when it never was. */
export function lastWorkedDay(events: readonly { kind: string; at?: string }[], dayOfTime: (at: Date) => string): string {
  let last = "";
  for (const e of events) {
    if (!WORKED_HERE_EVENTS.includes(e.kind) || !e.at) continue;
    const time = new Date(e.at);
    if (Number.isNaN(time.getTime())) continue;
    const day = dayOfTime(time);
    if (day > last) last = day;
  }
  return last;
}

const dayOf = (value: string | null | undefined): string => {
  const day = (value ?? "").trim().slice(0, 10);
  return DAY.test(day) ? day : "";
};

/**
 * What a position brought in earlier still takes from its shipment, or null: nothing to do. Only a
 * position nobody has worked here - its own stamp, receipt or tally always stands, and a day the
 * gate itself wrote to the shipment is not read back as the live Warehouse's (a voided gate release
 * leaves its day there). A received day typed here by a person and never carried is kept too.
 */
export function carryAgain(p: CarriedPosition, s: CarriedShipment): CarryAgain | null {
  const released = dayOf(s.warehouseReleasedDate);
  if (p.events.some((e) => WORKED_HERE_EVENTS.includes(e.kind))) {
    // Worked here, the company went back to Live, the live Warehouse released the cargo, and the company
    // was switched on again (review B-M1): the position stayed In Warehouse for good. A Released day
    // LATER than the day of the last stamp, receipt, tally or gate write made here was not written by
    // this gate (its own release, also a voided one, is never later than that) - it is carried in.
    const last = p.lastWorkedDay ?? "";
    return released && last && released > last ? { received: "", released, worked: true } : null;
  }
  const live = carriedReceivedDay(s);
  const carriedBefore = p.events.some((e) => e.kind === CARRIED_OVER_EVENT);
  // Taken when the record has no day yet, or holds an older carried one (the live day was corrected).
  const received = live && live !== p.receivedDay && (!p.receivedDay || carriedBefore) ? live : "";
  return received || released ? { received, released } : null;
}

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

/** The History line of a day carried in after the import ("Carried over from the Warehouse: received 28.11.2026"). */
export const carriedAgainLabel = (c: CarryAgain): string =>
  c.released
    ? `Carried over from the Warehouse: released ${dmy(c.released)} — ${c.worked ? "released in the live Warehouse while the company worked there" : "the cargo left before the cut-over"}`
    : `Carried over from the Warehouse: received ${dmy(c.received)}`;

/** Why a person cannot change a switched job's warehouse dates in Shipments or its live Warehouse sections. */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";

/**
 * Why a Trucking trip is not announced here: the company's warehouse is the live one. The trip made a
 * position its people could not see, and waited for a gate-in nobody gave (Owl Council 3, R1 · M3 · T2).
 * Trucking asks the switch before it books or plans LTL; this is the warehouse's own door.
 */
export const TRIP_NOT_SWITCHED = "This company's warehouse does not work in Warehouse Concept — a Trucking trip is not announced here";

const dmy = (day: string) => (DAY.test(day.slice(0, 10)) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
