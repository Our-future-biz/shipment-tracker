import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// A new box a handling agent proposes on its import service (owner's request, 31 Dec 2026): the facts of a sailing,
// which it becomes when one of our people approves it. Until then nothing can be put in it.
export const coLoadingBoxProposalTable = pgTable(
  "co_loading_box_proposal",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    agentCustomerId: uuid("agent_customer_id").notNull(),
    status: text("status").notNull().default("waiting"),
    // As a sailing keeps them (schemas/coLoadingSailing).
    vessel: text("vessel").notNull(),
    voyage: text("voyage").notNull().default(""),
    pol: text("pol").notNull(),
    pod: text("pod").notNull(),
    hub: text("hub").notNull(),
    containerType: text("container_type").notNull(),
    containerCount: integer("container_count").notNull().default(1),
    cutoffDate: date("cutoff_date", { mode: "string" }),
    departureDate: date("departure_date", { mode: "string" }),
    // The agent's words to us.
    note: text("note").notNull().default(""),
    // The id of the form it was sent with: a second send of it, after a lost answer, adds nothing.
    requestId: uuid("request_id"),
    proposedById: uuid("proposed_by_id"),
    proposedByName: text("proposed_by_name").notNull().default(""),
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    refusedReason: text("refused_reason").notNull().default(""),
    // The sailing it became.
    sailingId: uuid("sailing_id"),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_box_proposal", table),
    tenantIndex("co_loading_box_proposal", table),
    index("co_loading_box_proposal_service_idx").on(table.companyId, table.serviceId, table.status),
    uniqueIndex("co_loading_box_proposal_request").on(table.companyId, table.agentCustomerId, table.requestId).where(sql`deleted_at IS NULL`),
    check("co_loading_box_proposal_status_check", sql`${table.status} IN ('waiting', 'approved', 'refused', 'withdrawn')`),
  ],
);

export type CoLoadingBoxProposalRecord = typeof coLoadingBoxProposalTable.$inferSelect;
