import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// What a step on a Co-Loading sailing could not do and a person has to put right (Council Outlay 19, T2): "CZLCL1: the
// actual departure was not written - only its Person in Charge can change it". Before, it was said once, in a message that
// went away. Kept with who took the step and when, until somebody ticks it done; the tick keeps who and when too.
export const coLoadingTodoTable = pgTable(
  "co_loading_todo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    sailingId: uuid("sailing_id").notNull(),
    text: text("text").notNull(),
    byId: uuid("by_id"),
    byName: text("by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    doneById: uuid("done_by_id"),
    doneByName: text("done_by_name").notNull().default(""),
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (table) => [index("co_loading_todo_company_id_sailing_id_idx").on(table.companyId, table.sailingId)],
);

export type CoLoadingTodoRecord = typeof coLoadingTodoTable.$inferSelect;
