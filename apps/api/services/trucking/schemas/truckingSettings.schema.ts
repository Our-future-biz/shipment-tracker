import { sql } from "drizzle-orm";
import { pgTable, text, integer, jsonb, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type {
  AdrSafetyAdviser,
  CarrierConditions,
  ChargeableFactors,
  HubAddress,
  MarginFloor,
  RetentionRun,
  ServiceLevelSetting,
  TransportOrderTexts,
  VehicleTypeSetting,
  WaitingFreeTime,
} from "../interfaces/interfaces";

// Trucking settings: one row per company, each part a jsonb document. Everyone may read them;
// only a manager changes them. Every save bumps `version`, so a stale save is refused, and is
// written to trucking_event. No row yet = the defaults (lib/settingsRules.ts).
export const truckingSettingsTable = pgTable(
  "trucking_settings",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceLevels: jsonb("service_levels").$type<ServiceLevelSetting[]>().notNull(),
    vehicleTypes: jsonb("vehicle_types").$type<VehicleTypeSetting[]>().notNull(),
    factors: jsonb("factors").$type<ChargeableFactors>().notNull(),
    marginFloor: jsonb("margin_floor").$type<MarginFloor>().notNull(),
    transportOrder: jsonb("transport_order").$type<TransportOrderTexts>().notNull(),
    /** Our warehouse (Phase 5); empty until a manager sets it */
    hub: jsonb("hub").$type<HubAddress>().notNull().default({ name: "", street: "", postcode: "", city: "", country: "CZ" }),
    /** Free waiting time before the WAITING_TIME surcharge counts (Phase 6) */
    waitingFreeTime: jsonb("waiting_free_time").$type<WaitingFreeTime>().notNull().default({ ltlMinutes: 30, ftlMinutes: 120 }),
    /** The ADR safety adviser (Owl Council 3, C3); empty until a manager names one */
    adrSafetyAdviser: jsonb("adr_safety_adviser").$type<AdrSafetyAdviser>().notNull().default({ name: "", phone: "", email: "" }),
    /** Our carrier conditions (Owl Council 3, D27), versioned; empty until a manager pastes the lawyer's text */
    carrierConditions: jsonb("carrier_conditions").$type<CarrierConditions>().notNull().default({ text: "", version: 0, savedAt: null, savedBy: "" }),
    /** The retention job's last run for this company (Owl Council 3, D29); null before the first */
    retentionRun: jsonb("retention_run").$type<RetentionRun>(),
    version: integer("version").notNull().default(1),
    /** Display name of who saved last */
    updatedBy: text("updated_by").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("trucking_settings", table),
    tenantIndex("trucking_settings", table),
    uniqueIndex("trucking_settings_company_unique").on(table.companyId).where(sql`deleted_at IS NULL`),
  ],
);

export type TruckingSettingsRecord = typeof truckingSettingsTable.$inferSelect;

// The retention job's last run per company (Owl Council 3, D29), apart from the settings row: a company that never
// saved its settings has none, and the row's updatedAt and version mean "a manager saved them" (Settings confirmed).
// Runs recorded before this table are still read from trucking_settings.retention_run.
export const truckingRetentionRunTable = pgTable("trucking_retention_run", {
  companyId: uuid("company_id").primaryKey(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  run: jsonb("run").$type<RetentionRun>().notNull(),
});
