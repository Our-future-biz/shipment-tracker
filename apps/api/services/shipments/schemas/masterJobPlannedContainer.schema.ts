import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { masterJobTable } from "./masterJob.schema";

// A container a master job is to have, planned before it has a number (Council Outlay 17, E5). While the number is ""
// it is nowhere else: no shipment carries it and no box counts it. Given its number it is one of the master job's
// containers (master_job_container, or on a Full Load its shipments' own) and this row keeps its days and weights.
export const masterJobPlannedContainerTable = pgTable(
  "master_job_planned_container",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    masterJobId: uuid("master_job_id").notNull(),
    position: integer("position").notNull().default(0),
    /** As normalizeContainerNumber writes it; "" until it is known. */
    containerNumber: text("container_number").notNull().default(""),
    type: text("type").notNull().default(""),
    /** The shipments that are to go in it: they get the container with its number. */
    shipmentIds: uuid("shipment_ids").array().notNull().default([]),
    emptyPickup: date("empty_pickup", { mode: "string" }),
    loadingDay: date("loading_day", { mode: "string" }),
    gateIn: date("gate_in", { mode: "string" }),
    tareKg: integer("tare_kg"),
    vgmKg: integer("vgm_kg"),
  },
  (table) => [
    ...defaultTableIndexes("master_job_planned_container", table),
    tenantIndex("master_job_planned_container", table),
    index("master_job_planned_container_master_job_idx").on(table.companyId, table.masterJobId).where(sql`deleted_at IS NULL`),
    foreignKey({ name: "master_job_planned_container_master_job_fk", columns: [table.masterJobId], foreignColumns: [masterJobTable.id] }).onDelete("cascade"),
    check("master_job_planned_container_weights_check", sql`(${table.tareKg} IS NULL OR ${table.tareKg} > 0) AND (${table.vgmKg} IS NULL OR ${table.vgmKg} > 0)`),
  ],
);

export type MasterJobPlannedContainerRecord = typeof masterJobPlannedContainerTable.$inferSelect;
export type NewMasterJobPlannedContainerRecord = typeof masterJobPlannedContainerTable.$inferInsert;
