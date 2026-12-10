// Which of a gate record's fields are copies of its shipment, and which of them the warehouse made its own
// (owner, 9 Dec 2026: "it does not reflect the data from shipments"). A record linked to a shipment copies
// its customer, cargo, freight mode, Load Type, places, dates, vessel, container and B/L numbers when it is
// made (copiedFields) - and follows the shipment from then on, as "Refresh from shipment" copies them, while
// the record is not settled. A field the warehouse typed itself is its own: a line "Edited at the gate" in the
// record's History names it, and the shipment's later values pass it by. The figures the gate checks (pieces,
// weight, volume, packing, container, seal) are the gate's once it stamped them, as the refresh keeps them. Pure.

import type { GateEvent } from "../schemas/gateMovement.schema";

/** The History line that marks fields the warehouse typed itself; its detail lists their keys. */
export const GATE_EDITED_EVENT = "gateEdited";

/** The copied fields as the History names them. */
export const COPIED_FIELD_LABELS: Record<string, string> = {
  customer: "customer",
  customerRef: "customer ref",
  customerContact: "customer contact",
  shipmentOwner: "shipment owner",
  colli: "colli",
  packing: "packing",
  weightKg: "weight",
  measureCbm: "measure",
  freightMode: "freight mode",
  loadType: "load type",
  commodity: "commodity",
  jobNumber: "job number",
  pol: "Port of Loading",
  pod: "Port of Discharge",
  etd: "ETD",
  eta: "ETA",
  etaWarehouse: "ETA warehouse",
  closingDate: "closing date",
  vessel: "vessel",
  voyage: "voyage",
  containerNumber: "container",
  sealNumber: "seal",
  bookingNumber: "booking",
  hblNumber: "HBL",
  mblNumber: "MBL",
};

/**
 * The copied fields a gate save changes, as keys: those the warehouse makes its own. The job number, the
 * ETA Warehouse/HUB and the shipment owner are never taken as the gate's own - the first two are the
 * shipment's alone, and the owner has its own rules and History line.
 */
export function gateEditedKeys(before: Readonly<Record<string, unknown>>, patch: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(COPIED_FIELD_LABELS).filter(
    (k) => !["jobNumber", "etaWarehouse", "shipmentOwner"].includes(k) && patch[k] !== undefined && String(patch[k] ?? "") !== String(before[k] ?? ""),
  );
}

/** The History line for fields the warehouse typed itself. */
export function gateEditedEvent(keys: readonly string[], at: string, by: string): GateEvent {
  return { kind: GATE_EDITED_EVENT, label: `Edited at the gate: ${keys.map((k) => COPIED_FIELD_LABELS[k] ?? k).join(", ")}`, at, by, detail: keys.join(",") };
}

/** The fields the warehouse typed itself on this record, from its History. */
export function gateOwnFields(events: readonly Pick<GateEvent, "kind" | "detail">[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const e of events ?? []) if (e.kind === GATE_EDITED_EVENT) for (const k of (e.detail ?? "").split(",")) if (k.trim()) out.add(k.trim());
  return out;
}

const FIGURES = ["colli", "weightKg", "measureCbm"] as const;

/**
 * What the shipment follow passes by on a record: the fields the warehouse typed (gateOwnFields), the figures
 * taken from the remeasurement, the figures a Trucking trip announced and the record still holds
 * (`tripFigures`, tripSource tripFiguresOf), and a Shipment Owner a manager changed here. A person's
 * "Refresh from shipment" still takes them all.
 */
export function followKeeps(
  m: Readonly<Partial<Record<(typeof FIGURES)[number], number>>> & { events?: readonly Pick<GateEvent, "kind" | "detail">[] | null },
  tripFigures: Readonly<Partial<Record<(typeof FIGURES)[number], number>>> | null,
): Set<string> {
  const keep = gateOwnFields(m.events);
  for (const e of m.events ?? []) {
    if (e.kind === "gateFiguresFromRemeasurement") for (const k of FIGURES) keep.add(k);
    if (e.kind === "shipmentOwnerChanged") keep.add("shipmentOwner");
  }
  for (const k of FIGURES) if (tripFigures?.[k] !== undefined && tripFigures[k] === m[k]) keep.add(k);
  return keep;
}
