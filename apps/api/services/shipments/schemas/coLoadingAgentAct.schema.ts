import { sql } from "drizzle-orm";
import { boolean, check, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// The record between us and a handling agent (Council Outlay 18, T2): what the agent did by itself in our boxes, and what our
// people did that the agent has to know, each in the words of either side. Read by both on the sailing's page and kept for
// good; the bell (what the agent did) and the agent's news (what we did) show its latest. Never changed but for who has seen it.
export const coLoadingAgentActTable = pgTable(
  "co_loading_agent_act",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    // Null for what is about cargo in no box: confirmed, received, on hold.
    sailingId: uuid("sailing_id"),
    // The other sailing of a move.
    toSailingId: uuid("to_sailing_id"),
    // The agent's company it is with; null on a line from before 1 Jan 2027, which the agent is not shown.
    agentCustomerId: uuid("agent_customer_id"),
    // Whose act: "agent" or "ours".
    side: text("side").notNull().default("agent"),
    // What was done (lib/coLoadingAgentRecord ACT_KINDS); "" on a line from before it was kept.
    did: text("did").notNull().default(""),
    // In words, as our people read it.
    text: text("text").notNull(),
    // As the agent reads it: never who of our people did it, nor why within our company. "" when it is not told to the agent.
    agentText: text("agent_text").notNull().default(""),
    // The shipments it was about: their persons in charge and covers are told too.
    shipmentIds: jsonb("shipment_ids").$type<string[]>().notNull().default([]),
    // The agent put dangerous goods in a box by it: the bell marks it (Council Outlay 18, S7).
    dangerous: boolean("dangerous").notNull().default(false),
    byId: uuid("by_id"),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    // How it goes to the agent by e-mail (lib/coLoadingAgentMail MailState): "now" and "daily" wait to be sent, "sent" went at
    // once; "" when it does not: e-mail was off when it was written.
    mail: text("mail").notNull().default(""),
    // The users who took it off their bell.
    seenBy: jsonb("seen_by").$type<string[]>().notNull().default([]),
  },
  (table) => [
    index("co_loading_agent_act_at_idx").on(table.companyId, table.at),
    index("co_loading_agent_act_sailing_idx").on(table.companyId, table.sailingId),
    // The record of the sailing cargo was moved to, and what was said of its cargo while that was in no box.
    index("co_loading_agent_act_to_sailing_idx").on(table.companyId, table.toSailingId).where(sql`${table.toSailingId} IS NOT NULL`),
    index("co_loading_agent_act_no_box_idx").using("gin", table.shipmentIds).where(sql`${table.sailingId} IS NULL`),
    index("co_loading_agent_act_agent_idx").on(table.companyId, table.agentCustomerId, table.at),
    // The e-mails still to send, for the job that looks every minute.
    index("co_loading_agent_act_mail_idx").on(table.at).where(sql`${table.mail} IN ('now', 'daily')`),
    check("co_loading_agent_act_mail_check", sql`${table.mail} IN ('', 'now', 'sent', 'daily')`),
    check("co_loading_agent_act_side_check", sql`${table.side} IN ('agent', 'ours')`),
  ],
);

export type CoLoadingAgentActRecord = typeof coLoadingAgentActTable.$inferSelect;
