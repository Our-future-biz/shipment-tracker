import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

/** One change of a company's switch, newest last. */
export interface TruckingSwitchEvent {
  at: string;
  by: string;
  mode: string;
  cutoverDay: string;
  /** The pilot people as they were set: their names ("" list = all the company's people) */
  people: string[];
  /** Of them, who does the finance work (Test Council X-Q2); absent on a change made before finance was named */
  finance?: string[];
  note: string;
}

// The company switch (Owl Council 3, T6 · D5): whether a company works in Trucking Concept. One row per company;
// none = "off" (superadmins only, as the prototype). "on" with a cut-over day opens Trucking to the company's
// pilot people from that day - the named users, or all the company's admins, managers and users when none is
// named (D1: one desk first). Set by a superadmin only; every change is kept.
export const truckingSwitchTable = pgTable(
  "trucking_switch",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    mode: text("mode").$type<"off" | "on">().notNull().default("off"),
    /** YYYY-MM-DD (Prague day) from which the company works in Trucking; "" = from now. */
    cutoverDay: text("cutover_day").notNull().default(""),
    /** The pilot people (user ids); empty = every admin, manager and user of the company. */
    pilotUserIds: jsonb("pilot_user_ids").$type<string[]>().notNull().default([]),
    /**
     * Who of the pilot people does the finance work (user ids; Test Council X-Q2): entering haulier invoices, approving
     * above 50,000 CZK, Mark paid and the Pohoda export are Trucking pages, open to pilot people only - so finance is
     * named with the desk, and "Ready for the go" says when nobody is.
     */
    financeUserIds: jsonb("finance_user_ids").$type<string[]>().notNull().default([]),
    updatedBy: text("updated_by").notNull().default(""),
    events: jsonb("events").$type<TruckingSwitchEvent[]>().notNull().default([]),
  },
  (table) => [
    ...defaultTableIndexes("trucking_switch", table),
    tenantIndex("trucking_switch", table),
    uniqueIndex("trucking_switch_company_unique").on(table.companyId).where(sql`deleted_at IS NULL`),
    check("trucking_switch_mode_check", sql`${table.mode} IN ('off', 'on')`),
  ],
);

export type TruckingSwitchRecord = typeof truckingSwitchTable.$inferSelect;
