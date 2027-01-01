import { sql } from "drizzle-orm";
import { check, date, integer, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ChecklistDue } from "../interfaces/interfaces";

// A company's Co-Loading settings: one row per company, written when a manager first
// changes them. A company without a row plans with the starting figure (lib/coLoadingSettings).
export const coLoadingSettingTable = pgTable(
  "co_loading_setting",
  {
    // Bare uuid of auth.company.id; there is no cross-database foreign key.
    companyId: uuid("company_id").primaryKey(),
    // The share of a box's inside volume planned with, in whole percent (Council Outlay 12, D2 and D3).
    planningVolumePct: integer("planning_volume_pct").notNull(),
    // The steps of a sailing's checklist, for an import and for an export service (Council Outlay 14,
    // C5, D12); null while the company uses the starting list (lib/coLoadingLog).
    checklistImport: jsonb("checklist_import").$type<string[]>(),
    checklistExport: jsonb("checklist_export").$type<string[]>(),
    // When those steps are due (Council Outlay 19, K13; lib/coLoadingChecklistDue): one line for each step that has a day.
    checklistImportDue: jsonb("checklist_import_due").$type<ChecklistDue[]>(),
    checklistExportDue: jsonb("checklist_export_due").$type<ChecklistDue[]>(),
    // The day the waiting lists count from (Owl Council 2, L3): a shipment made before it waits for
    // no box - it was handled before Co-Loading was. Null: every shipment not yet departed counts.
    waitingFrom: date("waiting_from", { mode: "string" }),
    // How many days a clear sanctions screening counts for in Co-Loading (Council Outlay 19, C8); null: a year, as everywhere else.
    screeningValidDays: integer("screening_valid_days"),
    updatedById: uuid("updated_by_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("co_loading_setting_planning_pct_check", sql`${table.planningVolumePct} BETWEEN 50 AND 100`), check("co_loading_setting_screening_days_check", sql`${table.screeningValidDays} BETWEEN 30 AND 365`)],
);

export type CoLoadingSettingRecord = typeof coLoadingSettingTable.$inferSelect;
