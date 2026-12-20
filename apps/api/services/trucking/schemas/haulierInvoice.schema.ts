import { sql } from "drizzle-orm";
import type { DifferenceDecision } from "../lib/differenceDecision";
import { pgTable, text, integer, numeric, date, boolean, jsonb, uuid, timestamp, index, uniqueIndex, check, foreignKey } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import type { HaulierInvoiceKind, HaulierInvoiceStatus, HaulierInvoiceTargetKind } from "../interfaces/haulierInvoice.interfaces";
import { invoiceSymbolSql } from "../lib/invoiceSymbolSql";

// A haulier's invoice for trips and partner deliveries (Phase 6 B). The status is worked out on
// every save (lib/haulierInvoiceRules.ts): BLOCKED while the haulier fails the VAT bank-account
// check (nobody may approve payment then), APPROVED on an exact match, else NEEDS_APPROVAL until
// a manager approves or rejects it with a reason. One live invoice per (haulier, invoice number)
// unless rejected; `invoice_number_key` is the number upper-cased without spaces, so "FV 2026/12"
// and "fv2026/12" are the same invoice. The file (optional) lives in the trucking-documents bucket.
export const truckingHaulierInvoiceTable = pgTable(
  "trucking_haulier_invoice",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    haulierCustomerId: uuid("haulier_customer_id").notNull(),
    haulierName: text("haulier_name").notNull().default(""),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceNumberKey: text("invoice_number_key").notNull(),
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    /**
     * Our due date: the day we received the invoice plus the haulier's agreed payment days (Owl Council
     * 3, D12); the invoice's own is statedDueDate. On invoices entered before migration 0018: as typed.
     */
    dueDate: date("due_date", { mode: "string" }),
    /** The day we received the invoice (null on invoices entered before it was asked) */
    receivedOn: date("received_on", { mode: "string" }),
    /** The due date printed on the haulier's invoice */
    statedDueDate: date("stated_due_date", { mode: "string" }),
    /**
     * The haulier's VAT id and country when the invoice was saved (the Customer Database's): the VAT
     * register's tests apply to a Czech VAT payer only (Owl Council 3, F2 · H1 · C6). "" = not known
     * (an invoice saved before migration 0019): the tests then apply, as before.
     */
    haulierVatId: text("haulier_vat_id").notNull().default(""),
    haulierCountry: text("haulier_country").notNull().default(""),
    /**
     * An invoice, or the haulier's credit note to one of its approved invoices (Owl Council 3, F4 · H4 · F7): it
     * gives back part of that invoice - a claim accepted after it was approved, or a price put right - and lowers
     * the real cost of the trips and deliveries it names. A credit note's invoice and its number (kept with it).
     */
    kind: text("kind").$type<HaulierInvoiceKind>().notNull().default("INVOICE"),
    creditsInvoiceId: uuid("credits_invoice_id"),
    creditsInvoiceNumber: text("credits_invoice_number").notNull().default(""),
    duzp: date("duzp", { mode: "string" }),
    currency: text("currency").$type<"CZK" | "EUR">().notNull(),
    totalNet: numeric("total_net", { precision: 14, scale: 2, mode: "number" }).notNull(),
    vatAmount: numeric("vat_amount", { precision: 14, scale: 2, mode: "number" }).notNull(),
    totalGross: numeric("total_gross", { precision: 14, scale: 2, mode: "number" }).notNull(),
    /** Normalised (lib/bankAccount.ts) */
    bankAccount: text("bank_account").notNull(),
    /** Whether the account was among the haulier's published accounts at the last save / approval */
    bankAccountPublished: boolean("bank_account_published"),
    status: text("status").$type<HaulierInvoiceStatus>().notNull().default("DRAFT"),
    blockReasons: jsonb("block_reasons").$type<string[]>().notNull().default([]),
    /** Why an exact match was not approved automatically (a recent bank-account change, a repriced trip); a manager decides */
    holdReasons: jsonb("hold_reasons").$type<string[]>().notNull().default([]),
    /** totalNet − Σ expected */
    difference: numeric("difference", { precision: 14, scale: 2, mode: "number" }).notNull().default(0),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedByUserId: uuid("approved_by_user_id"),
    approvedBy: text("approved_by"),
    approvalReason: text("approval_reason"),
    /** The last export to Pohoda that carried it (Owl Council 3, D13); null = never exported */
    pohodaExportId: uuid("pohoda_export_id"),
    pohodaExportedAt: timestamp("pohoda_exported_at", { withTimezone: true }),
    /**
     * Who marked it "Entered in Pohoda by hand", and why (Review 3 R3A-3): a document the export leaves out (its figures
     * do not add up, no ČNB rate) is booked by hand and could never get the export mark - it stayed in every month-end
     * accrual and every later export pulled it in again. Marked, pohoda_exported_at is the day of the mark and no export
     * carries it. Null = not marked.
     */
    pohodaByHandBy: text("pohoda_by_hand_by"),
    pohodaByHandReason: text("pohoda_by_hand_reason"),
    /** What a manager did with a difference above the expected cost when approving (Owl Council 3, F8); null = none */
    differenceDecision: jsonb("difference_decision").$type<DifferenceDecision>(),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectedByUserId: uuid("rejected_by_user_id"),
    rejectedBy: text("rejected_by"),
    rejectReason: text("reject_reason"),
    // When an approved invoice was paid (the day the payment went), and who noted it (Council Outlay 7, step 6b);
    // null while unpaid. A field beside the status, so the approval rules stay as they are.
    paidOn: date("paid_on", { mode: "string" }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidByUserId: uuid("paid_by_user_id"),
    paidBy: text("paid_by"),
    // The bank statement entry (Invoicing's) its payment was read back from, and which statement, in words (Owl
    // Council 4, step 8); null = noted by hand. Taking the payment back clears both, so the entry waits again.
    paidBankEntryId: uuid("paid_bank_entry_id"),
    paidBankText: text("paid_bank_text"),
    fileName: text("file_name"),
    fileContentType: text("file_content_type"),
    fileSizeBytes: integer("file_size_bytes"),
    fileSha256: text("file_sha256"),
    fileStorageKey: text("file_storage_key"),
    createdByUserId: uuid("created_by_user_id"),
    createdBy: text("created_by").notNull().default(""),
    // Everyone who entered or saved the invoice since: none of them may approve its payment (four
    // eyes), as none of them lets it approve itself while they changed the haulier's bank accounts.
    enteredByUserIds: uuid("entered_by_user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    ...defaultTableIndexes("trucking_haulier_invoice", table),
    tenantIndex("trucking_haulier_invoice", table),
    uniqueIndex("trucking_haulier_invoice_number_unique")
      .on(table.companyId, table.haulierCustomerId, table.invoiceNumberKey)
      .where(sql`deleted_at IS NULL AND status <> 'REJECTED'`),
    index("trucking_haulier_invoice_haulier_idx").on(table.companyId, table.haulierCustomerId, table.issueDate),
    index("trucking_haulier_invoice_status_idx").on(table.companyId, table.status),
    index("trucking_haulier_invoice_bank_entry_idx").on(table.companyId, table.paidBankEntryId).where(sql`paid_bank_entry_id IS NOT NULL`),
    // The documents paid from a bank entry by the symbol a payment carries: a second payment of one is seen however long
    // ago the first was (haulierInvoice.repository paidFromBankNamed, lib/invoiceSymbolSql).
    index("trucking_haulier_invoice_paid_symbol_idx")
      .on(table.companyId, invoiceSymbolSql(table.invoiceNumber))
      .where(sql`paid_bank_entry_id IS NOT NULL AND deleted_at IS NULL`),
    index("trucking_haulier_invoice_credits_idx").on(table.companyId, table.creditsInvoiceId).where(sql`credits_invoice_id IS NOT NULL`),
    foreignKey({ name: "trucking_haulier_invoice_credits_fk", columns: [table.creditsInvoiceId], foreignColumns: [table.id] }).onDelete("restrict"),
    // A credit note, and only a credit note, names the invoice it gives part of back.
    check("trucking_haulier_invoice_kind_check", sql`${table.kind} IN ('INVOICE', 'CREDIT_NOTE') AND (${table.kind} = 'CREDIT_NOTE') = (${table.creditsInvoiceId} IS NOT NULL)`),
    check("trucking_haulier_invoice_status_check", sql`${table.status} IN ('DRAFT', 'MATCHED', 'NEEDS_APPROVAL', 'APPROVED', 'BLOCKED', 'REJECTED')`),
    check("trucking_haulier_invoice_currency_check", sql`${table.currency} IN ('CZK', 'EUR')`),
    // The gross as printed: a Czech invoice's total is often rounded to whole crowns, so it may be off net + VAT by up to
    // 50 haléř (lib/haulierInvoiceRules GROSS_ROUNDING_CENTS, which also keeps an EUR one to the cent).
    check("trucking_haulier_invoice_gross_check", sql`abs(${table.totalGross} - ${table.totalNet} - ${table.vatAmount}) <= 0.50`),
    // Payment is never approved while blocked (ručení za DPH): an approved invoice has no block reason.
    check("trucking_haulier_invoice_approved_check", sql`${table.status} <> 'APPROVED' OR (${table.approvedAt} IS NOT NULL AND ${table.blockReasons} = '[]'::jsonb)`),
    check("trucking_haulier_invoice_rejected_check", sql`(${table.status} = 'REJECTED') = (${table.rejectedAt} IS NOT NULL)`),
    // Only an approved invoice is paid: payment is never noted on one that may not be paid.
    check("trucking_haulier_invoice_paid_check", sql`${table.paidOn} IS NULL OR ${table.status} = 'APPROVED'`),
    check("trucking_haulier_invoice_bank_entry_check", sql`${table.paidBankEntryId} IS NULL OR ${table.paidOn} IS NOT NULL`),
  ],
);

/**
 * One trip or partner delivery on an invoice. `live` is false once the invoice is rejected: a
 * target is on at most one live line (the unique index), so it can never be paid twice.
 * `allocations` = where the approved real cost went (Road jobs get it in Costs Breakdown;
 * internal jobs keep it in Trucking's own ledger, which is this column).
 */
export const truckingHaulierInvoiceLineTable = pgTable(
  "trucking_haulier_invoice_line",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    invoiceId: uuid("invoice_id").notNull(),
    targetKind: text("target_kind").$type<HaulierInvoiceTargetKind>().notNull(),
    targetId: uuid("target_id").notNull(),
    targetRef: text("target_ref").notNull().default(""),
    expected: numeric("expected", { precision: 14, scale: 2, mode: "number" }).notNull(),
    claimed: numeric("claimed", { precision: 14, scale: 2, mode: "number" }).notNull().default(0),
    invoiced: numeric("invoiced", { precision: 14, scale: 2, mode: "number" }).notNull(),
    currency: text("currency").$type<"CZK" | "EUR">().notNull(),
    note: text("note").notNull().default(""),
    live: boolean("live").notNull().default(true),
    allocations: jsonb("allocations").$type<HaulierInvoiceAllocation[]>().notNull().default([]),
    /** A credit note's line: what it gives back on the trip or delivery (`invoiced`, positive); never the target's one live invoice line */
    credit: boolean("credit").notNull().default(false),
    /**
     * A CZK line against a trip or delivery priced in EUR (Owl Council 3, F7): the price's currency, what was expected in
     * it, and the ČNB rate of the invoice's DUZP (its issue day without one) it was turned into CZK at; null otherwise.
     */
    priceCurrency: text("price_currency").$type<"CZK" | "EUR">(),
    priceExpected: numeric("price_expected", { precision: 14, scale: 2, mode: "number" }),
    rate: numeric("rate", { precision: 12, scale: 6, mode: "number" }),
  },
  (table) => [
    ...defaultTableIndexes("trucking_haulier_invoice_line", table),
    tenantIndex("trucking_haulier_invoice_line", table),
    index("trucking_haulier_invoice_line_invoice_idx").on(table.invoiceId),
    uniqueIndex("trucking_haulier_invoice_line_target_unique")
      .on(table.companyId, table.targetKind, table.targetId)
      .where(sql`deleted_at IS NULL AND live AND NOT credit`),
    foreignKey({ name: "trucking_haulier_invoice_line_invoice_fk", columns: [table.invoiceId], foreignColumns: [truckingHaulierInvoiceTable.id] }).onDelete("restrict"),
    check("trucking_haulier_invoice_line_kind_check", sql`${table.targetKind} IN ('TRIP', 'PARTNER_LEG')`),
    check("trucking_haulier_invoice_line_currency_check", sql`${table.currency} IN ('CZK', 'EUR')`),
  ],
);

/** A part of an approved line's real cost: to a job's Costs Breakdown, or kept in Trucking's ledger (internal job). */
export interface HaulierInvoiceAllocation {
  shipmentId: string;
  sourceRef: string;
  amount: number;
  currency: "CZK" | "EUR";
  internal: boolean;
}

export type TruckingHaulierInvoiceRecord = typeof truckingHaulierInvoiceTable.$inferSelect;
export type NewTruckingHaulierInvoiceRecord = typeof truckingHaulierInvoiceTable.$inferInsert;
export type TruckingHaulierInvoiceLineRecord = typeof truckingHaulierInvoiceLineTable.$inferSelect;
export type NewTruckingHaulierInvoiceLineRecord = typeof truckingHaulierInvoiceLineTable.$inferInsert;

// Approved haulier invoices and credit notes handed to Pohoda as received documents (Owl Council 3, D13): each export
// as its file (kept whole, so "Download again" gives the same bytes) and the DUZP days it covered.
export const truckingPohodaExportTable = pgTable(
  "trucking_pohoda_export",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    documents: integer("documents").notNull().default(0),
    /** The invoices it carried */
    invoiceIds: jsonb("invoice_ids").$type<string[]>().notNull().default([]),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    /** The file, base64 of its Windows-1250 bytes */
    fileBase64: text("file_base64").notNull(),
    /** The documents it could not put in the file, with why (Review 3 R3A-3; Test Council S11-04): kept, not only said once in the dialog */
    skipped: jsonb("skipped").$type<{ invoiceNumber: string; haulierName: string; kind: "INVOICE" | "CREDIT_NOTE"; reason: string }[]>().notNull().default([]),
    createdByUserId: uuid("created_by_user_id"),
    createdBy: text("created_by").notNull().default(""),
  },
  (table) => [...defaultTableIndexes("trucking_pohoda_export", table), tenantIndex("trucking_pohoda_export", table)],
);

export type TruckingPohodaExportRecord = typeof truckingPohodaExportTable.$inferSelect;
