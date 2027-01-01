import { sql } from "drizzle-orm";
import { boolean, check, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid, integer } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { CoLoadingDirection, CoLoadingMode } from "../lib/coLoadingService";

// A Co-Loading service (lib/coLoadingService): one lane customer service consolidates on, shown as
// a tile in the module. Shipments are added to it from the Shipments module later. A manager may close
// it (closed_at) and reopen it.
export const coLoadingServiceTable = pgTable(
  "co_loading_service",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    name: text("name").notNull(),
    // The shipments' Service Name it stands for (lib/coLoadingService CO_LOADING_SERVICE_NAMES): "ISHA".
    serviceName: text("service_name").notNull().default(""),
    // How often it runs (lib/coLoadingService CO_LOADING_FREQUENCIES): weekly | bi_weekly | ad_hoc.
    frequency: text("frequency").notNull().default(""),
    direction: text("direction").$type<CoLoadingDirection>().notNull(),
    mode: text("mode").$type<CoLoadingMode>().notNull(),
    // Places as the app's place picker stores them ("Shanghai (CNSHA)"); "" when not given.
    origin: text("origin").notNull().default(""),
    destination: text("destination").notNull().default(""),
    note: text("note").notNull().default(""),
    // A lower cargo weight for the inland leg between the port and the hub, in kg, set by a manager;
    // null for none. A box of this service is then full at it, where it is below the box's own limit.
    inlandWeightKg: integer("inland_weight_kg"),
    // Transit (Owl Council 2, S7: sales could promise a cut-off and a departure, never an arrival):
    // days from departure to the port of discharge, and from there until the cargo is available at
    // the hub. Null while not known.
    transitDays: integer("transit_days"),
    hubDays: integer("hub_days"),
    // Where customers bring their cargo for it (Council Outlay 19, S4): an address with its opening hours, as a booking
    // confirmation gives it. Set by a manager; "" while nobody has, and the message then leaves it out.
    deliverTo: text("deliver_to").notNull().default(""),
    // The handling agent the service is worked with at the other end - at the origin of an import service, at the
    // destination of an export one: a company of the Customer Database (another service's database, so a bare
    // uuid), set by a manager; null for none. Its accounts (role "agent") get the service's sailings in the agent portal.
    handlingAgentId: uuid("handling_agent_id"),
    // Our people who hear in the bell what that agent does and asks, by user id, named by a manager (Council Outlay 18, D7);
    // with none, the managers and whoever made the service or the sailing hear it.
    // Whether that agent sees every shipment of a box by name - HBL, shipper, consignee, cargo - once it is closed for cargo
    // (Council Outlay 18, D14): on export services only, where it unpacks the whole box. Set by a manager.
    agentManifest: boolean("agent_manifest").notNull().default(true),
    coordinatorIds: jsonb("coordinator_ids").$type<string[]>().notNull().default([]),
    // Managers' money settings (Council Outlay 14, B4). The box costs a new sailing of the service
    // starts with, for each of its containers: Origin Costs, Ocean Freight, Destination Costs as
    // { kind, amount, currency, note }; null for none. And the least a shipment should earn per W/M
    // before the box, in EUR: rows below it are marked on Earnings; null for none.
    defaultBoxCosts: jsonb("default_box_costs").$type<{ kind: string; amount: number | null; currency: string; note: string }[]>(),
    minEarningPerWm: numeric("min_earning_per_wm", { precision: 14, scale: 2 }),
    // Who last saved these money settings, as named then, and when (Owl Council 2, F11): a minimum
    // lowered at month-end is somebody's. "" and null while nobody has, or from before this was kept.
    moneyUpdatedByName: text("money_updated_by_name").notNull().default(""),
    moneyUpdatedAt: timestamp("money_updated_at", { withTimezone: true }),
    // Who made it, as named then; none for the service the module starts with.
    createdById: uuid("created_by_id"),
    createdByName: text("created_by_name").notNull().default(""),
    // Closed by a manager: its tile is hidden from users and nothing new is put in it until it is
    // reopened (lib/coLoadingService closedServiceError). Null while open. Who closed it, as named then.
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedById: uuid("closed_by_id"),
    closedByName: text("closed_by_name").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_service", table),
    tenantIndex("co_loading_service", table),
    // One live service of a name per company, whatever the case: the search and the tiles go by name.
    uniqueIndex("co_loading_service_name_unique").on(table.companyId, sql`lower(${table.name})`).where(sql`deleted_at IS NULL`),
    // One open service per Service Name, direction and kind of freight (Owl Council 2, M2; an import and an export one
    // may share a Service Name: owner's decision, 29 Dec 2026), held by the database too, so two
    // people opening the same lane at the same second cannot both get in (Test Council S1-13). Sea LCL and Sea FCL
    // are one kind of freight, as lib/coLoadingService laneKey reads them.
    uniqueIndex("co_loading_service_one_open_lane")
      .on(table.companyId, sql`lower(trim(${table.serviceName}))`, table.direction, sql`(CASE WHEN ${table.mode} IN ('sea_lcl', 'sea_fcl') THEN 'sea' ELSE ${table.mode} END)`)
      .where(sql`closed_at IS NULL AND deleted_at IS NULL`),
    check("co_loading_service_direction_check", sql`${table.direction} IN ('import', 'export')`),
    check("co_loading_service_mode_check", sql`${table.mode} IN ('sea_lcl', 'sea_fcl', 'air', 'rail', 'road')`),
  ],
);

export type CoLoadingServiceRecord = typeof coLoadingServiceTable.$inferSelect;
export type NewCoLoadingServiceRecord = typeof coLoadingServiceTable.$inferInsert;
