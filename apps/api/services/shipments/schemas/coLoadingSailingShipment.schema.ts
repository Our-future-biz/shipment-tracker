import { sql } from "drizzle-orm";
import { boolean, check, index, integer, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// A shipment linked to a Co-Loading sailing (its box), on the sailing's Linked shipments tab.
// A shipment is on one sailing at a time: removing it marks the row deleted, and it can then be linked
// again, to this sailing or another.
export const coLoadingSailingShipmentTable = pgTable(
  "co_loading_sailing_shipment",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    sailingId: uuid("sailing_id").notNull(),
    shipmentId: uuid("shipment_id").notNull(),
    // Who linked it, as named then.
    createdById: uuid("created_by_id"),
    createdByName: text("created_by_name").notNull().default(""),
    // Why it was linked after the sailing was closed for cargo (Council Outlay 14, C3); "" for one linked while it was open.
    linkedNote: text("linked_note").notNull().default(""),
    // What the shipment counted in the box on the day it was linked, in kg and cbm (Council Outlay 14,
    // C4): the row says what has changed since. Null on a link from before this was remembered.
    linkedWeightKg: numeric("linked_weight_kg", { precision: 12, scale: 1 }),
    linkedVolumeCbm: numeric("linked_volume_cbm", { precision: 12, scale: 3 }),
    // A link taken off (deleted_at set): who took it off, as named then, and why - "removed" by
    // hand, "cancelled" with its sailing (to the waiting list), or "shipment_deleted" when the shipment itself was deleted. "" on a live link, and on
    // one taken off before this was recorded.
    removedById: uuid("removed_by_id"),
    removedByName: text("removed_by_name").notNull().default(""),
    removedReason: text("removed_reason").notNull().default(""),
    // A link taken off by "Move to another sailing" (removed_reason "moved"): where the shipment
    // went, and the reason typed for leaving it behind here (D17).
    movedToSailingId: uuid("moved_to_sailing_id"),
    // Also the reason typed when it was taken off by hand once the sailing was no longer Open (Owl Council 2, C11).
    removedNote: text("removed_note").notNull().default(""),
    // Where the shipment stands in the box, marked by hand (Owl Council 2, L1): booked, in_hub, loaded
    // or short_shipped. A sailing is set to Departed only once every counted shipment is loaded or
    // short_shipped, and its "sailed" list is the loaded ones. Who marked it last and when; "" and null
    // while nobody has.
    loadState: text("load_state").notNull().default("booked"),
    loadStateByName: text("load_state_by_name").notNull().default(""),
    loadStateAt: timestamp("load_state_at", { withTimezone: true }),
    // Why it was left behind (Council Outlay 18, T6): a code of lib/coLoadingAgentRecord SHORT_REASONS with its words. ""
    // unless it is short_shipped, and on one marked before the reason was asked.
    shortReason: text("short_reason").notNull().default(""),
    shortNote: text("short_note").notNull().default(""),
    // On a loaded one: how many of its colli went in, when not all did. A remark: its weight, volume and money stay whole.
    loadedColli: integer("loaded_colli"),
    // Where the colli that did not go in went (Council Outlay 19, W4; lib/coLoadingRest): "" while nobody has said, "sailing"
    // (rest_sailing_id), "other_way" or "not_coming". A note beside the box: nothing is counted by it. Cleared with the number loaded.
    restDecision: text("rest_decision").notNull().default(""),
    restSailingId: uuid("rest_sailing_id"),
    restNote: text("rest_note").notNull().default(""),
    restByName: text("rest_by_name").notNull().default(""),
    restAt: timestamp("rest_at", { withTimezone: true }),
    // Short-shipped here and still on this Master Job when the link was taken off, or when the Master Job was taken off
    // the sailing: it keeps its own vessel and dates all the same (coLoadingSailing.repository leftBehindOf). Null
    // once it leaves the Master Job; while the two are still together the sailing says it itself.
    leftBehindMasterJobId: uuid("left_behind_master_job_id"),
    // Whether the shipment was dangerous goods on the day it was linked (Owl Council 2, C10): one
    // that turns dangerous afterwards is told about, once (dangerous_told_at). Null on a link from
    // before this was remembered: nothing is told for those.
    dangerousAtLink: boolean("dangerous_at_link"),
    dangerousToldAt: timestamp("dangerous_told_at", { withTimezone: true }),
    // Its customer is to get a booking confirmation (Council Outlay 19, S4): put in the box by us or the agent. False on a
    // link made by a move, whose customer is told on "Rolled", and on one from before confirmations were kept.
    toConfirm: boolean("to_confirm").notNull().default(false),
  },
  (table) => [
    ...defaultTableIndexes("co_loading_sailing_shipment", table),
    tenantIndex("co_loading_sailing_shipment", table),
    index("co_loading_sailing_shipment_sailing_idx").on(table.companyId, table.sailingId),
    // One live link per shipment: a shipment sits in one box at a time.
    uniqueIndex("co_loading_sailing_shipment_one_sailing").on(table.companyId, table.shipmentId).where(sql`deleted_at IS NULL`),
    index("co_loading_sailing_shipment_rest_idx").on(table.companyId, table.restSailingId).where(sql`rest_sailing_id IS NOT NULL AND deleted_at IS NULL`),
    check("co_loading_sailing_shipment_rest_check", sql`${table.restDecision} IN ('', 'sailing', 'other_way', 'not_coming')`),
    check("co_loading_sailing_shipment_load_state_check", sql`${table.loadState} IN ('booked', 'in_hub', 'loaded', 'short_shipped')`),
  ],
);

export type CoLoadingSailingShipmentRecord = typeof coLoadingSailingShipmentTable.$inferSelect;
