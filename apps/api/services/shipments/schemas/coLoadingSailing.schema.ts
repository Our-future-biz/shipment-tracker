import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { AgentBoxDetails } from "../interfaces/interfaces";

// A Co-Loading service's sailing (lib/coLoadingSailing): the vessel the service's cargo goes on,
// made with "Create new sailing" on the service's page. Not while the service is closed.
export const coLoadingSailingTable = pgTable(
  "co_loading_sailing",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    // The vessel's name, or the week it sails ("WEEK 44") for an import whose vessel is not known yet.
    vessel: text("vessel").notNull(),
    // "" only with a week in vessel.
    voyage: text("voyage").notNull().default(""),
    // Places as the app's place picker stores them ("Shanghai (CNSHA)").
    pol: text("pol").notNull(),
    pod: text("pod").notNull(),
    hub: text("hub").notNull(),
    // A container type as quotes and shipments name it ("40' HC").
    containerType: text("container_type").notNull(),
    // How many containers of that type the sailing has: their capacity is added up (Council Outlay 12, D15).
    containerCount: integer("container_count").notNull().default(1),
    // The day cargo must be in by; null while none is set. A warning when linking after it, never a refusal (D16).
    cutoffDate: date("cutoff_date", { mode: "string" }),
    // The hour of that day, "HH:MM" in Prague; "" while none is given: the whole day counts (Council Outlay 19, W1). The hub's
    // own cut-off, never the carrier's: that is the Master Job's Closing Date, and neither is written onto the other.
    cutoffTime: text("cutoff_time").notNull().default(""),
    // The day the customer's documents must be in by, with its hour; null and "" while none is set. Shown only: nothing is refused after it.
    docsCutoffDate: date("docs_cutoff_date", { mode: "string" }),
    docsCutoffTime: text("docs_cutoff_time").notNull().default(""),
    // The day the sailing leaves; null while not known. Its ČNB rates value the box costs on Earnings (Council Outlay 13, D10).
    departureDate: date("departure_date", { mode: "string" }),
    // Where the sailing stands, set by hand (Council Outlay 14, C3): open, closed (for cargo), departed,
    // arrived, devanned. From "closed" on, linking a shipment asks for a reason.
    stage: text("stage").notNull().default("open"),
    // The planning share and the service's inland weight the box was measured by when the sailing left (owner's
    // decision, 29 Dec 2026): a later change of either leaves its fill as it was. A null share: it has not left,
    // and today's figures count; the inland weight is null too where the service had none.
    leftPlanningPct: integer("left_planning_pct"),
    leftInlandWeightKg: integer("left_inland_weight_kg"),
    // The sailing's Master Job (Council Outlay 14, C2): one per sailing, and one live sailing per
    // Master Job (co_loading_sailing_one_master_job); null while it has none. A bare uuid: the
    // Master Job may be deleted, and the sailing then simply has none.
    masterJobId: uuid("master_job_id"),
    // The box is over its limit and the people who must act were told (Council Outlay 14, C4): told
    // once, and again only after the box was back within its limits.
    overNotified: boolean("over_notified").notNull().default(false),
    // A free note for hand-overs (Council Outlay 14, C5), with who wrote it last and when.
    note: text("note").notNull().default(""),
    noteByName: text("note_by_name").notNull().default(""),
    noteAt: timestamp("note_at", { withTimezone: true }),
    // What the handling agent who fills the box gives of it (Council Outlay 18, B1; lib/coLoadingAgentBox): containers, seals,
    // weights, Master B/L. Its word, beside the Master Job, which changes only when one of us copies it. Null while it gave nothing.
    agentBox: jsonb("agent_box").$type<AgentBoxDetails>(),
    agentBoxByName: text("agent_box_by_name").notNull().default(""),
    agentBoxAt: timestamp("agent_box_at", { withTimezone: true }),
    // The sailing will not sail (Council Outlay 19, K14): who said so, when and why. deleted_at is set with it, so every list,
    // the schedule, the quotes and the agent's portal leave it out as a removed one; its own page and the service's list of
    // cancelled sailings read it by this (coLoadingSailingLists getKept, cancelledOf). Null for a live and for a removed one.
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByName: text("cancelled_by_name").notNull().default(""),
    cancelReason: text("cancel_reason").notNull().default(""),
    createdById: uuid("created_by_id"),
    createdByName: text("created_by_name").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_sailing", table),
    tenantIndex("co_loading_sailing", table),
    index("co_loading_sailing_service_idx").on(table.companyId, table.serviceId, table.createdAt),
    // The board and the boxes on the water ask for a few stages of every service; the month-end list for the departures of a
    // month (Council Outlay 19, T1). Without these each read every sailing the company ever had.
    index("co_loading_sailing_stage_idx").on(table.companyId, table.serviceId, table.stage).where(sql`deleted_at IS NULL`),
    index("co_loading_sailing_departure_idx").on(table.companyId, table.departureDate).where(sql`deleted_at IS NULL`),
    index("co_loading_sailing_cancelled_idx").on(table.companyId, table.serviceId, table.cancelledAt).where(sql`cancelled_at IS NOT NULL`),
    // A cancelled sailing is off every list: never cancelled and live at once.
    check("co_loading_sailing_cancelled_check", sql`${table.cancelledAt} IS NULL OR ${table.deletedAt} IS NOT NULL`),
    check("co_loading_sailing_stage_check", sql`${table.stage} IN ('open', 'closed', 'departed', 'arrived', 'devanned')`),
    uniqueIndex("co_loading_sailing_one_master_job").on(table.companyId, table.masterJobId).where(sql`master_job_id IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export type CoLoadingSailingRecord = typeof coLoadingSailingTable.$inferSelect;
export type NewCoLoadingSailingRecord = typeof coLoadingSailingTable.$inferInsert;
