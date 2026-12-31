import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// A document of ours one of us switched on for a handling agent (Council Outlay 18, B7): with no row here, no agent sees it. It
// names the agent, so a shipment given to another one shows that one nothing. What is read through it is judged again each time
// (repositories/coLoadingAgentFile SHOWN): the document is still there, and its shipment or box is still the agent's. Switched
// off, the row is deleted softly.
export const coLoadingAgentShareTable = pgTable(
  "co_loading_agent_share",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    agentCustomerId: uuid("agent_customer_id").notNull(),
    // Of a shipment (shipment_attachment) or of a Master Job (master_job_document): one of the two.
    shipmentId: uuid("shipment_id"),
    masterJobId: uuid("master_job_id"),
    documentId: uuid("document_id").notNull(),
    sharedById: uuid("shared_by_id"),
    sharedByName: text("shared_by_name").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_share", table),
    tenantIndex("co_loading_agent_share", table),
    index("co_loading_agent_share_agent_idx").on(table.companyId, table.agentCustomerId),
    uniqueIndex("co_loading_agent_share_live_uq").on(table.companyId, table.agentCustomerId, table.documentId).where(sql`deleted_at IS NULL`),
    check("co_loading_agent_share_of_check", sql`(${table.shipmentId} IS NULL) <> (${table.masterJobId} IS NULL)`),
  ],
);

export type CoLoadingAgentShareRecord = typeof coLoadingAgentShareTable.$inferSelect;
