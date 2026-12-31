import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { AgentBookingMore, AgentCharge, AgentChargesLogEntry } from "../interfaces/interfaces";

// Cargo a handling agent asks to put in a sailing's box, in the agent portal (owner's request, 29 Dec 2026). It is
// not a shipment: it takes its space in the box while it waits, and becomes one only when our people accept it.
export const coLoadingAgentBookingTable = pgTable(
  "co_loading_agent_booking",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    sailingId: uuid("sailing_id").notNull(),
    // The agent's company in the Customer Database (its account's agent_customer_id), as it was when booked.
    agentCustomerId: uuid("agent_customer_id").notNull(),
    // nominated: our customer's cargo. routed: the agent's own, paid by it.
    kind: text("kind").notNull(),
    status: text("status").notNull().default("waiting"),
    // A nominated booking may be one of our shipments that names the agent; null for cargo we do not have yet. Once accepted: the shipment it became.
    shipmentId: uuid("shipment_id"),
    shipper: text("shipper").notNull().default(""),
    consignee: text("consignee").notNull().default(""),
    // The agent's own number for it.
    reference: text("reference").notNull().default(""),
    cargoDescription: text("cargo_description").notNull().default(""),
    colli: integer("colli").notNull(),
    weightKg: numeric("weight_kg", { precision: 12, scale: 1 }).notNull(),
    volumeCbm: numeric("volume_cbm", { precision: 12, scale: 3 }).notNull(),
    dangerous: boolean("dangerous").notNull().default(false),
    adrUn: text("adr_un").notNull().default(""),
    adrClass: text("adr_class").notNull().default(""),
    // What a shipment is declared with beside them: its proper shipping name and packing group ("I", "II", "III", or "none" where the
    // goods have none), and whether the agent said that it is, or is not, dangerous: false on a row from before it was asked.
    adrProperName: text("adr_proper_name").notNull().default(""),
    adrPackingGroup: text("adr_packing_group").notNull().default(""),
    dangerousStated: boolean("dangerous_stated").notNull().default(false),
    // Packages, Incoterm, ready date, contact, notify party, order numbers and a remark (lib/coLoadingBooking); null on a row from before they were asked.
    more: jsonb("more").$type<AgentBookingMore>(),
    // On a routed booking: what we earn from the agent (revenue) and what we collect from the consignee for it (collectable).
    charges: jsonb("charges").$type<AgentCharge[]>().notNull().default([]),
    // Every version of them, by whom and when, and which one we accepted (Council Outlay 18, M2). From 31 Dec 2026 on.
    chargesLog: jsonb("charges_log").$type<AgentChargesLogEntry[]>().notNull().default([]),
    // Made by the form when it opens and kept over a retry: a send whose answer was lost is not booked twice. Null from a page that sends none.
    requestId: uuid("request_id"),
    createdById: uuid("created_by_id"),
    createdByName: text("created_by_name").notNull().default(""),
    // Who of our people accepted or refused it, when, and the reason: always given with a refusal, and on an acceptance once the sailing is closed for cargo.
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionReason: text("decision_reason").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_booking", table),
    tenantIndex("co_loading_agent_booking", table),
    index("co_loading_agent_booking_sailing_idx").on(table.companyId, table.sailingId, table.status),
    // A shipment waits in one booking at a time.
    uniqueIndex("co_loading_agent_booking_one_shipment").on(table.companyId, table.shipmentId).where(sql`status = 'waiting' AND deleted_at IS NULL`),
    uniqueIndex("co_loading_agent_booking_request").on(table.companyId, table.agentCustomerId, table.requestId).where(sql`deleted_at IS NULL`),
    check("co_loading_agent_booking_kind_check", sql`${table.kind} IN ('nominated', 'routed')`),
    check("co_loading_agent_booking_status_check", sql`${table.status} IN ('waiting', 'accepted', 'refused', 'withdrawn')`),
  ],
);

export type CoLoadingAgentBookingRecord = typeof coLoadingAgentBookingTable.$inferSelect;
export type NewCoLoadingAgentBookingRecord = typeof coLoadingAgentBookingTable.$inferInsert;
