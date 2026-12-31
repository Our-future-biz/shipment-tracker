import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// A file a handling agent sends us (Council Outlay 18, B7; rules in lib/coLoadingAgentFile): of one of its shipments, or of a box.
// It is no document of ours until one of us accepts it: a copy then goes to the shipment's or the Master Job's Documents, with
// "agent:<id>" as its source_ref. Kept for good; the bytes of one the agent withdrew are removed.
export const coLoadingAgentFileTable = pgTable(
  "co_loading_agent_file",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    agentCustomerId: uuid("agent_customer_id").notNull(),
    // The box it is of; of a shipment's file, the box the shipment was in when it was sent, or null.
    sailingId: uuid("sailing_id"),
    // The shipment it is of; null for one of the box.
    shipmentId: uuid("shipment_id"),
    // What the agent says it is (lib/coLoadingAgentFile AGENT_FILE_KINDS).
    kind: text("kind").notNull(),
    note: text("note").notNull().default(""),
    fileName: text("file_name").notNull(),
    // What its bytes are, not what the browser said.
    fileType: text("file_type").notNull(),
    fileSize: bigint("file_size", { mode: "number" }).notNull(),
    // Of its bytes: the same file sent twice for the same place is one while it waits.
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull(),
    status: text("status").notNull().default("waiting"),
    askedById: uuid("asked_by_id"),
    askedByName: text("asked_by_name").notNull().default(""),
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    refusedReason: text("refused_reason").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_file", table),
    tenantIndex("co_loading_agent_file", table),
    index("co_loading_agent_file_service_idx").on(table.companyId, table.serviceId, table.status),
    index("co_loading_agent_file_agent_idx").on(table.companyId, table.agentCustomerId, table.createdAt),
    uniqueIndex("co_loading_agent_file_waiting_uq")
      .on(table.companyId, table.agentCustomerId, sql`COALESCE(${table.shipmentId}, ${table.sailingId})`, table.kind, table.sha256)
      .where(sql`status = 'waiting' AND deleted_at IS NULL`),
    check("co_loading_agent_file_status_check", sql`${table.status} IN ('waiting', 'accepted', 'refused', 'withdrawn')`),
    check("co_loading_agent_file_of_check", sql`${table.shipmentId} IS NOT NULL OR ${table.sailingId} IS NOT NULL`),
  ],
);

export type CoLoadingAgentFileRecord = typeof coLoadingAgentFileTable.$inferSelect;
