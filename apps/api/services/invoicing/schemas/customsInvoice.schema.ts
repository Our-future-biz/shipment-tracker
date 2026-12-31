import { pgTable, text, boolean, numeric, uuid, integer, date, index, uniqueIndex } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";

// Lines of the Invoicing tab in Customs: what customs work is billed, by category.
export const customsInvoiceLineTable = pgTable(
  "customs_invoice_line",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id").notNull(),
    category: text("category").notNull().default(""),
    currency: text("currency").notNull().default("CZK"),
    value: numeric("value", { precision: 14, scale: 2 }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    ...defaultTableIndexes("customs_invoice_line", table),
    tenantIndex("customs_invoice_line", table),
    index("customs_invoice_line_shipment_id_idx").on(table.shipmentId),
  ],
);

// One Issued Invoice Number and one total per shipment, covering all of its customs lines.
export const customsInvoiceTable = pgTable(
  "customs_invoice",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    shipmentId: uuid("shipment_id").notNull(),
    issuedInvoiceNumber: text("issued_invoice_number").notNull().default(""),
    // The one currency its total is in; "" while none was picked: the job's billing currency then.
    currency: text("currency").notNull().default(""),
    // The currency was not picked: it was kept with the number, and goes with it.
    currencyKeptAtIssue: boolean("currency_kept_at_issue").notNull().default(false),
    // The day of the ČNB rate and the ROE % its lines were converted at, kept once it has its number, so its total
    // stays as it was issued. Null before (services/customsConversion).
    fxDate: date("fx_date", { mode: "string" }),
    roePct: numeric("roe_pct", { precision: 6, scale: 3 }),
  },
  (table) => [
    ...defaultTableIndexes("customs_invoice", table),
    tenantIndex("customs_invoice", table),
    index("customs_invoice_shipment_id_idx").on(table.shipmentId),
    // Unique per company: another company's row for the same id can never block this one.
    uniqueIndex("customs_invoice_company_shipment_unique").on(table.companyId, table.shipmentId),
  ],
);

export type CustomsInvoiceLineRecord = typeof customsInvoiceLineTable.$inferSelect;
export type NewCustomsInvoiceLineRecord = typeof customsInvoiceLineTable.$inferInsert;
export type CustomsInvoiceRecord = typeof customsInvoiceTable.$inferSelect;
