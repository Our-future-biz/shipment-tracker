import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// What managers changed on a Co-Loading service or in the company's Co-Loading settings, kept (owner's
// decision, 29 Dec 2026): a service closed, reopened or edited, a sailing removed from it, the planning
// share, a checklist, the day the waiting lists count from. A sailing's own changes stand in its own
// record (co_loading_box_cost_change). Never updated, never deleted.
export const coLoadingChangeTable = pgTable(
  "co_loading_change",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    // Null for a change of the company's settings.
    serviceId: uuid("service_id"),
    // What changed (lib/coLoadingChange CHANGE_KINDS), with the old and the new value as text; "" for none.
    kind: text("kind").notNull(),
    oldValue: text("old_value").notNull().default(""),
    newValue: text("new_value").notNull().default(""),
    changedById: uuid("changed_by_id"),
    changedByName: text("changed_by_name").notNull().default(""),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("co_loading_change_service_idx").on(table.companyId, table.serviceId, table.changedAt)],
);

export type CoLoadingChangeRecord = typeof coLoadingChangeTable.$inferSelect;
