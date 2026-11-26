import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

/** One change of a company's switch, newest last. */
export interface SwitchEvent {
  at: string;
  by: string;
  mode: string;
  cutoverDay: string;
  note: string;
}

// The switch-over (Owl Council 2, M6 / T2 / T5): which warehouse a company works in. One row per
// company; none = "live" (the Warehouse module everybody uses today). "concept" with a cut-over day
// opens Warehouse Concept to the company's users from that day and makes the live Warehouse
// read-only for the jobs that are positions here. Set by a superadmin only; every change is kept.
export const warehouseSwitchTable = pgTable(
  "warehouse_switch",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    mode: text("mode").$type<"live" | "concept">().notNull().default("live"),
    /** YYYY-MM-DD (Prague day) from which the company works in Warehouse Concept; "" = from now. */
    cutoverDay: text("cutover_day").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    events: jsonb("events").$type<SwitchEvent[]>().notNull().default([]),
  },
  (table) => [
    ...defaultTableIndexes("warehouse_switch", table),
    tenantIndex("warehouse_switch", table),
    uniqueIndex("warehouse_switch_company_unique").on(table.companyId).where(sql`deleted_at IS NULL`),
    check("warehouse_switch_mode_check", sql`${table.mode} IN ('live', 'concept')`),
  ],
);

export type WarehouseSwitchRecord = typeof warehouseSwitchTable.$inferSelect;
