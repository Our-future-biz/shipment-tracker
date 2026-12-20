import { sql } from "drizzle-orm";
import { pgTable, text, uuid, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

export type TruckingEventKind =
  | "settings_updated"
  | "profile_created"
  | "profile_updated"
  | "haulier_blocked"
  | "haulier_unblocked"
  | "haulier_approved"
  | "haulier_certificate_added"
  | "tariff_created"
  | "tariff_updated"
  | "tariff_version_created"
  | "tariff_version_imported"
  | "tariff_version_activated"
  | "tariff_version_discarded"
  | "fuel_index_set"
  // Phase 4: consignments and trips
  | "consignment_created"
  | "consignment_updated"
  | "consignment_cancelled"
  | "margin_approved"
  // Owl Council 4, F7: "Not at this price"
  | "margin_refused"
  | "stamp_set"
  | "stamp_voided"
  // Our team looked at the POD: clean, or with remarks (Owl Council 3, R9 · C2)
  | "pod_checked"
  | "ready_to_bill"
  | "trip_created"
  | "trip_updated"
  | "trip_cancelled"
  | "trip_charges_set"
  | "consignment_returned"
  | "stop_times_recorded"
  | "delivered_across_months"
  | "transport_order_printed"
  | "transport_order_sent"
  | "transport_order_confirmed"
  | "transport_order_rejected"
  | "cmr_printed"
  | "document_uploaded"
  | "document_replaced"
  | "shipment_deleted"
  | "shipment_update_failed"
  | "costs_update_failed"
  // A manager sent failed job updates again (truckingOutbox.service sendAgain)
  | "outbox_sent_again"
  // Phase 5: LTL legs, runs and the warehouse's gate
  | "legs_planned"
  | "trip_legs_changed"
  | "trip_repriced"
  | "trip_stamp_set"
  | "partner_delivery_set"
  | "gate_in"
  | "gate_out"
  | "gate_voided"
  | "manifest_printed"
  | "labels_printed"
  // Phase 6 B: haulier invoices (customerId = the haulier; facts.invoiceId)
  | "haulier_invoice_entered"
  | "haulier_invoice_updated"
  | "haulier_invoice_approved"
  | "haulier_invoice_rejected"
  // Council Outlay 7, step 6b: an approved invoice noted as paid, and that taken back (with a reason)
  | "haulier_invoice_paid"
  | "haulier_invoice_unpaid"
  // Phase 6: avizace, delivery exceptions and internal billing
  | "avizace_recorded"
  | "exception_created"
  | "exception_decided"
  // Owl Council 4, K21: decided by one manager, a second one still has to confirm it
  | "exception_proposed"
  | "exception_closed"
  | "exception_photo_added"
  // Owl Council 4, step 8: what happens to the goods after a failed delivery
  | "exception_next_step"
  | "internal_charged"
  | "internal_reversed"
  | "internal_month_closed"
  // Owl Council 4, F8: the month's haulier accrual stored, by a manager or by the app (no user)
  | "accrual_month_closed"
  // Trucking corrections (M): the job's department, a price change after the invoice, notices
  | "department_changed"
  | "department_change_ignored"
  | "selling_difference_pushed"
  | "haulier_credit_needed"
  | "notice_cleared"
  // Haulier portal (customerId = the haulier; facts.portalUserId)
  | "portal_user_created"
  | "portal_user_reset"
  | "portal_user_disabled"
  | "portal_user_enabled"
  | "portal_password_set"
  | "portal_login"
  | "portal_login_failed"
  | "portal_logout";

/** One changed field: what it was and what it became. */
export interface TruckingFieldChange {
  before: unknown;
  after: unknown;
}

/**
 * A manager's answer to something that waited for one (Council Outlay 16, D15): its line in the bell of whoever booked,
 * entered or prepared it, and on Trucking → Managers → Approvals.
 */
export interface TruckingEventAnswer {
  /** "Margin approved · TCZ2026000001" */
  title: string;
  /** Where it opens */
  href: string;
  /** The users told; never the one who answered */
  to: string[];
  /** The job's Handled By could not be read when it was given (Shipments or the users did not answer): they were not told */
  handlersUnread?: true;
}

export interface TruckingEventPayload {
  changes: Record<string, TruckingFieldChange>;
  reason?: string;
  /** Tariff events: the tariff and (for version events) the version */
  tariffId?: string;
  versionId?: string;
  /** Imported versions: the uploaded file and what reading it found */
  file?: { name: string; sha256: string; errorCount: number; warningCount: number };
  /** Consignment and trip events: the plain-English line the history shows */
  summary?: string;
  answer?: TruckingEventAnswer;
  /** Free facts of consignment and trip events (never a Pick-up PIN: only whether one was printed) */
  facts?: Record<string, unknown>;
}

// What happened in trucking: every settings save, every haulier profile save, block and unblock,
// tariff and tariff version change and fuel index change, and (Phase 4) every consignment and
// trip change, stamp, transport order and document,
// with who did it and the before/after of what changed. Append-only: a trigger (migration 0000)
// refuses UPDATE and DELETE, so there is no updated_at / deleted_at.
export const truckingEventTable = pgTable(
  "trucking_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    kind: text("kind").$type<TruckingEventKind>().notNull(),
    /** The haulier (or tariff owner) the event is about; null for settings, Standard / internal tariffs and the fuel index. */
    customerId: uuid("customer_id"),
    /** Phase 4: the consignment and / or trip the event is about. */
    consignmentId: uuid("consignment_id"),
    tripId: uuid("trip_id"),
    byUserId: uuid("by_user_id"),
    /** Display name at the time */
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    payload: jsonb("payload").$type<TruckingEventPayload>().notNull(),
  },
  (table) => [
    // No tenantIndex (company_id alone): trucking_event_company_at_idx below leads with company_id and serves every
    // query it would, and on this append-only table each index is one more write per event.
    index("trucking_event_customer_idx").on(table.companyId, table.customerId, table.at.desc()),
    index("trucking_event_consignment_idx").on(table.consignmentId, table.at.desc()),
    index("trucking_event_trip_idx").on(table.tripId, table.at.desc()),
    // Trucking → Managers counts the last 7 days every minute (auditCounts).
    index("trucking_event_company_at_idx").on(table.companyId, table.at.desc()),
    // The bell asks every minute for the answers of the last 30 days: only they are in it.
    index("trucking_event_answer_idx").on(table.companyId, table.at.desc()).where(sql`payload -> 'answer' IS NOT NULL`),
    // The prices a manager changed after the order went out (Trucking → Managers → Money).
    index("trucking_event_after_order_idx").on(table.companyId, table.at.desc()).where(sql`payload -> 'facts' ->> 'afterOrder' = 'true'`),
  ],
);

export type NewTruckingEventRecord = typeof truckingEventTable.$inferInsert;
