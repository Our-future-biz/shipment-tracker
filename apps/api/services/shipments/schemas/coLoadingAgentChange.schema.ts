import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { ChangedCargo } from "../interfaces/interfaces";

// A change, or a cancellation, a handling agent asks for on a booking we accepted already (Council Outlay 18, K2; rules in
// lib/coLoadingAgentChange). The shipment stays as it is until one of our people accepts it. Kept for good.
export const coLoadingAgentChangeTable = pgTable(
  "co_loading_agent_change",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    agentCustomerId: uuid("agent_customer_id").notNull(),
    // The booking: "booking" of co_loading_agent_booking, "cargo" of co_loading_agent_cargo. Once accepted, it holds the new figures.
    source: text("source").notNull(),
    sourceId: uuid("source_id").notNull(),
    shipmentId: uuid("shipment_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("waiting"),
    // The booking as it stood when it was asked, and as it is to be; null for a cancellation.
    was: jsonb("was").$type<ChangedCargo>().notNull(),
    asked: jsonb("asked").$type<ChangedCargo>(),
    note: text("note").notNull().default(""),
    askedById: uuid("asked_by_id"),
    askedByName: text("asked_by_name").notNull().default(""),
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    refusedReason: text("refused_reason").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_change", table),
    tenantIndex("co_loading_agent_change", table),
    index("co_loading_agent_change_service_idx").on(table.companyId, table.serviceId, table.status),
    // One at a time waits for a shipment.
    uniqueIndex("co_loading_agent_change_one_waiting").on(table.companyId, table.shipmentId).where(sql`status = 'waiting' AND deleted_at IS NULL`),
    check("co_loading_agent_change_source_check", sql`${table.source} IN ('booking', 'cargo')`),
    check("co_loading_agent_change_kind_check", sql`${table.kind} IN ('change', 'cancel')`),
    check("co_loading_agent_change_status_check", sql`${table.status} IN ('waiting', 'accepted', 'refused', 'withdrawn')`),
    check("co_loading_agent_change_asked_check", sql`${table.kind} = 'cancel' OR ${table.asked} IS NOT NULL`),
  ],
);

export type CoLoadingAgentChangeRecord = typeof coLoadingAgentChangeTable.$inferSelect;
export type NewCoLoadingAgentChangeRecord = typeof coLoadingAgentChangeTable.$inferInsert;
