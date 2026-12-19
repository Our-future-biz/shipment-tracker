import { sql } from "drizzle-orm";
import { date, numeric, pgTable, text, timestamp, uuid, index, check, uniqueIndex } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { shipmentTable } from "./shipment.schema";
import type { AnyClaimStatus, ClaimKind } from "../interfaces/interfaces";

// Claims of a shipment. "cargo" is a claim on the shipment itself (the state the cargo
// arrived in); "cost" is a claim we raise against a supplier's invoice. A shipment can
// have several of each.
export const shipmentClaimTable = pgTable(
  "shipment_claim",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id").notNull().references(() => shipmentTable.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ClaimKind>().notNull(),

    // Claim on the shipment
    cargoState: text("cargo_state").notNull().default(""), // Damaged | Incomplete | Undamaged | Lost
    note: text("note").notNull().default(""),
    // The day the carrier or supplier was given notice. Of a cargo claim: the day the carrier was
    // notified (its "carrier notified on", step 6, D20) - the time limits count from delivery to it.
    noticeDate: date("notice_date", { mode: "string" }),

    // Claim on costs
    supplier: text("supplier").notNull().default(""),
    invoiceNumber: text("invoice_number").notNull().default(""),
    reason: text("reason").notNull().default(""),
    amount: text("amount").notNull().default(""), // disputed amount, with currency (as typed, before claimAmount)
    // The supplier invoice the claim is raised against: a supplier_invoice of the invoicing service
    // (another database, so no foreign key). An open claim holds that invoice's payment there.
    supplierInvoiceId: uuid("supplier_invoice_id"),
    // The amount claimed, of either kind (a cargo claim's "claimed amount" too, step 6).
    claimAmount: numeric("claim_amount", { precision: 14, scale: 2 }),
    claimCurrency: text("claim_currency").notNull().default(""),
    // A claim on costs: open = disputed with the supplier · accepted = the supplier agreed (a credit
    // note is expected) · rejected = the supplier refused it · withdrawn = we dropped it.
    // A cargo claim (step 6, D20): open · notified (the carrier) · with_insurer · settled · rejected
    // · withdrawn. Each kind has its own (the check below).
    status: text("status").$type<AnyClaimStatus>().notNull().default("open"),
    // When and by whom (e-mail) it was closed (cost: accepted, rejected, withdrawn; cargo: settled,
    // rejected, withdrawn); empty while open.
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by").notNull().default(""),

    // Claim on the shipment, step 6 (Council Outlay 11, D20): who looks after it (a user of the
    // company; their e-mail kept as they were then, as a note keeps its author), the day the insurer
    // was told, and what was settled.
    ownerUserId: uuid("owner_user_id"),
    ownerName: text("owner_name").notNull().default(""),
    insurerNotifiedOn: date("insurer_notified_on", { mode: "string" }),
    // The carrier was told after the notice deadline and a manager confirmed that the insurer knows (Owl Council 4, K26):
    // until then the claim stays on the managers' pages. Taken back when the day the carrier was told changes.
    lateNoticeConfirmedAt: timestamp("late_notice_confirmed_at", { withTimezone: true }),
    lateNoticeConfirmedBy: text("late_notice_confirmed_by").notNull().default(""),
    settledAmount: numeric("settled_amount", { precision: 14, scale: 2 }),
    settledCurrency: text("settled_currency").notNull().default(""),

    // A claim against a haulier decided in Trucking (Owl Council 3, D15): the delivery exception it came
    // from - one claim each, ever (a retried send finds it, a deleted one too) - and the haulier. Its
    // status here decides the haulier's invoice in Trucking: open holds it, accepted is taken off it (or
    // owed back on a credit note), rejected and withdrawn leave the full price.
    truckingExceptionId: uuid("trucking_exception_id"),
    haulierCustomerId: uuid("haulier_customer_id"),
    // Of such a claim: the manager who last changed its status or amount here, or deleted it. Given up here, its full
    // price is due - and Trucking refuses that manager the approval of the payment, so nobody both gives a claim up and
    // releases the money alone (Test Council S7-02). Null while nobody has.
    decisionByUserId: uuid("decision_by_user_id"),
    // A cargo claim opened on the job by a damage or shortage recorded in Trucking (Owl Council 3, S5): the
    // exception it came from - one claim each, ever (a retried send finds it). A job that already had an open
    // cargo claim keeps that one instead (the chat line says so) and nothing is written here.
    truckingCargoExceptionId: uuid("trucking_cargo_exception_id"),
  },
  (table) => [
    ...defaultTableIndexes("shipment_claim", table),
    tenantIndex("shipment_claim", table),
    index("shipment_claim_shipment_id_idx").on(table.shipmentId),
    check("shipment_claim_kind_check", sql`${table.kind} IN ('cargo', 'cost')`),
    // Each kind its own statuses (widened in step 6 for the cargo claims' life).
    check(
      "shipment_claim_status_check",
      sql`(${table.kind} = 'cost' AND ${table.status} IN ('open', 'accepted', 'rejected', 'withdrawn')) OR (${table.kind} = 'cargo' AND ${table.status} IN ('open', 'notified', 'with_insurer', 'settled', 'rejected', 'withdrawn'))`,
    ),
    // One claim per Trucking exception, a deleted one included: a send repeated never files it twice.
    uniqueIndex("shipment_claim_trucking_exception_unique")
      .on(table.companyId, table.truckingExceptionId)
      .where(sql`trucking_exception_id IS NOT NULL`),
    uniqueIndex("shipment_claim_trucking_cargo_exception_unique")
      .on(table.companyId, table.truckingCargoExceptionId)
      .where(sql`trucking_cargo_exception_id IS NOT NULL`),
    // The claims of a supplier invoice, read by Accounts Payable.
    index("shipment_claim_supplier_invoice_idx")
      .on(table.companyId, table.supplierInvoiceId)
      .where(sql`supplier_invoice_id IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export type ShipmentClaimRecord = typeof shipmentClaimTable.$inferSelect;
export type NewShipmentClaimRecord = typeof shipmentClaimTable.$inferInsert;
