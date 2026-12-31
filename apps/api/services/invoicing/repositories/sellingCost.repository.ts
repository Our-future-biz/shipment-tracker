import { and, asc, eq, inArray, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { agentChargeLines, planAgentLines, type AgentChargeInput, type AgentLinesOutcome, type AgentLinesPlan } from "../lib/agentCharges";
import { billingCurrencyLock } from "./billingCurrencyLock.repository";
import { invoiceRepository } from "./invoice.repository";
import { importQuoteLock, replacedByLaterCopy } from "./quoteCopyLock.repository";
import { truckingLinesLock } from "./truckingLines.repository";
import {
  invoiceSellingCostTable as t,
  type InvoiceSellingCostRecord,
  type NewInvoiceSellingCostRecord,
} from "../schemas/invoiceSellingCost.schema";
import type { SellingVatCode } from "../interfaces/interfaces";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = typeof db | Tx;

/** One negative row a partial credit note puts on the shipment (lib/partialCredit). */
export interface CreditRowInput {
  /** Taken before the credit note's lines are written: each line names its row as its source. */
  id: string;
  /** The selling row the credited invoice line was made from, when it had one */
  sourceRowId: string | null;
  /** The invoice line's text */
  lineText: string;
  /** What was credited, in the line's own currency (positive) */
  amount: number;
  currency: string;
  vatCode: string;
}

const SELLING_VAT = new Set<string>(["S21", "Z69", "RC", "OUT"]);

// Every query on a line also matches its shipment, so a line can only be written through its
// own shipment's URL. Rows pushed by Trucking (source_trucking_ref) are read-only here: no line
// write reaches them. A row a master job's split keeps (source_master_job_ref) has its charge,
// amount and currency from the split, but how it is billed is the shipment's: putting it on an
// invoice, its own line text and its VAT code - a write of only those reaches it too. Taking it
// off the invoice bills it for nothing, so that is a manager's (`mayUntickSplit`); anyone else asks
// for the row's deletion, which a manager approves.
const SPLIT_ROW_BILLING = new Set<string>(["invoice", "customer", "vatCode"]);
const billingOnly = (data: Partial<NewInvoiceSellingCostRecord>, mayUntickSplit: boolean) =>
  Object.keys(data).every((k) => SPLIT_ROW_BILLING.has(k)) && (data.invoice !== false || mayUntickSplit);
const lineOf = (id: string, companyId: string, shipmentId: string, splitRowToo = false) =>
  and(
    eq(t.id, id),
    eq(t.companyId, companyId),
    eq(t.shipmentId, shipmentId),
    isNull(t.deletedAt),
    isNull(t.sourceTruckingRef),
    splitRowToo ? undefined : isNull(t.sourceMasterJobRef),
  );

/**
 * What a line write owes, in the write's own transaction: `before` is the line as it was (null for a
 * new one), `after` as it is now (null once deleted). invoicing.service hands one in so that the
 * shipment's statuses follow a charge added or taken away after invoicing (lib/shipmentStatus).
 */
export type AfterSellingWrite = (tx: Tx, before: InvoiceSellingCostRecord | null, after: InvoiceSellingCostRecord | null) => Promise<void>;

/** One line of a write that changes several at once (a Trucking push): `before` null for a new line, `now` null once deleted. */
export interface SellingLineWrite {
  before: SellingLineValue | null;
  now: SellingLineValue | null;
}
/** What a line's follow-up reads of it: its value, and its text for the shipment's history. */
export type SellingLineValue = Pick<InvoiceSellingCostRecord, "description" | "category" | "qty" | "amount" | "currency">;

/** What a write of several lines owes, in its own transaction, as AfterSellingWrite does for one. */
export type AfterSellingSetWrite = (tx: Tx, writes: SellingLineWrite[]) => Promise<void>;

/** The lines an agent booking made, also those a change of it wrote or took off since (lib/agentCharges agentChangeRef). */
const ofAgentBooking = (bookingRef: string) => sql`(${t.sourceAgentRef} = ${bookingRef} OR ${t.sourceAgentRef} LIKE ${`${bookingRef}:%`})`;

class SellingCostRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "invoice_selling_cost");
  }

  /** Live rows of these shipments (the job-profit report reads many jobs at once). */
  async listByShipmentIds(companyId: string, shipmentIds: string[]): Promise<InvoiceSellingCostRecord[]> {
    if (!shipmentIds.length) return [];
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), isNull(t.deletedAt)));
  }

  async listByShipmentId(shipmentId: string, companyId: string, reader: Reader = db): Promise<InvoiceSellingCostRecord[]> {
    return reader
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
  }

  /**
   * The live selling rows of the shipments an Invoicing queue view lists, ticked for Invoice or not:
   * only those shipments' (at most the view's limit), never every row the company has.
   */
  async listLiveByShipments(
    shipmentIds: string[],
    companyId: string,
  ): Promise<Pick<InvoiceSellingCostRecord, "id" | "shipmentId" | "qty" | "amount" | "currency" | "invoice" | "sourceCreditNoteId">[]> {
    const ids = [...new Set(shipmentIds)];
    if (!ids.length) return [];
    // sourceCreditNoteId too: the row a partial credit note puts on the job is no line of its own in
    // "Lines invoiced" (user council B19, billingQueue countInvoicedLines), as the job's header counts it.
    return this.db
      .select({ id: t.id, shipmentId: t.shipmentId, qty: t.qty, amount: t.amount, currency: t.currency, invoice: t.invoice, sourceCreditNoteId: t.sourceCreditNoteId })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, ids), isNull(t.deletedAt)));
  }

  /**
   * Adds a line, and what it owes (`after`) with it in one transaction - under the shipment's
   * trucking-lines lock, the one an invoice issue takes, so the line and an invoice being issued
   * meanwhile are written one after the other, and their follow-ups are made in that order. Its
   * billing-currency lock (shared) comes first.
   *
   * `values.id` is the page's own key of a line it adds: sent again after a lost answer, it answers the line added the
   * first time (fault 293). Null when the shipment has no live line of that id (it was deleted since).
   */
  async createLine(companyId: string, values: Omit<NewInvoiceSellingCostRecord, "companyId">, after?: AfterSellingWrite): Promise<InvoiceSellingCostRecord | null> {
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, values.shipmentId, "shared");
      await truckingLinesLock(tx, values.shipmentId);
      const insert = tx.insert(t).values({ ...values, companyId });
      const [row] = await (values.id ? insert.onConflictDoNothing({ target: t.id }).returning() : insert.returning());
      if (!row && values.id) {
        const [added] = await tx
          .select()
          .from(t)
          .where(and(eq(t.id, values.id), eq(t.companyId, companyId), eq(t.shipmentId, values.shipmentId), isNull(t.deletedAt)))
          .limit(1);
        return added ?? null;
      }
      await after?.(tx, null, row!);
      return row!;
    });
  }

  /**
   * Undo of a delete: the line comes back as it was - its VAT code, the warehouse charge it was accepted from, when it
   * was added - at `sortOrder` when given, under the locks a new line takes. Not a line Trucking, a master job or a
   * credit note keeps. "replaced": its warehouse charge was added again since, or a quote's lines copied since took the
   * place of its own - bringing it back would bill the customer twice.
   */
  async restoreLine(id: string, companyId: string, shipmentId: string, sortOrder: number | undefined, after?: AfterSellingWrite): Promise<InvoiceSellingCostRecord | "replaced" | null> {
    const deleted = and(
      eq(t.id, id),
      eq(t.companyId, companyId),
      eq(t.shipmentId, shipmentId),
      isNotNull(t.deletedAt),
      isNull(t.sourceTruckingRef),
      isNull(t.sourceMasterJobRef),
      isNull(t.sourceCreditNoteId),
      isNull(t.replacedByTruckingRef),
      isNull(t.waivedAt),
    );
    const live = and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt));
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await importQuoteLock(tx, shipmentId);
      await truckingLinesLock(tx, shipmentId);
      const [line] = await tx.select().from(t).where(deleted).limit(1);
      if (!line) return null;
      if (line.sourceWarehouseRef && line.deletedAt) {
        const [other] = await tx.select({ id: t.id }).from(t).where(and(live, eq(t.sourceWarehouseRef, line.sourceWarehouseRef), gt(t.createdAt, line.deletedAt))).limit(1);
        if (other) return "replaced" as const;
      }
      if (await replacedByLaterCopy(tx, t, id, companyId, shipmentId)) return "replaced" as const;
      const [row] = await tx
        .update(t)
        .set({ deletedAt: null, updatedAt: new Date(), ...(sortOrder === undefined ? {} : { sortOrder }) })
        .where(deleted)
        .returning();
      if (row) await after?.(tx, null, row);
      return row ?? null;
    });
  }

  /**
   * The lines of an agent booking accepted as this shipment, unless the booking's were added before - deleted since by a
   * person or not. Under the shipment's lock, as createWarehouseLine. How many were added.
   */
  async createAgentLines(companyId: string, shipmentId: string, sourceAgentRef: string, collectFor: string, lines: Omit<NewInvoiceSellingCostRecord, "companyId" | "shipmentId" | "sourceAgentRef">[], after?: AfterSellingWrite): Promise<number> {
    if (lines.length === 0) return 0;
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await truckingLinesLock(tx, shipmentId);
      const [before] = await tx.select({ id: t.id }).from(t).where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), ofAgentBooking(sourceAgentRef))).limit(1);
      if (before) return 0;
      const rows = await tx.insert(t).values(lines.map((l) => ({ ...l, companyId, shipmentId, sourceAgentRef, collectFor: l.collect ? collectFor : null }))).returning();
      for (const row of rows) await after?.(tx, null, row);
      return rows.length;
    });
  }

  /**
   * Changes the lines of an accepted agent booking to what is agreed now (lib/agentCharges planAgentLines), once for each
   * change (`changeRef`). With `check` nothing is written: it says what would be. Before the booking's own lines are added - they
   * may still be on their way - its charges of now are.
   */
  async changeAgentLines(
    companyId: string,
    shipmentId: string,
    refs: { booking: string; change: string; agentId: string },
    was: readonly AgentChargeInput[],
    now: readonly AgentChargeInput[],
    { check, after }: { check: boolean; after?: AfterSellingWrite },
  ): Promise<{ outcome: AgentLinesOutcome; written: number }> {
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await truckingLinesLock(tx, shipmentId);
      const all = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), ofAgentBooking(refs.booking)))
        .orderBy(asc(t.sortOrder), asc(t.createdAt));
      if (all.some((r) => r.sourceAgentRef === refs.change)) return { outcome: "same", written: 0 };
      const live = all.filter((r) => r.deletedAt === null);
      const plan: AgentLinesPlan =
        all.length === 0
          ? { outcome: "written", update: [], remove: [], add: [...now] }
          : planAgentLines(live.map((r) => ({ id: r.id, description: r.description ?? "", qty: r.qty ?? "1", amount: r.amount ?? "0", currency: r.currency ?? "" })), await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId, tx), was, now);
      if (plan.outcome !== "written" || check) return { outcome: plan.outcome, written: 0 };
      const at = new Date();
      const writes: [string, Partial<NewInvoiceSellingCostRecord>][] = [...plan.update.map((u): [string, Partial<NewInvoiceSellingCostRecord>] => [u.id, { amount: u.amount, agentCharge: u.agentCharge, agentChangedAt: null }]), ...plan.remove.map((id): [string, Partial<NewInvoiceSellingCostRecord>] => [id, { deletedAt: at, agentCharge: null }])];
      for (const [id, set] of writes) {
        const [row] = await tx.update(t).set({ ...set, sourceAgentRef: refs.change, updatedAt: at }).where(and(eq(t.companyId, companyId), eq(t.id, id))).returning();
        await after?.(tx, live.find((r) => r.id === id)!, set.deletedAt ? null : row!);
      }
      const added = plan.add.length > 0 ? await tx.insert(t).values(agentChargeLines(plan.add).map((l) => ({ ...l, sortOrder: all.length + l.sortOrder, companyId, shipmentId, collectFor: l.collect ? refs.agentId : null, sourceAgentRef: all.length === 0 ? refs.booking : refs.change }))).returning() : [];
      for (const row of added) await after?.(tx, null, row);
      return { outcome: "written", written: writes.length + added.length };
    });
  }

  /** The live rows of a shipment that were accepted from a warehouse charge (sourceWarehouseRef). */
  async listWarehouseLines(shipmentId: string, companyId: string): Promise<InvoiceSellingCostRecord[]> {
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt), sql`${t.sourceWarehouseRef} is not null`))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
  }

  /**
   * Adds the line of a warehouse charge unless the shipment has a live one of that reference
   * already (then that one is answered, `created` false) - under the shipment's lock, so two clicks
   * at once add one line. What a new line owes (`after`) is written with it. Its billing-currency lock
   * (shared) comes first.
   *
   * `beyondQty`: storage that grew after it was invoiced (fault 95). The live lines of the reference are all on an
   * invoice and bill exactly this quantity: what came since is added beside them. Any other time they are the answer.
   */
  async createWarehouseLine(
    companyId: string,
    values: Omit<NewInvoiceSellingCostRecord, "companyId"> & { sourceWarehouseRef: string },
    after?: AfterSellingWrite,
    beyondQty?: number,
  ): Promise<{ row: InvoiceSellingCostRecord; created: boolean }> {
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, values.shipmentId, "shared");
      await truckingLinesLock(tx, values.shipmentId);
      const existing = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.shipmentId, values.shipmentId), eq(t.sourceWarehouseRef, values.sourceWarehouseRef), isNull(t.deletedAt)))
        .orderBy(asc(t.createdAt));
      if (existing.length) {
        const latest = { row: existing[existing.length - 1]!, created: false };
        if (beyondQty === undefined) return latest;
        const invoiced = await invoiceRepository.invoicedSellingRowIds(values.shipmentId, companyId, tx);
        const billed = existing.reduce((sum, r) => sum + Number(r.qty ?? 1), 0);
        if (existing.some((r) => !invoiced.has(r.id)) || Math.abs(billed - beyondQty) >= 0.005) return latest;
      }
      const [row] = await tx
        .insert(t)
        .values({ ...values, companyId })
        .returning();
      await after?.(tx, null, row!);
      return { row: row!, created: true };
    });
  }

  async updateLine(
    id: string,
    companyId: string,
    shipmentId: string,
    data: Partial<NewInvoiceSellingCostRecord>,
    { mayUntickSplit = false } = {},
  ): Promise<InvoiceSellingCostRecord | null> {
    const [row] = await this.db
      .update(t)
      .set({ ...data, updatedAt: new Date() })
      .where(lineOf(id, companyId, shipmentId, billingOnly(data, mayUntickSplit)))
      .returning();
    return row ?? null;
  }

  /**
   * Changes (or, with `delete`, soft-deletes) a row unless it is on an issued, not credited
   * invoice: "invoiced" then, and nothing is written. The check and the write are one transaction
   * under the shipment's trucking-lines lock, the one an invoice issue takes, so a row can't be
   * changed while an invoice with it is being issued. `asRead` says whether the line still is what the
   * page showed; if not, "changed" and nothing is written (fault 292).
   */
  async writeUnlessInvoiced(
    id: string,
    companyId: string,
    shipmentId: string,
    change: { delete: true } | { data: Partial<NewInvoiceSellingCostRecord> },
    { mayUntickSplit = false, after, asRead }: { mayUntickSplit?: boolean; after?: AfterSellingWrite; asRead?: (row: InvoiceSellingCostRecord) => boolean } = {},
  ): Promise<InvoiceSellingCostRecord | "invoiced" | "changed" | null> {
    return this.db.transaction(async (tx) => {
      await truckingLinesLock(tx, shipmentId);
      if ((await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId, tx)).has(id)) return "invoiced" as const;
      // The line as it was, for what the write owes: read only when something is owed.
      const [before] = after || asRead ? await tx.select().from(t).where(lineOf(id, companyId, shipmentId, true)).limit(1) : [];
      if (before && asRead && !asRead(before)) return "changed" as const;
      const now = new Date();
      const [row] = await tx
        .update(t)
        .set("delete" in change ? { deletedAt: now, updatedAt: now } : { ...change.data, updatedAt: now })
        .where(lineOf(id, companyId, shipmentId, "data" in change && billingOnly(change.data, mayUntickSplit)))
        .returning();
      if (row && after) await after(tx, before ?? null, "delete" in change ? null : row);
      return row ?? null;
    });
  }

  /** Whether this is a live row a master job's split keeps on the shipment. */
  async isSplitRow(id: string, companyId: string, shipmentId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ ref: t.sourceMasterJobRef })
      .from(t)
      .where(and(eq(t.id, id), eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .limit(1);
    return !!row?.ref;
  }

  async softDeleteForShipment(shipmentId: string, companyId: string): Promise<void> {
    await this.db
      .update(t)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)));
  }

  /**
   * The negative rows of a partial credit note: one per credited line, below the shipment's other
   * rows, with the charge of the row the line was made from. They lower the shipment's revenue by
   * what was credited, and are its lines' sources, so they count as invoiced while the invoice stands.
   */
  async insertCreditRows(tx: Tx, companyId: string, shipmentId: string, creditNote: { id: string; number: string }, rows: CreditRowInput[]): Promise<void> {
    if (!rows.length) return;
    const sourceIds = rows.map((r) => r.sourceRowId).filter((x): x is string => !!x);
    const sources = sourceIds.length
      ? await tx.select({ id: t.id, category: t.category, collect: t.collect }).from(t).where(and(eq(t.companyId, companyId), inArray(t.id, sourceIds)))
      : [];
    const categoryOf = new Map(sources.map((r) => [r.id, r.category]));
    // What is credited of money collected for an agent lowers no revenue of ours, as it was none.
    const collected = new Set(sources.filter((r) => r.collect).map((r) => r.id));
    const [{ last }] = await tx
      .select({ last: sql<number>`coalesce(max(${t.sortOrder}), 0)::int` })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)));
    await tx.insert(t).values(
      rows.map((r, i) => ({
        id: r.id,
        companyId,
        shipmentId,
        category: (r.sourceRowId && categoryOf.get(r.sourceRowId)) || "",
        description: `Credited on ${creditNote.number}`,
        customer: `${r.lineText} - credit note ${creditNote.number}`,
        qty: "1.00",
        amount: (-r.amount).toFixed(2),
        currency: r.currency || "CZK",
        invoice: true,
        collect: !!r.sourceRowId && collected.has(r.sourceRowId),
        vatCode: SELLING_VAT.has(r.vatCode) ? (r.vatCode as SellingVatCode) : null,
        sortOrder: (last ?? 0) + 1 + i,
        sourceCreditNoteId: creditNote.id,
      })),
    );
  }
}

export const sellingCostRepository = new SellingCostRepository();
