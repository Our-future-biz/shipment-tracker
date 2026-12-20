import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

// The variable symbol a payment of a haulier's invoice carries, written once: for the expression index that serves the
// bank's look-up of the documents a payment names (haulierInvoice.schema) and for that query (haulierInvoice.repository
// paidFromBankNamed). Postgres uses an expression index only for the very same expression.

/**
 * The invoice number's digits, the last ten, without leading zeros - Invoicing's haulierBankMatch symbolOf as it
 * compares one (sameSymbol drops the zeros a bank drops): "FV 2026/0400" → "20260400".
 */
export const invoiceSymbolSql = (invoiceNumber: PgColumn): SQL<string> => sql<string>`ltrim(right(regexp_replace(${invoiceNumber}, '[^0-9]', '', 'g'), 10), '0')`;
