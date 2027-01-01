import { and, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { db } from "../db/db";
import { agentRef, changedByUs, owedOf } from "../lib/agentCharges";
import { buyingLineText } from "../lib/costHistory";
import { invoiceCostTable as costs } from "../schemas/invoiceCost.schema";
import { invoiceLineTable as invoiceLines, invoiceTable as invoices } from "../schemas/invoice.schema";
import { invoiceSellingCostTable as selling, type InvoiceSellingCostRecord } from "../schemas/invoiceSellingCost.schema";
import { billingCurrencyLock } from "./billingCurrencyLock.repository";
import { invoiceRepository } from "./invoice.repository";
import { receivableRepository, type InvoiceFigures } from "./receivable.repository";
import { truckingLinesLock } from "./truckingLines.repository";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A cost line's words before and after, for the shipment's history; null where it stayed as it was. */
export type OwedChange = { before: string; after: string } | null;

const nextSort = async (tx: Tx, companyId: string, shipmentId: string): Promise<number> => {
  const [row] = await tx.select({ last: max(costs.sortOrder) }).from(costs).where(and(eq(costs.companyId, companyId), eq(costs.shipmentId, shipmentId), isNull(costs.deletedAt)));
  return (row?.last ?? -1) + 1;
};

// The lines a handling agent's booking and charges made on our jobs (Council Outlay 18, step 9; lib/agentCharges).
export const agentLineRepository = {
  /**
   * After a write of a selling line, in its transaction: one of us gave the agent's line another amount - stamped, the agent
   * reads it - and a collectable's cost line follows it (added, changed, taken off, back again), as long as the agent's own
   * invoice has not come: a cost with a real amount or on a supplier invoice stays as it is.
   */
  async follow(tx: Tx, before: InvoiceSellingCostRecord | null, now: InvoiceSellingCostRecord | null, vendor: string): Promise<OwedChange> {
    const line = now ?? before;
    if (!line?.sourceAgentRef) return null;
    const { companyId, shipmentId } = line;
    const at = new Date();
    if (before && now && changedByUs(before, now)) await tx.update(selling).set({ agentChangedAt: at }).where(and(eq(selling.companyId, companyId), eq(selling.id, line.id)));
    if (!line.collect) return null;
    const [owed] = await tx.select().from(costs).where(and(eq(costs.companyId, companyId), eq(costs.collectedSellingId, line.id))).limit(1);
    if (!owed) {
      if (!now || !now.collectFor) return null;
      const [made] = await tx
        .insert(costs)
        .values({ companyId, shipmentId, ...owedOf(now), supplierCustomerId: now.collectFor, vendor, collectedSellingId: now.id, sortOrder: await nextSort(tx, companyId, shipmentId) })
        .returning();
      return { before: "", after: buyingLineText(made!) };
    }
    if (owed.realAmount !== null || owed.supplierInvoiceId) return null;
    const was = owed.deletedAt ? "" : buyingLineText(owed);
    const [row] = await tx
      .update(costs)
      .set(now ? { ...owedOf(now), deletedAt: null, updatedAt: at } : { deletedAt: at, updatedAt: at })
      .where(and(eq(costs.companyId, companyId), eq(costs.id, owed.id)))
      .returning();
    const is = now ? buyingLineText(row!) : "";
    return was === is ? null : { before: was, after: is };
  },

  /** The booking's collectables from before whom they are for was kept: told it now, each with its cost line. */
  async oweEarlier(companyId: string, shipmentId: string, bookingId: string, agentId: string, vendor: string): Promise<OwedChange[]> {
    const ref = agentRef(bookingId);
    return db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await truckingLinesLock(tx, shipmentId);
      const rows = await tx
        .update(selling)
        .set({ collectFor: agentId })
        .where(
          and(
            eq(selling.companyId, companyId),
            eq(selling.shipmentId, shipmentId),
            eq(selling.collect, true),
            isNull(selling.collectFor),
            isNull(selling.deletedAt),
            sql`(${selling.sourceAgentRef} = ${ref} OR ${selling.sourceAgentRef} LIKE ${`${ref}:%`})`,
          ),
        )
        .returning();
      const out: OwedChange[] = [];
      for (const row of rows) out.push(await this.follow(tx, null, row, vendor));
      return out;
    });
  },

  /**
   * The agent's charge to us a manager accepted, as an estimated cost of the job - once: "same" when it was written before,
   * deleted since or not. "billed": the job has an invoice, and its estimates stay as they were.
   */
  async addCharge(
    companyId: string,
    shipmentId: string,
    sourceAgentRef: string,
    line: { category: string; description: string; amount: string; currency: string; supplierCustomerId: string; vendor: string },
    check: boolean,
    late = false,
  ): Promise<{ outcome: "written" | "late" | "same" | "billed"; text: string }> {
    return db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await truckingLinesLock(tx, shipmentId);
      const [before] = await tx.select({ afterInvoicing: costs.afterInvoicing }).from(costs).where(and(eq(costs.companyId, companyId), eq(costs.sourceAgentRef, sourceAgentRef))).limit(1);
      if (before) return { outcome: before.afterInvoicing ? "late" : "same", text: "" };
      const billed = (await invoiceRepository.billedShipmentIds([shipmentId], companyId, tx)).has(shipmentId);
      if (billed && !late) return { outcome: "billed", text: "" };
      const outcome = billed ? "late" : "written";
      if (check) return { outcome, text: "" };
      const { amount, currency, ...rest } = line;
      const [row] = await tx
        .insert(costs)
        .values({ companyId, shipmentId, ...rest, estQty: "1.00", estAmount: amount, estCurrency: currency, sourceAgentRef, afterInvoicing: billed, sortOrder: await nextSort(tx, companyId, shipmentId) })
        .returning();
      return { outcome, text: buyingLineText(row!) };
    });
  },

  /** The lines of these bookings of the agent's on these jobs, deleted ones too. */
  async linesOf(companyId: string, bookingIds: string[]): Promise<{ bookingId: string; line: InvoiceSellingCostRecord }[]> {
    if (!bookingIds.length) return [];
    const bookingId = sql<string>`split_part(${selling.sourceAgentRef}, ':', 2)`;
    return db
      .select({ bookingId, line: selling })
      .from(selling)
      .where(and(eq(selling.companyId, companyId), sql`${selling.sourceAgentRef} LIKE 'agent-booking:%'`, inArray(bookingId, bookingIds.map((id) => id.toLowerCase()))));
  },

  /** Whether the collectable is still on Selling. */
  async collects(companyId: string, sellingId: string): Promise<boolean> {
    const [row] = await db.select({ id: selling.id }).from(selling).where(and(eq(selling.companyId, companyId), eq(selling.id, sellingId), isNull(selling.deletedAt))).limit(1);
    return !!row;
  },

  /** The open invoice each of these collectables is billed on now, with its figures; one on none is left out. */
  async billedOn(companyId: string, sellingIds: string[]): Promise<Map<string, InvoiceFigures>> {
    const ids = [...new Set(sellingIds)];
    if (!ids.length) return new Map();
    const rows = await db
      .select({ sellingId: invoiceLines.sourceSellingCostId, invoiceId: invoices.id })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoiceLines.companyId, companyId),
          isNull(invoices.deletedAt),
          isNull(invoiceLines.deletedAt),
          eq(invoices.kind, "invoice"),
          eq(invoices.status, "issued"),
          inArray(invoiceLines.sourceSellingCostId, ids),
        ),
      )
      .orderBy(desc(invoices.createdAt));
    const invoiceIds = [...new Set(rows.map((r) => r.invoiceId))];
    if (!invoiceIds.length) return new Map();
    const figures = new Map((await receivableRepository.figures(companyId, { invoiceIds }, invoiceIds.length)).map((f) => [f.invoice.id, f]));
    return new Map(rows.flatMap((r) => (r.sellingId && figures.has(r.invoiceId) ? [[r.sellingId, figures.get(r.invoiceId)!] as const] : [])));
  },
};
