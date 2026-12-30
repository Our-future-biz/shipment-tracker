import { pgTable, text, integer, boolean, uuid, jsonb, timestamp, index, numeric, foreignKey, check } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { GateCustomsMode, GateCustomsStatus, GateHandling, GateOperationType, GateVisit } from "../interfaces/gate.interfaces";
import { sql } from "drizzle-orm";
import { warehouseTaskTable } from "./warehouseTask.schema";

// Checklist icon state: g done · a pending · r problem · n n/a.
export type GateCheckState = "g" | "a" | "r" | "n";
export type GateChecklist = Record<"ht" | "photos" | "measure" | "vgm" | "seal" | "dg", GateCheckState>;

// One line of the release-gate panel. Release is armed only when every line is OK
// (the empty-return line is ignored for cargo release).
export interface GateReleaseLine {
  g: string;
  s: "OK" | "Pending" | "Blocked";
  note: string;
}

// Transport legs shown on the movement overview: in, out and the CFS haulage.
export interface GateTransportLeg {
  leg: "IN" | "OUT" | "CFS";
  company: string;
  plate: string;
  driver: string;
  phone: string; // driver's phone number
  gateTime: string; // free text or ISO; empty falls back to the gate-in / gate-out stamp
  // Filled by a Trucking trip (expect-arrival / expect-departure): read-only in Warehouse and
  // Shipments, cleared only by that trip's cancel. Absent on legs typed by hand.
  source?: GateTripSource | null;
  // The gate figures (pieces / kg / cbm) the trip of this leg wrote into blank gate figures
  // (expect-arrival, IN leg only). A figure still equal to its value here shows "From trip LCZ…";
  // the trip's cancel clears those still untouched while nothing is stamped.
  figures?: GateLegFigures | null;
}

export interface GateLegFigures {
  colli?: number;
  weightKg?: number;
  measureCbm?: number;
}

/** What a Trucking trip filled (transport leg, pick-up row, dock slot): "From trip LCZ…". */
export interface GateTripSource {
  kind: "trucking";
  tripRef: string;
  /** Trucking's trip kind (PICKUP_RUN, LINEHAUL, DELIVERY_RUN; CUSTOMER_DELIVERY: goods the customer brings, tripRef / tripId are the consignment's), when the trip sent it. */
  tripKind?: string;
  /** Trucking's trip id, when the trip sent it: the marker links to the trip. */
  tripId?: string;
}

// Cargo survey — one record per container ("" = position level when there is none).
export interface GateSurveyLine {
  qty: number | null;
  outerPacking: string;
  visual: string[];
  inner: string[];
}

export interface GateSurvey {
  container: string;
  phase: string;
  damaged: number;
  lost: number;
  lines: GateSurveyLine[];
  driverNote: string;
  warehouseNote: string;
  surveyedAt: string;
  surveyedBy: string;
  /** Id of the phone request that saved it (floor mode), so a replay is recognised. */
  requestId?: string;
}

// One drop / run of the position (WCZ…-1, -2 …), numbered by its order.
export interface GateSubPosition {
  etw: string; // YYYY-MM-DD
  qty: number | null;
  packing: string;
  width: number | null; // cm
  length: number | null; // cm
  height: number | null; // cm
  description: string;
  weight: number | null; // kg
  measure: number | null; // cbm
  totalGross: number | null; // kg
  plate: string; // SPZ
  driver: string;
  transport: string;
  vgm: boolean;
  vgmDate: string;
  storageDays: number | null;
}

// Append-only log of what happened at the gate; stamps are never edited, only added.
export interface GateEvent {
  kind: string;
  label: string;
  at: string;
  by: string;
  detail?: string;
  /** Id of the phone request that made it (floor mode), so a replay is recognised. */
  requestId?: string;
  /** The value the event replaced (e.g. the typed received date a tally tick overwrote), restored when it is voided. */
  previous?: string;
  /** With a seal sent to the Master Job: the shipments whose own seal was another than the one its line held (`previous`). */
  previousOnShipments?: { shipmentId: string; seal: string }[];
  /** With a seal sent to the Master Job: the container number it was sent under, which may be corrected later. */
  container?: string;
  /** A supervisor override: the release gates as they were at that moment. */
  gates?: { g: string; s: string }[];
}

/**
 * Who took the cargo at the WH release (Owl Council 2, C12): the driver's name, the truck's plate,
 * the last characters of the driver's ID document and their signature (a PNG drawn on the screen),
 * with how the plate compared with the trucks announced for the pick-up and, where it differed,
 * why it was let go. Kept with who released and when; taken off with the release when it is voided.
 */
export interface GateHandover {
  driver: string;
  plate: string;
  idLast: string;
  /** data:image/png;base64,… */
  signature: string;
  plateCheck: "matches" | "differs" | "not_announced";
  plateReason: string;
  at: string;
  by: string;
  /** Test Council S5-Q3: when the driver's name, ID characters and signature were erased (12 months after the release). */
  erasedAt?: string;
  /** "differs" against the plate noted on the record by hand, where no truck was announced (Review 5, M4). */
  plateNoted?: boolean;
  /**
   * A manager's mark that this hand-over is needed for a claim (Review 5, M3): the retention leaves the
   * driver's name, ID characters and signature until the mark is taken off.
   */
  keptForClaim?: { by: string; at: string; reason: string } | null;
}

/**
 * An override asked for while the B/L or the pick-up PIN line is open (Owl Council 2, C12): one
 * person asks, a second one confirms. Kept until confirmed or withdrawn.
 */
export interface GateOverrideRequest {
  byUserId: string;
  by: string;
  at: string;
  reason: string;
  /** The open lines that make it a two-person override. */
  lines: string[];
}

// Gate desk row: one expected movement (a position, a delivery run or a container)
// passing the warehouse gate. Carrier, driver and plate are written here once.
export const gateMovementTable = pgTable(
  "warehouse_gate_movement",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    gateRef: text("gate_ref").notNull(),
    warehouseTaskId: uuid("warehouse_task_id"),
    // The shipment whose pick-up PIN releases this outbound cargo, fixed when the row is made (or
    // re-linked by a manager with a reason). While set, the WH release needs the Pick-up PIN line
    // OK even if the task link went away — unlinking the position never skips the PIN.
    pickupShipmentId: uuid("pickup_shipment_id"),
    visit: text("visit").$type<GateVisit>().notNull().default("příjem"), // příjem (in) | výdej (out)
    handling: text("handling").$type<GateHandling>().notNull().default("Import"),
    operationType: text("operation_type").$type<GateOperationType>().notNull().default("LCL consolidation"),
    customsMode: text("customs_mode").$type<GateCustomsMode>().notNull().default("SCP"),
    // The linked shipment's customs procedure as the gate last read it (shipment follow, Refresh, import), mapped as
    // customsModeOf maps it: the "differs from shipment" mark by Customs procedure (mock test WHC-2420). Bookkeeping
    // only - the record's own customsMode is never copied from it. Null until first read (or no shipment).
    shipmentCustomsMode: text("shipment_customs_mode").$type<GateCustomsMode>(),
    customer: text("customer").notNull().default(""),
    customerRef: text("customer_ref").notNull().default(""),
    customerContact: text("customer_contact").notNull().default(""),
    shipmentOwner: text("shipment_owner").notNull().default(""),
    colli: integer("colli").notNull().default(0),
    packing: text("packing").notNull().default(""),
    weightKg: numeric("weight_kg", { precision: 12, scale: 3, mode: "number" }).notNull().default(0),
    measureCbm: numeric("measure_cbm", { precision: 12, scale: 3, mode: "number" }).notNull().default(0),
    customsDocs: text("customs_docs").notNull().default(""),
    mrn: text("mrn").notNull().default(""),
    // The MRN of the document outbound goods leave under - the onward transit, or the declaration
    // that released them - and who recorded it (Owl Council 2, C1 / C3). `mrn` is the arrival's.
    departureMrn: text("departure_mrn").notNull().default(""),
    departureMrnBy: text("departure_mrn_by").notNull().default(""),
    customsStatus: text("customs_status").$type<GateCustomsStatus>().notNull().default("Waiting For Commercial Paperwork"),
    freightMode: text("freight_mode").notNull().default(""),
    loadType: text("load_type").notNull().default(""),
    commodity: text("commodity").notNull().default(""),
    stackable: boolean("stackable"),
    dangerousGoods: boolean("dangerous_goods"),
    customerContactPhone: text("customer_contact_phone").notNull().default(""),
    unNumber: text("un_number").notNull().default(""),
    // Copied from the shipment job when the position was recorded (and by "Refresh from shipment");
    // never synced back - only the gate stamps write to the shipment: its warehouse dates, reference
    // and plate. A person's change of the shipment's ETA (eta) and plate reaches the record too
    // (services/shipmentChanges, lib/shipmentPush).
    jobNumber: text("job_number").notNull().default(""),
    pol: text("pol").notNull().default(""),
    pod: text("pod").notNull().default(""),
    etd: text("etd").notNull().default(""),
    eta: text("eta").notNull().default(""),
    // The shipment's ETA Warehouse/HUB (YYYY-MM-DD; "" for none): when the cargo is due at the
    // warehouse, where ETA above is the vessel's. A copy of the shipment's only - never edited at the
    // gate - kept up to date when it changes there or through its master job (lib/shipmentPush), and
    // by the shipment follow (shipmentFollow.service). "Expected today" goes by it.
    etaWarehouse: text("eta_warehouse").notNull().default(""),
    // The shipment's closing date (cargo cut-off, YYYY-MM-DD), read with its customs status; "" when none.
    closingDate: text("closing_date").notNull().default(""),
    vessel: text("vessel").notNull().default(""),
    voyage: text("voyage").notNull().default(""),
    containerNumber: text("container_number").notNull().default(""),
    sealNumber: text("seal_number").notNull().default(""),
    bookingNumber: text("booking_number").notNull().default(""),
    hblNumber: text("hbl_number").notNull().default(""),
    mblNumber: text("mbl_number").notNull().default(""),
    // Argon2 hash — the PIN itself is never stored or returned.
    pinHash: text("pin_hash"),
    pinTries: integer("pin_tries").notNull().default(0),
    slot: text("slot").notNull().default(""),
    carrier: text("carrier").notNull().default(""),
    driver: text("driver").notNull().default(""),
    plate: text("plate").notNull().default(""),
    status: text("status").notNull().default("Expected"),
    gateIn: timestamp("gate_in", { withTimezone: true }),
    gateOut: timestamp("gate_out", { withTimezone: true }),
    impRelease: timestamp("imp_release", { withTimezone: true }),
    expDraft: timestamp("exp_draft", { withTimezone: true }),
    expReceipt: timestamp("exp_receipt", { withTimezone: true }),
    // Import (výdej) house ticked received at the stripping tally of its container; starts the
    // storage clock (it also sets loadInDate to the Prague day).
    receivedAt: timestamp("received_at", { withTimezone: true }),
    // Export (příjem) cargo that left stuffed in a container: the container's gate-out. Stops the
    // storage clock; the status becomes Released without a WH release.
    leftAt: timestamp("left_at", { withTimezone: true }),
    // → warehouse_container.id: the FK is hand-written in migration 0020 (a schema reference
    // both ways between the two tables would make their TypeScript types circular).
    leftContainerId: uuid("left_container_id"),
    checklist: jsonb("checklist").$type<GateChecklist>().notNull(),
    releaseGates: jsonb("release_gates").$type<GateReleaseLine[]>().notNull(),
    // CFS haulage paperwork.
    cfsCustomsNumber: text("cfs_customs_number").notNull().default(""),
    cfsCustomsProcedure: text("cfs_customs_procedure").notNull().default(""),
    // Legacy: release once picked by hand in the gate log. No longer read or written — release
    // follows the release gates only (migration 0013 cleared the values and logged them).
    releaseStatus: text("release_status").notNull().default(""),
    overridden: boolean("overridden").notNull().default(false),
    refusalLog: text("refusal_log").notNull().default(""),
    overrideLog: text("override_log").notNull().default(""),
    // A two-person override still waiting for its second person (C12); null when none is asked.
    overrideRequest: jsonb("override_request").$type<GateOverrideRequest | null>(),
    // Who took the cargo at the WH release (C12); null before it, and for cargo that left in a box.
    handover: jsonb("handover").$type<GateHandover | null>(),
    loadInDate: text("load_in_date").notNull().default(""), // YYYY-MM-DD
    freeDays: integer("free_days"),
    note: text("note").notNull().default(""),
    events: jsonb("events").$type<GateEvent[]>().notNull(),
    transportLegs: jsonb("transport_legs").$type<GateTransportLeg[]>().notNull().default([]),
    surveys: jsonb("surveys").$type<GateSurvey[]>().notNull().default([]),
    subPositions: jsonb("sub_positions").$type<GateSubPosition[]>().notNull().default([]),
    updatedBy: text("updated_by").notNull().default(""),
    // Archived (soft-deleted) by whom and why; a stamped record is only archived by a manager.
    archivedBy: text("archived_by").notNull().default(""),
    archiveReason: text("archive_reason").notNull().default(""),
    // When the linked shipment's customs status was last read (customs follow).
    shipmentCheckedAt: timestamp("shipment_checked_at", { withTimezone: true }),
  },
  (table) => [
    ...defaultTableIndexes("warehouse_gate_movement", table),
    tenantIndex("warehouse_gate_movement", table),
    index("warehouse_gate_movement_task_idx").on(table.warehouseTaskId),
    foreignKey({ name: "wh_gate_movement_task_fk", columns: [table.warehouseTaskId], foreignColumns: [warehouseTaskTable.id] }).onDelete("restrict"),
    check("wh_gate_movement_visit_check", sql`${table.visit} IN ('příjem', 'výdej')`),
    check("wh_gate_movement_handling_check", sql`${table.handling} IN ('Import', 'Export', 'Domestic')`),
    check("wh_gate_movement_operation_type_check", sql`${table.operationType} IN ('LCL consolidation', 'FCL stuffing', 'FCL stripping', 'FCL transload (cross-stuff)', 'Cargo storage', 'Cargo storage (bonded)', 'Container yard storage')`),
    check("wh_gate_movement_customs_mode_check", sql`${table.customsMode} IN ('SCP', 'JSD', 'T1', 'T2L', 'ATA Carnet', 'RDT', 'C-Goods')`),
    check("wh_gate_movement_customs_status_check", sql`${table.customsStatus} IN ('Waiting For Commercial Paperwork', 'Paperwork Verification Pending', 'Paperwork Verified', 'Under Customs Clearance', 'Customs Cleared/Released')`),
    check("wh_gate_movement_status_check", sql`${table.status} IN ('Expected', 'In Warehouse', 'Released', 'Refused')`),
    check("wh_gate_movement_figures_check", sql`${table.colli} >= 0 AND ${table.weightKg} >= 0 AND ${table.measureCbm} >= 0`),
    index("wh_gate_movement_pickup_shipment_idx").on(table.pickupShipmentId),
  ],
);

export type GateMovementRecord = typeof gateMovementTable.$inferSelect;
export type NewGateMovementRecord = typeof gateMovementTable.$inferInsert;
