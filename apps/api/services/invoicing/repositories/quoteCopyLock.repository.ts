import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { db } from "../db/db";
import type { invoiceCostTable } from "../schemas/invoiceCost.schema";
import type { invoiceSellingCostTable } from "../schemas/invoiceSellingCost.schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** One copy of a quote into a shipment at a time, and no undo of a deleted line meanwhile. After the billing-currency lock, before the trucking-lines one. */
export const importQuoteLock = (tx: Tx, shipmentId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import-quote:${shipmentId}`}))`);

/**
 * Whether a line copied from a quote made way for a later copy: the shipment has a live line of a copy made after the
 * line's own, and the line was gone by then. One deleted by hand long after that copy was beside it, not replaced: the
 * lines of two copies stood side by side before December 2026, and an invoiced line still stays. The minute is for the
 * copy itself, which deletes a moment after its own start. All the lines of one copy are added at one moment (its transaction's), compared here in the database:
 * a date read out of it is cut to the millisecond, so a line of the same copy would look newer.
 */
export async function replacedByLaterCopy(
  tx: Tx,
  table: typeof invoiceCostTable | typeof invoiceSellingCostTable,
  id: string,
  companyId: string,
  shipmentId: string,
): Promise<boolean> {
  // The two tables have the same columns for this.
  const t = table as typeof invoiceCostTable;
  const [later] = await tx
    .select({ id: t.id })
    .from(t)
    .where(
      and(
        eq(t.companyId, companyId),
        eq(t.shipmentId, shipmentId),
        isNull(t.deletedAt),
        ne(t.sourceQuoteNumber, ""),
        sql`exists (select 1 from ${t} mine where mine.id = ${id} and mine.company_id = ${companyId} and mine.source_quote_number <> ''
          and ${t.createdAt} > mine.created_at and ${t.createdAt} > mine.deleted_at - interval '1 minute')`,
      ),
    )
    .limit(1);
  return !!later;
}
