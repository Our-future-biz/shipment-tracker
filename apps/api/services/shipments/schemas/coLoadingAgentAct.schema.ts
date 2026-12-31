import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// What a handling agent did by itself in our boxes (owner's request, 31 Dec 2026): shipments put in, taken out, moved,
// marked, a box closed. It takes effect at once, so our people are told in the bell. Never changed but for who has seen it.
export const coLoadingAgentActTable = pgTable(
  "co_loading_agent_act",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    sailingId: uuid("sailing_id").notNull(),
    // In words, as the bell shows it (lib/coLoadingAgentQueue actWords).
    text: text("text").notNull(),
    // The shipments it was about: whoever confirmed one of them is told too.
    shipmentIds: jsonb("shipment_ids").$type<string[]>().notNull().default([]),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    // The users who took it off their bell.
    seenBy: jsonb("seen_by").$type<string[]>().notNull().default([]),
  },
  (table) => [index("co_loading_agent_act_at_idx").on(table.companyId, table.at)],
);
