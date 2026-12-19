import { date, foreignKey, index, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { truckingRateGapTable } from "./rateGap.schema";

// Which quote asked for a lane nobody prices, and when it last did (Owl Council 4, F10): the managers' tile counts a quote
// once, however often it is priced. A booking is counted from the consignments themselves. Written by the rate engine,
// never edited: the gap and the quote are the key, so it has none of the default columns - as trucking_rate_gap_day.
export const truckingRateGapQuoteTable = pgTable(
  "trucking_rate_gap_quote",
  {
    gapId: uuid("gap_id").notNull(),
    quoteNumber: text("quote_number").notNull(),
    companyId: uuid("company_id").notNull(),
    /** The Prague day it was last priced */
    day: date("day", { mode: "string" }).notNull(),
  },
  (table) => [
    primaryKey({ name: "trucking_rate_gap_quote_pk", columns: [table.gapId, table.quoteNumber] }),
    foreignKey({ name: "trucking_rate_gap_quote_gap_fk", columns: [table.gapId], foreignColumns: [truckingRateGapTable.id] }).onDelete("cascade"),
    index("trucking_rate_gap_quote_company_idx").on(table.companyId, table.day),
  ],
);
