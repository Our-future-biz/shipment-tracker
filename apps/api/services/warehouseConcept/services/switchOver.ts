// The switch-over from the live Warehouse to Warehouse Concept (Owl Council 2, M6 / T2 / T5): go-live
// would have been a code change for every company at once, both warehouses wrote the same received
// and released dates with only a sentence in the help as the guard, and cargo already in stock or
// already released came into the Concept as Expected. Pure rules; the switch itself is one row per
// company (warehouseSwitch.schema), set by a superadmin.

export type WarehouseMode = "live" | "concept";

export interface WarehouseSwitch {
  mode: WarehouseMode;
  /** YYYY-MM-DD (Prague); "" = from the day it was set. */
  cutoverDay: string;
}

export const LIVE_SWITCH: WarehouseSwitch = { mode: "live", cutoverDay: "" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The company works in Warehouse Concept today: switched, and the cut-over day has come. */
export const warehouseSwitched = (s: WarehouseSwitch | null | undefined, today: string): boolean =>
  !!s && s.mode === "concept" && (!s.cutoverDay || s.cutoverDay <= today);

/** Why this switch setting is not saved, or null. */
export function switchRefusal(input: { mode: string; cutoverDay: string }): string | null {
  if (input.mode !== "live" && input.mode !== "concept") return "The warehouse is Live or Concept";
  if (input.cutoverDay && (!DAY.test(input.cutoverDay) || Number.isNaN(Date.parse(`${input.cutoverDay}T00:00:00Z`)))) return "The cut-over day must be a date (YYYY-MM-DD), or empty for now";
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

/** Why a person cannot change a switched job's warehouse dates in Shipments or its live Warehouse sections. */
export const SWITCHED_JOB = "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there";

/**
 * Why a Trucking trip is not announced here: the company's warehouse is the live one. The trip made a
 * position its people could not see, and waited for a gate-in nobody gave (Owl Council 3, R1 · M3 · T2).
 * Trucking asks the switch before it books or plans LTL; this is the warehouse's own door.
 */
export const TRIP_NOT_SWITCHED = "This company's warehouse does not work in Warehouse Concept — a Trucking trip is not announced here";

const dmy = (day: string) => (DAY.test(day.slice(0, 10)) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
