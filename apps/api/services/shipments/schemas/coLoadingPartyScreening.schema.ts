import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { defaultTableColumns, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { ScreeningResult } from "../../../lib/screening";
import { shipmentTable } from "./shipment.schema";

// A sanctions screening the desk recorded for a party typed by hand on a shipment (Test Council
// S2-Q3, the owner's answer (b) for the pilot): a shipper or consignee not picked from the Customer
// Database has no company page to be screened on, so it is screened on the sailing's Screening card
// and the screening is kept with the shipment. It counts on the sailing's marks as a company's
// screening does (lib/screening). Rows are only added, never changed. A screening is of the name:
// the newest of a name on any of the company's shipments is the one that counts, wherever the name is
// typed (Review money M2). A name changed on the shipment is a party nobody has screened.
export const coLoadingPartyScreeningTable = pgTable(
  "co_loading_party_screening",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id").notNull(),
    // The sailing whose card it was recorded on, for the record.
    sailingId: uuid("sailing_id"),
    // The name as it was typed on the shipment and screened.
    partyName: text("party_name").notNull(),
    // The name it is found by (lib/coLoadingScreening nameKeyOf): trimmed, spaces as one, lower case.
    nameKey: text("name_key").notNull(),
    result: text("result").$type<ScreeningResult>().notNull(),
    // The lists it was checked against, as typed: "EU, UN, OFAC".
    lists: text("lists").notNull().default(""),
    note: text("note").notNull().default(""),
    // The e-mail of who recorded it, as the Customer Database records a screening, and the user.
    screenedBy: text("screened_by").notNull().default(""),
    screenedByUserId: uuid("screened_by_user_id"),
  },
  (table) => [
    tenantIndex("co_loading_party_screening", table),
    foreignKey({ name: "co_loading_party_screening_shipment_fk", columns: [table.shipmentId], foreignColumns: [shipmentTable.id] }).onDelete("cascade"),
    index("co_loading_party_screening_shipment_idx").on(table.companyId, table.shipmentId, table.nameKey, table.createdAt),
    // The newest screening of a name across the company's shipments (Review money M2).
    index("co_loading_party_screening_name_idx").on(table.companyId, table.nameKey, table.createdAt),
    check("co_loading_party_screening_result_check", sql`${table.result} IN ('clear', 'possible_match', 'match')`),
  ],
);

export type CoLoadingPartyScreeningRecord = typeof coLoadingPartyScreeningTable.$inferSelect;
