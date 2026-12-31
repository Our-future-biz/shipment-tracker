import { sql } from "drizzle-orm";
import { pgTable, text, numeric, uuid, integer, boolean, index, check, jsonb, timestamp } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { AgreedAgentCharge, SellingVatCode } from "../interfaces/interfaces";

/**
 * Selling costs of the Costs Breakdown (mockup: table #sellTable).
 * Columns: Category | Customer | Qty | Amount | Cur | Total in CZK | Invoice.
 * "Total in CZK" isn't stored: it's derived from the exchange rate of the ETA/ETD date.
 */
export const invoiceSellingCostTable = pgTable(
  "invoice_selling_cost",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id").notNull(),
    category: text("category").notNull().default(""),
    /** What is charged, in words (from the quote) - the category alone cannot tell two lines of one kind apart. */
    description: text("description").notNull().default(""),
    /** The "Invoice text" column: the line text printed on the invoice; empty = the category. (Column name from the mockup.) */
    customer: text("customer").notNull().default(""),
    qty: numeric("qty", { precision: 14, scale: 2 }),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    currency: text("currency").notNull().default("CZK"),
    /** include in the billing calculation sheet (mockup: ticked by default) */
    invoice: boolean("invoice").notNull().default(true),
    /** the buying row it was copied from (mockup: data-src) — prevents copying it twice */
    sourceBuyId: uuid("source_buy_id"),
    /** VAT code of the line on the invoice; null = the default by the shipment's trade direction */
    vatCode: text("vat_code").$type<SellingVatCode>(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** The sales quote the row was copied from; "" for a row entered by hand. Tells whether a quote was already copied. */
    sourceQuoteNumber: text("source_quote_number").notNull().default(""),
    /**
     * The Trucking consignment (sell, "trucking:consignment:<id>") or trip (buy, "trucking:trip:<id>")
     * the row was pushed from; null for any other row. Such rows are kept by Trucking (replaced as a
     * set) and read-only in Costs Breakdown.
     */
    sourceTruckingRef: text("source_trucking_ref"),
    /**
     * Whether the row was copied from a quote's line priced from a trucking tariff (its tariffRef "trucking:…";
     * Review 3, M1). True: the estimate of the road leg Trucking prices again, which its own lines replace. False:
     * known not to be - a line Sales typed by hand on the quote, a row entered here, any row the app writes - and
     * never taken for the leg's estimate, whatever its charge code. Null: not known, a row from before the column
     * existed (migration 0044 leaves them so); only for those the code-based stop-gap applies (utils/truckingLines
     * replacedWithoutMark). Every row written from now on says true or false: the column has no default in the
     * database, and an insert that names neither writes false here.
     */
    sourceQuoteTrucking: boolean("source_quote_trucking").$defaultFn(() => false),
    /**
     * The Trucking set whose push took this copied quote line away ("trucking:consignment:<id>", Review 3, M1);
     * null for any other row. Kept on the deleted row, so the push can name what it replaced again when it is
     * sent twice - the job's history is told of every such line, once.
     */
    replacedByTruckingRef: text("replaced_by_trucking_ref"),
    /**
     * The master job's line the row sells on at cost ("master:<masterJobId>:<lineId>", as on the
     * buying share); null for any other row. Kept by the master job's split and read-only in Costs Breakdown.
     */
    sourceMasterJobRef: text("source_master_job_ref"),
    /**
     * A row the split keeps, with a number of its own: what the share cost when the number was set
     * (a person raised it, or a manager approved it lower). Null = it follows the cost.
     */
    amountOverrideCost: numeric("amount_override_cost", { precision: 14, scale: 2 }),
    /**
     * A row the split keeps that a manager approved taking off the shipment: deleted, and remembered,
     * so processing the split doesn't put it back while the cost is the one approved (amountOverrideCost).
     */
    waivedAt: timestamp("waived_at", { withTimezone: true }),
    /**
     * A negative row a partial credit note put on the shipment (lib/partialCredit): what was credited
     * of a charge, so revenue and profit follow what the customer pays. It is the credit note line's
     * source, so it counts as invoiced - and can't be changed - while the invoice it corrects stands.
     */
    sourceCreditNoteId: uuid("source_credit_note_id"),
    /**
     * The warehouse charge the row was accepted from ("warehouse:<gate record id>:<charge>", Owl
     * Council 2, F5: the warehouse proposes, Operations accept); null for any other row. One live
     * row per reference: accepting twice adds nothing. The row is an ordinary selling line - its
     * price and text may be changed, and deleting it puts the proposal back.
     */
    sourceWarehouseRef: text("source_warehouse_ref"),
    /**
     * The handling agent's booking the row was made from when it was accepted ("agent-booking:<id>"); null for any
     * other row. An ordinary selling line afterwards. Told by a deleted row too: sent twice, a booking adds nothing again.
     */
    sourceAgentRef: text("source_agent_ref"),
    /**
     * Money we collect from the consignee for the agent (Council Outlay 18, M1): billed on an invoice of its own to the
     * consignee, owed to the agent as a cost line of the same amount (invoice_cost.collected_selling_id), no revenue of ours.
     */
    collect: boolean("collect").notNull().default(false),
    /** The agent it is collected for (a company of the Customer Database, no FK); null while not known, on a line from before it was kept. */
    collectFor: uuid("collect_for"),
    /** What the agent agreed for the line, which it reads beside the line's amount of now (M2); null for any other line, and one from before it was kept. */
    agentCharge: jsonb("agent_charge").$type<AgreedAgentCharge>(),
    /** When one of us last gave the line another amount than was agreed; null while nobody did. */
    agentChangedAt: timestamp("agent_changed_at", { withTimezone: true }),
  },
  (table) => [
    ...defaultTableIndexes("invoice_selling_cost", table),
    tenantIndex("invoice_selling_cost", table),
    index("invoice_selling_cost_shipment_id_idx").on(table.shipmentId),
    index("invoice_selling_cost_trucking_ref_idx").on(table.companyId, table.sourceTruckingRef).where(sql`source_trucking_ref IS NOT NULL`),
    index("invoice_selling_cost_master_job_ref_idx").on(table.companyId, table.sourceMasterJobRef).where(sql`source_master_job_ref IS NOT NULL`),
    // By the agent's booking the line was made from: the portal's Money asks for the lines of its bookings every minute.
    index("invoice_selling_cost_agent_booking_idx").on(table.companyId, sql`split_part(${table.sourceAgentRef}, ':', 2)`).where(sql`${table.sourceAgentRef} IS NOT NULL`),
    check("invoice_selling_cost_vat_code_check", sql`${table.vatCode} IN ('S21', 'Z69', 'RC', 'OUT')`),
  ],
);

export type InvoiceSellingCostRecord = typeof invoiceSellingCostTable.$inferSelect;
export type NewInvoiceSellingCostRecord = typeof invoiceSellingCostTable.$inferInsert;
