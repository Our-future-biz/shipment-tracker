import { sql } from "drizzle-orm";
import type { ReturnRecord, TripCharges, TripExtra } from "../lib/tripCharges";
import type { DocParty } from "../lib/documentTypes";
import { pgTable, text, integer, numeric, date, boolean, jsonb, uuid, timestamp, index, uniqueIndex, check, primaryKey, foreignKey } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { LETTERED_SALES_REFERENCE, PLAIN_SALES_REFERENCE_REPLACEMENT } from "../../../lib/salesReference";
import type {
  CustomerTold,
  ConsignmentScope,
  ConsignmentStatus,
  LastMile,
  LegKind,
  LegStatus,
  LoadInput,
  PricedSide,
  PriceSnapshot,
  PodCondition,
  ConsignmentNotice,
  ServiceLevelCode,
  Stop,
  TripKind,
  TripStatus,
  TripCancelCause,
  PromiseChange,
  CoverRelease,
  ConditionsAcceptance,
  TruckingDocumentKind,
} from "../interfaces/interfaces";
import type { AvizaceRecord } from "../interfaces/avizace.interfaces";

/** TCZ = consignment, LCZ = trip (load), ICZ = internal statement (Phase 6, 4 digits). */
export type TruckingRefSequence = "TCZ" | "LCZ" | "ICZ";

// The last consignment / trip / internal statement number handed out per company, sequence and
// Prague calendar year (TCZ / LCZ + year + six digits, ICZ + year + four digits). One row is bumped atomically per new consignment or trip; the
// row stays locked until the creating transaction ends, so two creates never get one number.
export const truckingRefCounterTable = pgTable(
  "trucking_ref_counter",
  {
    companyId: uuid("company_id").notNull(),
    sequence: text("sequence").$type<TruckingRefSequence>().notNull(),
    year: integer("year").notNull(),
    last: integer("last").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.companyId, table.sequence, table.year] }),
    check("trucking_ref_counter_sequence_check", sql`${table.sequence} IN ('TCZ', 'LCZ', 'ICZ')`),
  ],
);

/** A manager's approval of a margin below the floor. */
export interface StoredMarginApproval {
  byUserId: string;
  byName: string;
  at: string;
  reason: string;
  /** The margin approved (CZK); null when it could not be worked out then. */
  marginCzk: number | null;
}

/** A manager's "Not at this price" to a margin below the floor (Owl Council 4, F7). */
export interface StoredMarginRefusal extends StoredMarginApproval {
  /** The desk asked again with a note: it waits for a manager once more */
  askedAgainAt?: string;
}

/** The customer's price as it stood when an Internal tariff price took its place. */
export interface KeptCustomerPrice {
  price: PriceSnapshot;
  /** A quote's price: its quote and what it was priced for, as it covers only that; null for the others */
  covers: string | null;
}

// One road consignment: what a customer orders us to move, always under a Shipments job
// (shipment_id, another database: bare uuid). FTL = one consignment on one trip; LTL (Phase 5) =
// legs through our warehouse (pick-up run, line haul, delivery run or a partner's delivery), the
// gate-in / gate-out heard from the warehouse.
// Stops and load are jsonb documents written and read as a whole. `status` is derived from the
// stamps and the trip on every write (lib/consignmentRules.ts) and stored for lists. Stamps are
// set once by a guarded UPDATE (… WHERE <stamp>_at IS NULL); a manager may void one (event kept).
// `version` is bumped by every write, so a stale edit is refused.
export const truckingConsignmentTable = pgTable(
  "trucking_consignment",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    ref: text("ref").notNull(),
    shipmentId: uuid("shipment_id").notNull(),
    jobNumber: text("job_number").notNull().default(""),
    customerId: uuid("customer_id").notNull(),
    customerName: text("customer_name").notNull().default(""),
    quoteNumber: text("quote_number"),
    scope: text("scope").$type<ConsignmentScope>().notNull().default("FTL"),
    /** LTL: the customer brings the goods to our warehouse (no pick-up leg) */
    selfDelivered: boolean("self_delivered").notNull().default(false),
    /** LTL: who delivers the last mile; null for FTL */
    lastMile: text("last_mile").$type<LastMile>(),
    partnerHaulierCustomerId: uuid("partner_haulier_customer_id"),
    /** LTL: the gate-in / gate-out at our warehouse as the warehouse confirmed them */
    gateInAt: timestamp("gate_in_at", { withTimezone: true }),
    gateOutAt: timestamp("gate_out_at", { withTimezone: true }),
    /** LTL: the promised date counts from the confirmed gate-in (else it is an estimate) */
    promisedFinal: boolean("promised_final").notNull().default(false),
    /** The first final promise, kept when the promise moves: on-time is measured against it (Owl Council 3, M4 · H10, D11) */
    firstPromisedDate: date("first_promised_date", { mode: "string" }),
    firstPromisedTime: text("first_promised_time"),
    /** Each move of the promise after the first, with its reason and whether the customer was told */
    promiseChanges: jsonb("promise_changes").$type<PromiseChange[]>().notNull().default([]),
    /** What the customer was told of beside the promise's moves: a late or failed delivery, damage, a shortage (Owl Council 4, K17) */
    customerTold: jsonb("customer_told").$type<CustomerTold[]>().notNull().default([]),
    serviceLevel: text("service_level").$type<ServiceLevelCode>(),
    status: text("status").$type<ConsignmentStatus>().notNull().default("BOOKED"),
    pickupDate: date("pickup_date", { mode: "string" }).notNull(),
    pickupTime: text("pickup_time"),
    pickup: jsonb("pickup").$type<Stop>().notNull(),
    delivery: jsonb("delivery").$type<Stop>().notNull(),
    load: jsonb("load").$type<LoadInput>().notNull(),
    promisedDate: date("promised_date", { mode: "string" }),
    /** The Express hour the delivery is promised by ("10:00"), null for a level with none: printed on the order and measured (Owl Council 3, R5 · S2) */
    promisedTime: text("promised_time"),
    chargeableKg: numeric("chargeable_kg", { precision: 12, scale: 2, mode: "number" }),
    sell: jsonb("sell").$type<PriceSnapshot>(),
    sellCzk: numeric("sell_czk", { precision: 14, scale: 2, mode: "number" }),
    /** The customer's price an Internal tariff price stands in for, kept while the job is another department's (D20); null = none */
    customerPrice: jsonb("customer_price").$type<KeptCustomerPrice>(),
    /** The cheapest usable buy price when the consignment was priced (before a trip has its own) */
    estBuyCzk: numeric("est_buy_czk", { precision: 14, scale: 2, mode: "number" }),
    belowFloor: boolean("below_floor").notNull().default(false),
    marginApproval: jsonb("margin_approval").$type<StoredMarginApproval>(),
    /** The last refusal of its margin; an approval takes it away */
    marginRefusal: jsonb("margin_refusal").$type<StoredMarginRefusal>(),
    tripId: uuid("trip_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedBy: text("confirmed_by"),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    pickedUpBy: text("picked_up_by"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredBy: text("delivered_by"),
    podReceivedAt: timestamp("pod_received_at", { withTimezone: true }),
    podReceivedBy: text("pod_received_by"),
    podSource: text("pod_source").$type<"USER" | "HAULIER">(),
    /**
     * Our team's check of the POD (Owl Council 3, R9 · C2): a person looked at it - clean, or with
     * remarks (which opened a delivery exception). A POD the haulier uploads waits for it, and Billing
     * and the haulier's payment wait for it; a user's POD received stamp is checked with it.
     */
    podCheckedAt: timestamp("pod_checked_at", { withTimezone: true }),
    podCheckedBy: text("pod_checked_by"),
    podCheckedByUserId: uuid("pod_checked_by_user_id"),
    /** CLEAN | REMARKS; null for a POD received before the check was asked (counted as checked, migration 0017) */
    podCondition: text("pod_condition").$type<PodCondition>(),
    podRemarks: text("pod_remarks").notNull().default(""),
    /** Every live consignment of the job has its POD: the job went to Billing */
    readyToBillAt: timestamp("ready_to_bill_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by"),
    cancelReason: text("cancel_reason"),
    createdByUserId: uuid("created_by_user_id"),
    /** Phase 6: the job's department (Shipments), refreshed until the POD is in (then frozen) */
    department: text("department").notNull().default(""),
    /** Phase 6: the job is another department's: billed internally (lib/internalRules.ts); frozen once the POD is in */
    internal: boolean("internal").notNull().default(false),
    /** What needs someone's look that no state shows (a price change after the invoice, a credit from the haulier); cleared by a manager */
    notices: jsonb("notices").$type<ConsignmentNotice[]>().notNull().default([]),
    /** Phase 6: the avizace recorded last */
    avizace: jsonb("avizace").$type<AvizaceRecord>(),
    /** The goods went back to the sender after loading (Owl Council 3, R7 · H6); the delivery stop is the sender since */
    returned: jsonb("returned").$type<ReturnRecord>(),
    /** The stop contacts and the delivery notice's contact were removed after the retention period (Owl Council 3, D29) */
    personalDataClearedAt: timestamp("personal_data_cleared_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    ...defaultTableIndexes("trucking_consignment", table),
    tenantIndex("trucking_consignment", table),
    uniqueIndex("trucking_consignment_ref_unique").on(table.companyId, table.ref),
    index("trucking_consignment_shipment_idx").on(table.companyId, table.shipmentId),
    index("trucking_consignment_status_idx").on(table.companyId, table.status, table.pickupDate),
    index("trucking_consignment_trip_idx").on(table.tripId),
    // What is in work (consignmentRepository.inWork): the few not finished, and the finished ones with a notice.
    index("trucking_consignment_in_work_idx").on(table.companyId, table.pickupDate).where(sql`status NOT IN ('READY_TO_BILL', 'CANCELLED') AND deleted_at IS NULL`),
    index("trucking_consignment_notices_idx").on(table.companyId).where(sql`notices <> '[]'::jsonb AND deleted_at IS NULL`),
    // What a period delivered: Reports, the managers' Result and the hauliers' marks (reports.repository deliveredCtes).
    index("trucking_consignment_delivered_idx").on(table.companyId, table.deliveredAt).where(sql`deleted_at IS NULL`),
    // A customer renamed in the Customer Database is written on its consignments (customerLinks).
    index("trucking_consignment_customer_idx").on(table.companyId, table.customerId),
    // The trip table is declared below; the callback runs after the module has loaded.
    foreignKey({ name: "trucking_consignment_trip_fk", columns: [table.tripId], foreignColumns: [truckingTripTable.id] }).onDelete("restrict"),
    // One live consignment per quote (decision 10), however it is priced - from the quote or at an
    // agreed price naming it; a cancelled one frees the quote. The number is compared without the
    // letters of the quote's Freight Mode, as everywhere a quote is looked up (lib/salesReference).
    uniqueIndex("trucking_consignment_quote_unique")
      .on(table.companyId, sql`regexp_replace(${table.quoteNumber}, ${sql.raw(`'${LETTERED_SALES_REFERENCE}'`)}, ${sql.raw(`'${PLAIN_SALES_REFERENCE_REPLACEMENT}'`)})`)
      .where(sql`quote_number IS NOT NULL AND cancelled_at IS NULL AND deleted_at IS NULL`),
    check("trucking_consignment_scope_check", sql`${table.scope} IN ('FTL', 'LTL')`),
    check("trucking_consignment_last_mile_check", sql`${table.lastMile} IS NULL OR ${table.lastMile} IN ('OWN_RUN', 'PARTNER')`),
    check(
      "trucking_consignment_status_check",
      sql`${table.status} IN ('BOOKED', 'PLANNED', 'ORDERED', 'CONFIRMED', 'PICKED_UP', 'AT_HUB', 'ON_LINEHAUL', 'OUT_FOR_DELIVERY', 'DELIVERED', 'POD_RECEIVED', 'READY_TO_BILL', 'CANCELLED')`,
    ),
    check("trucking_consignment_pod_source_check", sql`${table.podSource} IS NULL OR ${table.podSource} IN ('USER', 'HAULIER')`),
    check("trucking_consignment_ref_check", sql`${table.ref} ~ '^TCZ[0-9]{10}$'`),
    // Stamps in order: a later one stands only on the earlier (void the later one first). An LTL
    // consignment the customer brought to our warehouse has a gate-in instead of a pick-up.
    check(
      "trucking_consignment_stamp_order_check",
      sql`(${table.deliveredAt} IS NULL OR ${table.pickedUpAt} IS NOT NULL OR ${table.gateInAt} IS NOT NULL) AND (${table.podReceivedAt} IS NULL OR ${table.deliveredAt} IS NOT NULL) AND (${table.readyToBillAt} IS NULL OR ${table.podReceivedAt} IS NOT NULL)`,
    ),
    check("trucking_consignment_cancelled_check", sql`(${table.status} = 'CANCELLED') = (${table.cancelledAt} IS NOT NULL)`),
    // A POD is checked only once it is in; its condition is one of the two.
    check(
      "trucking_consignment_pod_check_check",
      sql`(${table.podCheckedAt} IS NULL OR ${table.podReceivedAt} IS NOT NULL) AND (${table.podCondition} IS NULL OR ${table.podCondition} IN ('CLEAN', 'REMARKS'))`,
    ),
  ],
);

// One truck run with a subcontracted haulier. FTL: exactly one consignment (through one leg).
// LTL (Phase 5): a pick-up run, line haul or delivery run carrying many legs in `stop_order`; its
// buy price is split over the legs (leg.cost_share_czk). `cost_jobs` / `warehouse_jobs` remember
// which jobs were last sent cost lines / announced to the warehouse, so a job taken off the trip
// gets its lines removed and its expected arrival / departure cancelled. The row is locked FOR
// UPDATE while its legs change. The transport order is part of the trip: its number is the trip ref; sending records
// who and when (e-mail is off, so "recorded only"), the haulier answers through the link or a
// user records the answer. The Pick-up PIN is never stored: only whether one was printed.
export const truckingTripTable = pgTable(
  "trucking_trip",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    ref: text("ref").notNull(),
    kind: text("kind").$type<TripKind>().notNull().default("FTL"),
    status: text("status").$type<TripStatus>().notNull().default("DRAFT"),
    /** LTL: leg ids in the order of the stops */
    stopOrder: jsonb("stop_order").$type<string[]>().notNull().default([]),
    departedAt: timestamp("departed_at", { withTimezone: true }),
    departedBy: text("departed_by"),
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    arrivedBy: text("arrived_by"),
    costJobs: jsonb("cost_jobs").$type<TripJobRef[]>().notNull().default([]),
    warehouseJobs: jsonb("warehouse_jobs").$type<TripJobRef[]>().notNull().default([]),
    haulierCustomerId: uuid("haulier_customer_id").notNull(),
    haulierName: text("haulier_name").notNull().default(""),
    /** The engine's first candidate when the trip was made (null = none); differs from the haulier when the user chose another */
    suggestedHaulierId: uuid("suggested_haulier_id"),
    vehicleTypeCode: text("vehicle_type_code"),
    tractorPlate: text("tractor_plate").notNull().default(""),
    trailerPlate: text("trailer_plate").notNull().default(""),
    driverName: text("driver_name").notNull().default(""),
    driverPhone: text("driver_phone").notNull().default(""),
    plannedPickupDate: date("planned_pickup_date", { mode: "string" }).notNull(),
    /** LTL: the hour our warehouse expects the trip at that day, "HH:MM" (Prague); null = the usual one of its kind (lib/ltlRules) */
    warehouseTime: text("warehouse_time"),
    buy: jsonb("buy").$type<PriceSnapshot>(),
    buyCzk: numeric("buy_czk", { precision: 14, scale: 2, mode: "number" }),
    buyCandidates: jsonb("buy_candidates").$type<PricedSide[]>().notNull().default([]),
    /** A manager changed the buy price after the transport order was sent (owner decision 7): kept out of invoice auto-approval */
    buyRepricedAt: timestamp("buy_repriced_at", { withTimezone: true }),
    buyRepricedBy: text("buy_repriced_by"),
    /** The user ids of who raised the price after the order went out: none of them approves its invoice (Owl Council 4, K20) */
    buyRaisedByUserIds: jsonb("buy_raised_by_user_ids").$type<string[]>().notNull().default([]),
    orderSentAt: timestamp("order_sent_at", { withTimezone: true }),
    orderSentBy: text("order_sent_by"),
    /** Who sent the transport order: updates the haulier's link causes are sent to Shipments as this user */
    orderSentByUserId: uuid("order_sent_by_user_id"),
    orderSentByRole: text("order_sent_by_role"),
    orderRecordedOnly: boolean("order_recorded_only").notNull().default(false),
    orderTo: jsonb("order_to").$type<string[]>().notNull().default([]),
    pinPrinted: boolean("pin_printed").notNull().default(false),
    /** Our company name as printed on the transport order (shown on the haulier's page) */
    ourCompanyName: text("our_company_name").notNull().default(""),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedVia: text("confirmed_via").$type<"LINK" | "USER">(),
    confirmedBy: text("confirmed_by"),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectReason: text("reject_reason"),
    /**
     * The order changed after it was sent (Owl Council 3, R5 · S2): the haulier's confirmation is
     * cleared and the order is to be sent again; what changed ("pick-up date", "load"). Cleared by the next send.
     */
    orderChangedAt: timestamp("order_changed_at", { withTimezone: true }),
    orderChanges: jsonb("order_changes").$type<string[]>().notNull().default([]),
    /** A copy of each order sent - without the PIN and the link - with its fingerprint (Owl Council 3, T8); the bytes in trucking-documents */
    orderCopies: jsonb("order_copies").$type<StoredOrderCopy[]>().notNull().default([]),
    /** A manager released goods worth more than the haulier's cargo cover (Owl Council 3, D25); null = none */
    coverRelease: jsonb("cover_release").$type<CoverRelease>(),
    /** Our carrier conditions the haulier accepted at Confirm, the version kept (Owl Council 3, D27) */
    conditionsAccepted: jsonb("conditions_accepted").$type<ConditionsAcceptance>(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by"),
    cancelReason: text("cancel_reason"),
    /** Why it was cancelled or its haulier swapped (Owl Council 3, M2 · R6): HAULIER counts on the haulier's scorecard */
    cancelCause: text("cancel_cause").$type<TripCancelCause>(),
    createdByUserId: uuid("created_by_user_id"),
    /** What the haulier and the customer are charged for a cancelled trip or a return (Owl Council 3, R7 · H6); null = none */
    charges: jsonb("charges").$type<TripCharges>(),
    /** What we pay the haulier on top of its price, decided on delivery exceptions (Owl Council 3, R8) */
    extras: jsonb("extras").$type<TripExtra[]>().notNull().default([]),
    /** The booking the trip carried when it was cancelled (its job gets the charges) */
    cancelledConsignmentId: uuid("cancelled_consignment_id"),
    /** The driver's name and phone were removed after the retention period (Owl Council 3, D29) */
    personalDataClearedAt: timestamp("personal_data_cleared_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    ...defaultTableIndexes("trucking_trip", table),
    tenantIndex("trucking_trip", table),
    uniqueIndex("trucking_trip_ref_unique").on(table.companyId, table.ref),
    index("trucking_trip_status_idx").on(table.companyId, table.status, table.plannedPickupDate),
    // A haulier's trips: its portal, and its rename in the Customer Database (customerLinks).
    index("trucking_trip_haulier_idx").on(table.companyId, table.haulierCustomerId),
    // The few not finished: what still runs with a haulier (haulierOpenWork.repository).
    index("trucking_trip_open_idx").on(table.companyId, table.plannedPickupDate).where(sql`status NOT IN ('DONE', 'CANCELLED') AND deleted_at IS NULL`),
    // A booking's trips with a charge (a cancellation, a return): read for every delivered consignment of a report.
    index("trucking_trip_charged_idx").on(table.companyId, sql`(charges->>'consignmentId')`).where(sql`charges IS NOT NULL`),
    check("trucking_trip_kind_check", sql`${table.kind} IN ('FTL', 'PICKUP_RUN', 'LINEHAUL', 'DELIVERY_RUN')`),
    check("trucking_trip_status_check", sql`${table.status} IN ('DRAFT', 'ORDERED', 'CONFIRMED', 'IN_TRANSIT', 'DONE', 'CANCELLED')`),
    check("trucking_trip_cancel_cause_check", sql`${table.cancelCause} IS NULL OR ${table.cancelCause} IN ('HAULIER', 'CUSTOMER', 'OURS', 'OTHER')`),
    check("trucking_trip_confirmed_via_check", sql`${table.confirmedVia} IS NULL OR ${table.confirmedVia} IN ('LINK', 'USER')`),
    check("trucking_trip_ref_check", sql`${table.ref} ~ '^LCZ[0-9]{10}$'`),
  ],
);

/** A copy of a transport order sent, as kept on the trip (the bytes in the trucking-documents bucket under storageKey). */
export interface StoredOrderCopy {
  id: string;
  at: string;
  by: string;
  fileName: string;
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  // Kept since Test Council step 3 (all in this JSON, no column): older copies have none of them.
  /** The fingerprint of the PDF the haulier was sent, with its PIN and link (S9-12) */
  sentSha256?: string;
  /** False when the documents store was down at the send: the order went out without its copy (S9-13) */
  kept?: boolean;
  /** Our company as this order printed it, with who sent it: the haulier's own copy says the same whatever changed since (OR30-1210) */
  ourCompany?: DocParty;
  /** What it said, as fingerprints: the copy is handed to the haulier only while the order still says it (lib/orderCopies OrderSays) */
  says?: string;
  truck?: string | null;
  depots?: string | null;
  /** The version of our carrier conditions it carried, 0 = the SSL terms */
  conditions?: number | null;
  /** The days of payment it printed: made again, it says the same */
  paymentDays?: number;
  /** It says that the dispatcher gives the pick-up PIN */
  pinNoted?: boolean;
  /** What this order said: load on, unload by (and by which hour). The haulier's scorecard measures it by these (S9-02) */
  loadOn?: string;
  unloadBy?: string | null;
  unloadByTime?: string | null;
  /** The pick-up day its scorecard counts by: lib/consignmentRules measuredLoadDay (S9-Q3 (c)) */
  measuredLoadOn?: string;
  /** The haulier rejected this order; kept when the order is sent again, so the rejection still counts (S9-09) */
  rejectedAt?: string;
  rejectReason?: string;
  /** The haulier confirmed this order, and our own change of the order then cleared it (lib/orderCopies; Review 4, B minor 4) */
  confirmedAt?: string;
}

/** A job a trip carries (or carried) and one of its consignments (the outbox row's consignment). */
export interface TripJobRef {
  shipmentId: string;
  consignmentId: string;
}

// A consignment's part of the road. FTL: exactly one DIRECT leg per consignment on its trip (a
// cancelled trip's leg is soft-deleted). LTL: PICKUP (origin → our warehouse, unless the customer
// brings the goods), LINEHAUL (our warehouse → a partner's depot) and DELIVERY (→ consignee) by
// `seq` 1 / 2 / 3. A leg waits OPEN until it is on a trip (or, for a partner's delivery, priced
// with the partner), then PLANNED, then DONE.
export const truckingLegTable = pgTable(
  "trucking_leg",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    consignmentId: uuid("consignment_id").notNull(),
    tripId: uuid("trip_id"),
    seq: integer("seq").notNull().default(1),
    kind: text("kind").$type<"DIRECT" | LegKind>().notNull().default("DIRECT"),
    status: text("status").$type<LegStatus>().notNull().default("OPEN"),
    fromText: text("from_text").notNull().default(""),
    toText: text("to_text").notNull().default(""),
    /** The leg's ends as rated (CZ: 5 digits) */
    fromPostcode: text("from_postcode").notNull().default(""),
    toPostcode: text("to_postcode").notNull().default(""),
    haulierCustomerId: uuid("haulier_customer_id"),
    depotSiteId: uuid("depot_site_id"),
    buy: jsonb("buy").$type<PriceSnapshot>(),
    /** A partner delivery's price changed by a manager after the partner was given it: kept out of invoice auto-approval */
    buyRepricedAt: timestamp("buy_repriced_at", { withTimezone: true }),
    buyRepricedBy: text("buy_repriced_by"),
    /** The user ids of who raised the price after the order went out: none of them approves its invoice (Owl Council 4, K20) */
    buyRaisedByUserIds: jsonb("buy_raised_by_user_ids").$type<string[]>().notNull().default([]),
    costShareCzk: numeric("cost_share_czk", { precision: 14, scale: 2, mode: "number" }),
  },
  (table) => [
    ...defaultTableIndexes("trucking_leg", table),
    tenantIndex("trucking_leg", table),
    index("trucking_leg_consignment_idx").on(table.consignmentId),
    index("trucking_leg_trip_idx").on(table.tripId),
    uniqueIndex("trucking_leg_live_unique").on(table.consignmentId, table.seq).where(sql`deleted_at IS NULL`),
    foreignKey({ name: "trucking_leg_consignment_fk", columns: [table.consignmentId], foreignColumns: [truckingConsignmentTable.id] }).onDelete("restrict"),
    foreignKey({ name: "trucking_leg_trip_fk", columns: [table.tripId], foreignColumns: [truckingTripTable.id] }).onDelete("restrict"),
    check("trucking_leg_kind_check", sql`${table.kind} IN ('DIRECT', 'PICKUP', 'LINEHAUL', 'DELIVERY')`),
    check("trucking_leg_status_check", sql`${table.status} IN ('OPEN', 'PLANNED', 'DONE')`),
    // A leg on a trip is planned or done.
    check("trucking_leg_trip_check", sql`${table.tripId} IS NULL OR ${table.status} <> 'OPEN'`),
  ],
);

// The haulier's link to a transport order (confirm / reject, POD upload). Only the SHA-256 of the
// 32-byte random token is stored; the token itself is printed on the transport order once. A
// renewed link revokes the old one.
export const truckingHaulierLinkTable = pgTable(
  "trucking_haulier_link",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    tripId: uuid("trip_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    ...defaultTableIndexes("trucking_haulier_link", table),
    tenantIndex("trucking_haulier_link", table),
    uniqueIndex("trucking_haulier_link_token_unique").on(table.tokenHash),
    index("trucking_haulier_link_trip_idx").on(table.tripId),
    foreignKey({ name: "trucking_haulier_link_trip_fk", columns: [table.tripId], foreignColumns: [truckingTripTable.id] }).onDelete("restrict"),
    check("trucking_haulier_link_hash_check", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

// Files of a consignment (POD, CMR, delivery note, other): metadata here, bytes in the bucket
// trucking-documents under storage_key. content_type is what the bytes are (sniffed), never what
// the client claimed.
export const truckingDocumentTable = pgTable(
  "trucking_document",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    consignmentId: uuid("consignment_id").notNull(),
    kind: text("kind").$type<TruckingDocumentKind>().notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull(),
    source: text("source").$type<"USER" | "HAULIER">().notNull(),
    uploadedByUserId: uuid("uploaded_by_user_id"),
    uploadedBy: text("uploaded_by").notNull().default(""),
    /** A POD the haulier uploaded: its own word on it - CLEAN or REMARKS (null for a user's upload, or one before it was asked) */
    haulierCondition: text("haulier_condition").$type<PodCondition>(),
    haulierRemarks: text("haulier_remarks").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("trucking_document", table),
    tenantIndex("trucking_document", table),
    index("trucking_document_consignment_idx").on(table.consignmentId),
    foreignKey({ name: "trucking_document_consignment_fk", columns: [table.consignmentId], foreignColumns: [truckingConsignmentTable.id] }).onDelete("restrict"),
    check("trucking_document_kind_check", sql`${table.kind} IN ('POD', 'CMR', 'DELIVERY_NOTE', 'ADR_DOCUMENT', 'OTHER')`),
    check("trucking_document_source_check", sql`${table.source} IN ('USER', 'HAULIER')`),
    check("trucking_document_haulier_condition_check", sql`${table.haulierCondition} IS NULL OR ${table.haulierCondition} IN ('CLEAN', 'REMARKS')`),
  ],
);

export type TruckingConsignmentRecord = typeof truckingConsignmentTable.$inferSelect;
export type NewTruckingConsignmentRecord = typeof truckingConsignmentTable.$inferInsert;
export type TruckingTripRecord = typeof truckingTripTable.$inferSelect;
export type NewTruckingTripRecord = typeof truckingTripTable.$inferInsert;
export type TruckingLegRecord = typeof truckingLegTable.$inferSelect;
export type NewTruckingLegRecord = typeof truckingLegTable.$inferInsert;
export type TruckingHaulierLinkRecord = typeof truckingHaulierLinkTable.$inferSelect;
export type TruckingDocumentRecord = typeof truckingDocumentTable.$inferSelect;
export type NewTruckingDocumentRecord = typeof truckingDocumentTable.$inferInsert;

// The warehouse's gate stamps Trucking has heard (topic warehouse-gate-stamped), one row per
// (position, kind, time): a message delivered twice is applied once.
export const truckingGateEventTable = pgTable(
  "trucking_gate_event",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id"),
    positionId: text("position_id").notNull(),
    wczRef: text("wcz_ref").notNull().default(""),
    kind: text("kind").$type<"gateIn" | "gateOut" | "voided">().notNull(),
    stampKind: text("stamp_kind").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull(),
    userId: text("user_id").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("trucking_gate_event", table),
    tenantIndex("trucking_gate_event", table),
    uniqueIndex("trucking_gate_event_unique").on(table.companyId, table.positionId, table.kind, table.at),
    check("trucking_gate_event_kind_check", sql`${table.kind} IN ('gateIn', 'gateOut', 'voided')`),
  ],
);
