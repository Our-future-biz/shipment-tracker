import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { AgentBookingMore, AgentCharge, AgentChargesLogEntry, MeasuredFigures } from "../interfaces/interfaces";

// The queue of a handling agent who runs the consolidation of an import service (owner's request, 31 Dec 2026): cargo
// we confirmed to it, which it puts in the boxes itself. A row starts as one of our shipments that we confirm
// ("confirmed" at once), or as cargo the agent asks to book ("asked"), which becomes a shipment when we confirm it.
// Where a confirmed shipment stands (in which box, loaded, sailed) is not kept here: its link to the sailing says it.
export const coLoadingAgentCargoTable = pgTable(
  "co_loading_agent_cargo",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    serviceId: uuid("service_id").notNull(),
    // The agent's company in the Customer Database when it was confirmed or asked.
    agentCustomerId: uuid("agent_customer_id").notNull(),
    status: text("status").notNull(),
    // The shipment; null only for cargo asked for that has none yet, or never got one.
    shipmentId: uuid("shipment_id"),
    // What the agent typed about cargo it asks to book (lib/coLoadingBooking checkBooking); the starting values on a shipment of ours.
    kind: text("kind").notNull().default("nominated"),
    shipper: text("shipper").notNull().default(""),
    consignee: text("consignee").notNull().default(""),
    reference: text("reference").notNull().default(""),
    cargoDescription: text("cargo_description").notNull().default(""),
    colli: integer("colli").notNull().default(0),
    weightKg: numeric("weight_kg", { precision: 12, scale: 1 }).notNull().default("0"),
    volumeCbm: numeric("volume_cbm", { precision: 12, scale: 3 }).notNull().default("0"),
    dangerous: boolean("dangerous").notNull().default(false),
    adrUn: text("adr_un").notNull().default(""),
    adrClass: text("adr_class").notNull().default(""),
    // What a shipment is declared with beside them: its proper shipping name and packing group ("I", "II", "III", or "none" where the
    // goods have none), and whether the agent said that it is, or is not, dangerous: false on a row from before it was asked.
    adrProperName: text("adr_proper_name").notNull().default(""),
    adrPackingGroup: text("adr_packing_group").notNull().default(""),
    dangerousStated: boolean("dangerous_stated").notNull().default(false),
    // Packages, Incoterm, ready date, contact, notify party, order numbers and a remark (lib/coLoadingBooking); null on a row from before they were asked.
    more: jsonb("more").$type<AgentBookingMore>(),
    charges: jsonb("charges").$type<AgentCharge[]>().notNull().default([]),
    // Every version of them, by whom and when, and which one we accepted (Council Outlay 18, M2). From 31 Dec 2026 on.
    chargesLog: jsonb("charges_log").$type<AgentChargesLogEntry[]>().notNull().default([]),
    // Made by the form when it opens: a send whose answer was lost is not booked twice.
    requestId: uuid("request_id"),
    askedById: uuid("asked_by_id"),
    askedByName: text("asked_by_name").notNull().default(""),
    // Who of our people confirmed or refused it, and when; the reason of a refusal, which the agent reads.
    decidedById: uuid("decided_by_id"),
    decidedByName: text("decided_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    refusedReason: text("refused_reason").notNull().default(""),
    // The day the cargo came to the agent's warehouse, said by the agent; null while it has not.
    receivedOn: date("received_on", { mode: "string" }),
    receivedByName: text("received_by_name").notNull().default(""),
    // What the agent counted and measured there, and what is damaged (lib/coLoadingAgentMeasure); null while it gave none. `accepted`:
    // the figures one of our people accepted, by which it counts in its box - until newer ones are accepted.
    measured: jsonb("measured").$type<MeasuredFigures>(),
    measuredAt: timestamp("measured_at", { withTimezone: true }),
    damageNote: text("damage_note").notNull().default(""),
    accepted: jsonb("accepted").$type<MeasuredFigures>(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedByName: text("accepted_by_name").notNull().default(""),
    // One note each way (Council Outlay 18, T5): our instruction to the agent, and why the agent's cargo waits - a code of
    // lib/coLoadingAgentRecord HOLD_REASONS with its words. "" for none; what stood before is in co_loading_agent_act.
    ourNote: text("our_note").notNull().default(""),
    ourNoteAt: timestamp("our_note_at", { withTimezone: true }),
    holdReason: text("hold_reason").notNull().default(""),
    holdNote: text("hold_note").notNull().default(""),
    holdAt: timestamp("hold_at", { withTimezone: true }),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_agent_cargo", table),
    tenantIndex("co_loading_agent_cargo", table),
    index("co_loading_agent_cargo_service_idx").on(table.companyId, table.serviceId, table.status),
    // A shipment is confirmed to one agent at a time; taking it back marks the row deleted.
    uniqueIndex("co_loading_agent_cargo_one_shipment").on(table.companyId, table.shipmentId).where(sql`status = 'confirmed' AND deleted_at IS NULL`),
    uniqueIndex("co_loading_agent_cargo_request").on(table.companyId, table.agentCustomerId, table.requestId).where(sql`deleted_at IS NULL`),
    check("co_loading_agent_cargo_kind_check", sql`${table.kind} IN ('nominated', 'routed')`),
    check("co_loading_agent_cargo_status_check", sql`${table.status} IN ('asked', 'confirmed', 'refused', 'withdrawn')`),
    check("co_loading_agent_cargo_shipment_check", sql`${table.status} <> 'confirmed' OR ${table.shipmentId} IS NOT NULL`),
  ],
);

export type CoLoadingAgentCargoRecord = typeof coLoadingAgentCargoTable.$inferSelect;
