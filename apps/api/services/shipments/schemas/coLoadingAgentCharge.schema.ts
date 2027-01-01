import { sql } from "drizzle-orm";
import { boolean, check, index, integer, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// What a handling agent charges us itself (Council Outlay 18, M3; rules in lib/coLoadingAgentCharge): origin handling, CFS,
// pick-up, a profit share - for one shipment in a box of a service it runs, or for the box. Nothing of it is a cost until
// one of our managers accepts it; the real cost is still the agent's invoice. Kept for good.
export const coLoadingAgentChargeTable = pgTable(
  "co_loading_agent_charge",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    agentCustomerId: uuid("agent_customer_id").notNull(),
    sailingId: uuid("sailing_id").notNull(),
    // The shipment it is for; null for one of a container.
    shipmentId: uuid("shipment_id"),
    // The sailing's container it is for, from 1; 0 for one of a shipment.
    containerNo: integer("container_no").notNull().default(0),
    // The charge of the list (lib/chargeCodes), and its words with the agent's note.
    code: text("code").notNull(),
    what: text("what").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("waiting"),
    // The id of the form it was sent with: a second send of it, after a lost answer, adds nothing.
    requestId: uuid("request_id"),
    askedById: uuid("asked_by_id"),
    askedByName: text("asked_by_name").notNull().default(""),
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    refusedReason: text("refused_reason").notNull().default(""),
    // Accepted once the shipment was invoiced to its customer (Council Outlay 19, F2): the agent reads "Agreed, send your invoice".
    afterInvoicing: boolean("after_invoicing").notNull().default(false),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_charge", table),
    tenantIndex("co_loading_agent_charge", table),
    index("co_loading_agent_charge_service_idx").on(table.companyId, table.serviceId, table.status),
    uniqueIndex("co_loading_agent_charge_request").on(table.companyId, table.agentCustomerId, table.requestId).where(sql`deleted_at IS NULL`),
    check("co_loading_agent_charge_status_check", sql`${table.status} IN ('waiting', 'accepted', 'refused', 'withdrawn')`),
    check("co_loading_agent_charge_amount_check", sql`${table.amount} > 0`),
    check("co_loading_agent_charge_for_check", sql`(${table.shipmentId} IS NULL) = (${table.containerNo} > 0)`),
  ],
);

export type CoLoadingAgentChargeRecord = typeof coLoadingAgentChargeTable.$inferSelect;
