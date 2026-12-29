import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// A manager's "All invoices are in" of one box cost of a Co-Loading sailing - its Origin Costs, Ocean
// Freight or Destination Costs (Review 2 money M2, the owner's answer "Yes, add the tick"). The month-end
// accrual list accrues what a cost's invoices are short of its estimate, or the estimates still on its
// Master Job; once a manager confirms that every invoice of the cost is in, nothing more of it is accrued
// and the difference from its estimate is shown as a difference only. The tick holds only while the
// cost's invoices come to exactly what they came to when it was ticked (`invoiced`): an invoice added,
// taken off or changed afterwards lapses it for good, and the cost is judged again (lib/coLoadingBooked):
// invoices that come back to the same amounts do not bring it back, someone ticks it again. One live
// tick per sailing and cost; "Undo" soft-deletes it. Each tick and Undo is also kept in the sailing's
// record of changes (co_loading_box_cost_change, kind "invoices_in").
export const coLoadingInvoicesInTable = pgTable(
  "co_loading_invoices_in",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    sailingId: uuid("sailing_id").notNull(),
    // The box cost: "origin", "ocean" or "destination" (lib/coLoadingBoxCosts BOX_COST_KINDS).
    costKind: text("cost_kind").notNull(),
    // What the cost's invoices came to when it was ticked, in each currency: [{ currency, amount }].
    invoiced: jsonb("invoiced").$type<{ currency: string; amount: number }[]>().notNull(),
    // Who ticked it, as named then, and when.
    confirmedById: uuid("confirmed_by_id"),
    confirmedByName: text("confirmed_by_name").notNull().default(""),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
    // When its invoices were first read as others than it was ticked with; null while it holds.
    lapsedAt: timestamp("lapsed_at", { withTimezone: true }),
  },
  (table) => [
    tenantIndex("co_loading_invoices_in", table),
    // One live tick per sailing and box cost; it also serves reading the live ticks of a month's sailings.
    uniqueIndex("co_loading_invoices_in_one_live").on(table.companyId, table.sailingId, table.costKind).where(sql`deleted_at IS NULL`),
    check("co_loading_invoices_in_cost_kind_check", sql`${table.costKind} IN ('origin', 'ocean', 'destination')`),
  ],
);

export type CoLoadingInvoicesInRecord = typeof coLoadingInvoicesInTable.$inferSelect;
