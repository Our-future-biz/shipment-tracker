import { and, asc, count, desc, eq, inArray, isNotNull, isNull, max, ne, notInArray, or, sql } from "drizzle-orm";
import { TenantRepository, type InsertForCompany } from "../../../lib/db/repository";
import { BUSINESS_TZ } from "../../../lib/businessDate";
import { db } from "../db/db";
import { invoiceCostTable as t, type InvoiceCostRecord, type NewInvoiceCostRecord } from "../schemas/invoiceCost.schema";
import { supplierInvoiceTable as si } from "../schemas/supplierInvoice.schema";
import type { ExpectedGroupRow, ReceivedTotalsRow, SupplierCostRow } from "../lib/supplierCosts";
import { invoiceNumberKey, isSameDocument, ontoEstimates, type OpenEstimateRow } from "../lib/invoiceLines";
import { billingCurrencyLock, supplierInvoiceNumberLock } from "./billingCurrencyLock.repository";
import { importQuoteLock, replacedByLaterCopy } from "./quoteCopyLock.repository";
import { quoteStandingOf, type QuoteStanding } from "../lib/quoteStanding";
import { NOT_REPLACED } from "./replacedEstimate";
import { truckingLinesLock } from "./truckingLines.repository";
import type { EstimateCopyRow } from "../utils/estimateCopy.utils";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = typeof db | Tx;

/** A buying row of an invoice read line by line, as addInvoiceRows writes it. */
export interface InvoiceRowWrite {
  shipmentId: string;
  category: string;
  description: string;
  realAmount: string;
  realCurrency: string;
}

// Every query on a line also matches its shipment, so a line can only be written through its
// own shipment's URL. Rows pushed by Trucking (source_trucking_ref) are kept by Trucking, and a
// master job's shares (source_master_job_ref) by the master job: read-only here, no line write reaches them.
const lineOf = (id: string, companyId: string, shipmentId: string) =>
  and(eq(t.id, id), eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt), isNull(t.sourceTruckingRef), isNull(t.sourceMasterJobRef));
const deletedLineOf = (id: string, companyId: string, shipmentId: string) =>
  and(eq(t.id, id), eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNotNull(t.deletedAt), isNull(t.sourceTruckingRef), isNull(t.sourceMasterJobRef), isNull(t.replacedByTruckingRef));

/**
 * A billed line's real cost as it was read: its write goes through only while the line still has it, else no row
 * comes back and the save is refused as changed meanwhile (mock council S1-06). `openInvoiceId`, for a late real cost
 * put right while its supplier invoice waits for approval (lib/billedLock "open"): the line is still on that invoice
 * and it is still booked and unpaid when written, so an approval or a payment landing between the read and the write
 * lets no change through (system-21 mock council review). `supplierInvoiceId` with `invoiceNumber`: the invoice Accounts
 * Payable was asked about (beforeLineChange), so a line that came to another one since - a paid one - is not written.
 */
export type RealCostAsRead = Partial<Pick<InvoiceCostRecord, "realQty" | "realAmount" | "realCurrency" | "estQty" | "estAmount" | "estCurrency" | "category" | "description" | "vendor" | "invoiceNumber" | "supplierInvoiceId">> & { openInvoiceId?: string };
const asReadOf = (read: RealCostAsRead | undefined) =>
  read
    ? [
        read.realAmount !== undefined ? sql`${t.realAmount} IS NOT DISTINCT FROM ${read.realAmount}::numeric` : undefined,
        read.realQty !== undefined ? sql`${t.realQty} IS NOT DISTINCT FROM ${read.realQty}::numeric` : undefined,
        read.realCurrency !== undefined ? sql`${t.realCurrency} = ${read.realCurrency}` : undefined,
        read.estAmount !== undefined ? sql`${t.estAmount} IS NOT DISTINCT FROM ${read.estAmount}::numeric` : undefined,
        read.estQty !== undefined ? sql`${t.estQty} IS NOT DISTINCT FROM ${read.estQty}::numeric` : undefined,
        read.estCurrency !== undefined ? eq(t.estCurrency, read.estCurrency) : undefined,
        read.category !== undefined ? eq(t.category, read.category) : undefined,
        read.description !== undefined ? eq(t.description, read.description) : undefined,
        read.vendor !== undefined ? eq(t.vendor, read.vendor) : undefined,
        read.invoiceNumber !== undefined ? eq(t.invoiceNumber, read.invoiceNumber) : undefined,
        read.supplierInvoiceId !== undefined ? sql`${t.supplierInvoiceId} IS NOT DISTINCT FROM ${read.supplierInvoiceId}::uuid` : undefined,
        read.openInvoiceId !== undefined
          ? sql`EXISTS (SELECT 1 FROM supplier_invoice h WHERE h.id = ${t.supplierInvoiceId} AND h.id = ${read.openInvoiceId}::uuid AND h.company_id = ${t.companyId} AND h.deleted_at IS NULL AND h.status = 'booked' AND h.paid_on IS NULL)`
          : undefined,
      ]
    : [];

/** What runs first in a line's write, in its transaction: the approval its supplier invoice loses by it (services/supplierInvoice beforeLineChange). */
export type BeforeLineWrite = (tx: Tx) => Promise<void>;

/** A write that wrote nothing it was asked for, and what it answers then (writtenOrRolledBack). */
class NothingWritten extends Error {
  constructor(readonly answer: unknown) {
    super("nothing written");
  }
}

/**
 * `work` in a transaction of its own. When `written` says its answer wrote nothing it was asked for - a line changed
 * meanwhile or gone, a copy replaced, a repeat - it is rolled back, with what ran in it first (an approval taken back,
 * BeforeLineWrite), and that answer is given all the same; otherwise it all commits.
 */
async function writtenOrRolledBack<T>(work: (tx: Tx) => Promise<T>, written: (answer: T) => boolean): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      const answer = await work(tx);
      if (!written(answer)) throw new NothingWritten(answer);
      return answer;
    });
  } catch (err) {
    if (err instanceof NothingWritten) return err.answer as T;
    throw err;
  }
}

// Rows entered in Costs Breakdown itself (not pushed by Trucking, not a master job's share).
const ENTERED_HERE = [isNull(t.sourceTruckingRef), isNull(t.sourceMasterJobRef)];

// A row an invoice's real cost can go onto: live, entered here, an estimate with no real cost and no
// invoice number yet. Filled, it is no longer open, so a second invoice never overwrites the first.
const OPEN_ESTIMATE = and(isNull(t.deletedAt), ...ENTERED_HERE, isNull(t.collectedSellingId), isNotNull(t.estAmount), isNull(t.realAmount), sql`btrim(${t.invoiceNumber}) = ''`);

// A supplier's live rows entered here and not yet paid, linked to its company (picked, or its haulier id): the
// predicates of the two open-line indexes (invoicing migration 0022).
const openOf = (companyId: string, supplierId: string) =>
  and(eq(t.companyId, companyId), isNull(t.deletedAt), ...ENTERED_HERE, isNull(t.paidOn), or(eq(t.supplierCustomerId, supplierId), eq(t.haulierId, supplierId)));

// A line's amount as Costs Breakdown counts it: price × quantity (none typed = 1), to the cent (lib/invoiceCalc).
const realAmountOf = sql`round(${t.realAmount} * coalesce(${t.realQty}, 1), 2)`;
const estAmountOf = sql`round(${t.estAmount} * coalesce(${t.estQty}, 1), 2)`;
// A line not received yet is expected at its real cost once typed, else its estimate, each in its own currency.
const expectedAmountOf = sql`CASE WHEN ${t.realAmount} IS NOT NULL THEN ${realAmountOf} ELSE ${estAmountOf} END`;
const expectedCurrencyOf = sql<string>`CASE WHEN ${t.realAmount} IS NOT NULL THEN ${t.realCurrency} ELSE ${t.estCurrency} END`;
const expectedOf = (companyId: string, supplierId: string) => and(openOf(companyId, supplierId), eq(t.received, false), sql`${expectedAmountOf} <> 0`, NOT_REPLACED);

// The supplier invoice a line is on, which tells its due day as Accounts Payable has it (lib/supplierInvoices dueDayOf):
// its own, else the day it was received (Prague) + the supplier's payment days; a credit note is never due.
const onInvoice = and(eq(si.id, t.supplierInvoiceId), eq(si.companyId, t.companyId), isNull(si.deletedAt));
const isCreditNote = sql`coalesce(${si.kind}, '') = 'credit_note'`;
const dueOnOf = (paymentDays: number | null) =>
  sql`CASE WHEN ${isCreditNote} THEN NULL ELSE coalesce(${si.dueDate}, ${paymentDays === null ? sql`NULL::date` : sql`(coalesce(${si.receivedAt}, ${t.receivedAt}) AT TIME ZONE ${BUSINESS_TZ})::date + ${paymentDays}::int`}) END`;

class InvoiceCostRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "invoice_cost");
  }

  /** A new line; `writer`: the transaction it is written in, for parts written all together or not at all. */
  async createForCompany(companyId: string, data: InsertForCompany<typeof t>, writer: Reader = db): Promise<InvoiceCostRecord> {
    const [row] = await writer
      .insert(t)
      .values({ ...data, companyId } as NewInvoiceCostRecord)
      .returning();
    return row!;
  }

  /**
   * A supplier's received open lines per currency, summed over all of them (What we owe's totals): owed - since
   * when is known - with its part due before `today` (dueOnOf), and those received before that day was kept (untracked, K2).
   */
  async openReceivedTotals(companyId: string, supplierId: string, paymentDays: number | null, today: string): Promise<ReceivedTotalsRow[]> {
    const tracked = isNotNull(t.receivedAt);
    const dueOn = dueOnOf(paymentDays);
    const overdue = sql`(${dueOn}) < ${today}::date`;
    return this.db
      .select({
        currency: t.realCurrency,
        owed: sql<string>`coalesce(sum(${realAmountOf}) FILTER (WHERE ${tracked}), 0)`,
        overdue: sql<string>`coalesce(sum(${realAmountOf}) FILTER (WHERE ${tracked} AND ${overdue}), 0)`,
        untracked: sql<string>`coalesce(sum(${realAmountOf}) FILTER (WHERE ${t.receivedAt} IS NULL), 0)`,
        owedLines: sql<number>`(count(*) FILTER (WHERE ${tracked}))::int`,
        dueUnknown: sql<number>`(count(*) FILTER (WHERE ${tracked} AND NOT (${isCreditNote}) AND (${dueOn}) IS NULL))::int`,
        creditLines: sql<number>`(count(*) FILTER (WHERE ${tracked} AND ${isCreditNote}))::int`,
        withoutAmount: sql<number>`(count(*) FILTER (WHERE ${tracked} AND ${t.realAmount} IS NULL))::int`,
        untrackedLines: sql<number>`(count(*) FILTER (WHERE ${t.receivedAt} IS NULL))::int`,
        withAmount: sql<number>`count(${t.realAmount})::int`,
      })
      .from(t)
      .leftJoin(si, onInvoice)
      .where(and(openOf(companyId, supplierId), eq(t.received, true)))
      .groupBy(t.realCurrency);
  }

  /** A supplier's open lines not received yet with an amount, summed per job and currency (a cancelled job's are left out by the caller). */
  async openExpectedByShipment(companyId: string, supplierId: string): Promise<ExpectedGroupRow[]> {
    return this.db
      .select({ shipmentId: t.shipmentId, currency: expectedCurrencyOf, amount: sql<string>`sum(${expectedAmountOf})`, lines: sql<number>`count(*)::int` })
      .from(t)
      .where(expectedOf(companyId, supplierId))
      .groupBy(t.shipmentId, expectedCurrencyOf);
  }

  /**
   * A supplier's owed open lines (received, since when is known) with the invoice each is on, the first due first
   * (at most `limit`), those with no due day last.
   */
  async openOwed(companyId: string, supplierId: string, paymentDays: number | null, limit: number): Promise<SupplierCostRow[]> {
    const rows = await this.db
      .select({ line: t, kind: si.kind, dueDate: si.dueDate, bookedAt: si.receivedAt })
      .from(t)
      .leftJoin(si, onInvoice)
      .where(and(openOf(companyId, supplierId), eq(t.received, true), isNotNull(t.receivedAt)))
      .orderBy(sql`${dueOnOf(paymentDays)} ASC NULLS LAST`, asc(t.receivedAt), asc(t.id))
      .limit(limit);
    return rows.map((r) => ({ ...r.line, invoice: r.kind === null ? null : { kind: r.kind, dueDate: r.dueDate, receivedAt: r.bookedAt } }));
  }

  /** A supplier's open lines ticked Received before that day was kept (K2), the newest entered first (at most `limit`). */
  async openUntracked(companyId: string, supplierId: string, limit: number): Promise<InvoiceCostRecord[]> {
    return this.db
      .select()
      .from(t)
      .where(and(openOf(companyId, supplierId), eq(t.received, true), isNull(t.receivedAt)))
      .orderBy(desc(t.createdAt), asc(t.id))
      .limit(limit);
  }

  /** A supplier's open lines not received yet with an amount, but none on `exceptShipmentIds`, the newest entered first (at most `limit`). */
  async openExpected(companyId: string, supplierId: string, exceptShipmentIds: string[], limit: number): Promise<InvoiceCostRecord[]> {
    return this.db
      .select()
      .from(t)
      .where(and(expectedOf(companyId, supplierId), exceptShipmentIds.length ? notInArray(t.shipmentId, exceptShipmentIds) : undefined))
      .orderBy(desc(t.createdAt), asc(t.id))
      .limit(limit);
  }

  /**
   * The jobs a supplier is on: each shipment with a live buying row linked to it (picked, its haulier id,
   * any source - Trucking's rows too) and when the newest of them was entered, newest first (at most `limit`).
   * Read through the two used-line indexes (invoicing migration 0022).
   */
  async linkedShipments(companyId: string, supplierId: string, limit: number): Promise<{ shipmentId: string; lastAt: Date }[]> {
    const lastAt = sql<Date>`max(${t.createdAt})`;
    const rows = await this.db
      .select({ shipmentId: t.shipmentId, lastAt })
      .from(t)
      .where(and(eq(t.companyId, companyId), isNull(t.deletedAt), or(eq(t.supplierCustomerId, supplierId), eq(t.haulierId, supplierId))))
      .groupBy(t.shipmentId)
      .orderBy(desc(lastAt))
      .limit(limit);
    return rows.map((r) => ({ shipmentId: r.shipmentId, lastAt: new Date(r.lastAt) }));
  }

  /**
   * The vendor texts of live rows not yet paid and linked to no company, each with its row count: only rows
   * that would be counted once linked (not received yet, or received since that day is kept, K2).
   */
  async openTypedVendors(companyId: string): Promise<{ vendor: string; lines: number }[]> {
    return this.db
      .select({ vendor: t.vendor, lines: count() })
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          isNull(t.deletedAt),
          ...ENTERED_HERE,
          isNull(t.paidOn),
          isNull(t.supplierCustomerId),
          isNull(t.haulierId),
          sql`btrim(${t.vendor}) <> ''`,
          or(eq(t.received, false), isNotNull(t.receivedAt)),
        ),
      )
      .groupBy(t.vendor);
  }

  /** Live rows of these shipments (the job-profit report reads many jobs at once). */
  async listByShipmentIds(companyId: string, shipmentIds: string[]): Promise<InvoiceCostRecord[]> {
    if (!shipmentIds.length) return [];
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), isNull(t.deletedAt)));
  }

  async listByShipmentId(shipmentId: string, companyId: string, reader: Reader = db): Promise<InvoiceCostRecord[]> {
    return reader
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
  }

  /** Whether the shipment has a live buying line copied from a quote: its estimate is then the quote's alone. */
  async hasQuoteRows(companyId: string, shipmentId: string, reader: Reader = db): Promise<boolean> {
    const [row] = await reader
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt), ne(t.sourceQuoteNumber, "")))
      .limit(1);
    return !!row;
  }

  /** What these shipments have from their quotes, beside the charges a master job's shares have brought (lib/quoteStanding). */
  async quoteStandingOf(companyId: string, shipmentIds: string[], reader: Reader = db): Promise<QuoteStanding> {
    if (!shipmentIds.length) return quoteStandingOf([]);
    const rows = await reader
      .select({
        shipmentId: t.shipmentId, category: t.category, description: t.description, sourceQuoteNumber: t.sourceQuoteNumber, sourceMasterJobRef: t.sourceMasterJobRef,
        estQty: t.estQty, estAmount: t.estAmount, estCurrency: t.estCurrency, realQty: t.realQty, realAmount: t.realAmount, realCurrency: t.realCurrency,
      })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), isNull(t.deletedAt), or(ne(t.sourceQuoteNumber, ""), and(isNotNull(t.sourceMasterJobRef), isNotNull(t.realAmount)))));
    return quoteStandingOf(rows);
  }

  /**
   * A line added by hand, under the shipment's billing-currency lock (shared): a currency following a new customer
   * waits for it. `values.id`, the page's own key of a line it adds, answers the line added the first time when sent
   * again after a lost answer (fault 293); null when the shipment has no live line of that id - rolled back then, with
   * what `before` did (it runs after the lock, before the first row: the one lock order, billingCurrencyLock.repository).
   */
  async addLine(companyId: string, values: InsertForCompany<typeof t>, before?: BeforeLineWrite): Promise<InvoiceCostRecord | null> {
    return writtenOrRolledBack(async (tx) => {
      await billingCurrencyLock(tx, companyId, values.shipmentId, "shared");
      await before?.(tx);
      const insert = tx.insert(t).values({ ...values, companyId });
      if (!values.id) return (await insert.returning())[0]!;
      const [row] = await insert.onConflictDoNothing({ target: t.id }).returning();
      if (row) return row;
      const [added] = await tx.select().from(t).where(lineOf(values.id, companyId, values.shipmentId)).limit(1);
      return added ?? null;
    }, (row) => !!row);
  }

  /** A live line of the shipment that may be written here (not one of Trucking's), or null. */
  async findLine(id: string, companyId: string, shipmentId: string, reader: Reader = db): Promise<InvoiceCostRecord | null> {
    const [row] = await reader.select().from(t).where(lineOf(id, companyId, shipmentId)).limit(1);
    return row ?? null;
  }

  /**
   * `receivedStamp`: Received is ticked. The moment is stamped from the row as it is when written, so a line
   * still received keeps its stamp and one unticked meanwhile gets this one (two saves at once never leave a
   * received line without it, C-5).
   */
  async updateLine(
    id: string,
    companyId: string,
    shipmentId: string,
    data: Partial<NewInvoiceCostRecord>,
    receivedStamp?: Date,
    realCostAsRead?: RealCostAsRead,
    writer: Reader = db,
  ): Promise<InvoiceCostRecord | null> {
    const stamp = receivedStamp ? { receivedAt: sql`CASE WHEN ${t.received} THEN ${t.receivedAt} ELSE ${receivedStamp.toISOString()}::timestamptz END` } : {};
    const [row] = await writer
      .update(t)
      .set({ ...data, ...stamp, updatedAt: new Date() })
      .where(and(lineOf(id, companyId, shipmentId), ...asReadOf(realCostAsRead)))
      .returning();
    return row ?? null;
  }

  /**
   * updateLine in a transaction of its own that runs `before` first: the approval the line's supplier invoice loses by
   * the change (services/supplierInvoice beforeLineChange). A line not written - changed meanwhile, or gone - rolls that
   * back too and answers null; one written commits both.
   */
  async updateLineAfter(
    id: string,
    companyId: string,
    shipmentId: string,
    data: Partial<NewInvoiceCostRecord>,
    receivedStamp: Date | undefined,
    realCostAsRead: RealCostAsRead | undefined,
    before: BeforeLineWrite,
  ): Promise<InvoiceCostRecord | null> {
    return writtenOrRolledBack(async (tx) => {
      await before(tx);
      return this.updateLine(id, companyId, shipmentId, data, receivedStamp, realCostAsRead, tx);
    }, (row) => !!row);
  }

  /** A line of the shipment deleted here (not one of Trucking's or a master job's), or null. */
  async findDeletedLine(id: string, companyId: string, shipmentId: string): Promise<InvoiceCostRecord | null> {
    const [row] = await this.db.select().from(t).where(deletedLineOf(id, companyId, shipmentId)).limit(1);
    return row ?? null;
  }

  /**
   * Brings a deleted line back as it was, at `sortOrder` when given - under the shipment's billing-currency lock
   * (shared), as a line added. "replaced": a quote was copied since the line's own copy, and its lines took its place.
   * `before` runs after the locks, before the first row; "replaced", or no deleted line to bring back (null), rolls back
   * what it did.
   */
  async restoreLine(id: string, companyId: string, shipmentId: string, sortOrder?: number, before?: BeforeLineWrite): Promise<InvoiceCostRecord | "replaced" | null> {
    return writtenOrRolledBack(async (tx): Promise<InvoiceCostRecord | "replaced" | null> => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await importQuoteLock(tx, shipmentId);
      await before?.(tx);
      if (await replacedByLaterCopy(tx, t, id, companyId, shipmentId)) return "replaced";
      const [row] = await tx
        .update(t)
        .set({ deletedAt: null, updatedAt: new Date(), ...(sortOrder === undefined ? {} : { sortOrder }) })
        .where(deletedLineOf(id, companyId, shipmentId))
        .returning();
      return row ?? null;
    }, (row) => !!row && row !== "replaced");
  }

  /**
   * Deletes a line still as it was read, `before` first in its transaction, as updateLineAfter: false, with what `before`
   * did rolled back, when it was changed meanwhile or is gone.
   */
  async softDeleteLineAfter(id: string, companyId: string, shipmentId: string, asRead: RealCostAsRead, before: BeforeLineWrite): Promise<boolean> {
    return (await this.updateLineAfter(id, companyId, shipmentId, { deletedAt: new Date() }, undefined, asRead, before)) !== null;
  }

  /**
   * Another shipment's estimates added to a shipment with no live buying row yet, all of them or none, under
   * the shipment's lock: a second copy at the same moment (or a Trucking push) finds the rows written first,
   * and nothing is added. Answers whether they were added. Its billing-currency lock (shared) comes first.
   */
  async addCopiedEstimates(companyId: string, shipmentId: string, rows: EstimateCopyRow[]): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      await truckingLinesLock(tx, shipmentId);
      const [existing] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
        .limit(1);
      if (existing) return false;
      if (rows.length) await tx.insert(t).values(rows.map((row) => ({ ...row, companyId, shipmentId })));
      return true;
    });
  }

  /**
   * The live rows of an invoice number on these shipments, the number compared without spaces or case
   * (lib/invoiceLines invoiceNumberKey), so "AS 260707595" is the same invoice as "as260707595".
   */
  async ofInvoiceNumber(companyId: string, shipmentIds: string[], invoiceNumber: string, reader: Reader = db): Promise<Pick<InvoiceCostRecord, "shipmentId" | "category" | "realAmount" | "description" | "postedFromLines">[]> {
    if (!shipmentIds.length) return [];
    return reader
      .select({ shipmentId: t.shipmentId, category: t.category, realAmount: t.realAmount, description: t.description, postedFromLines: t.postedFromLines })
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          inArray(t.shipmentId, shipmentIds),
          sql`upper(regexp_replace(${t.invoiceNumber}, '[[:space:]]+', '', 'g')) = ${invoiceNumberKey(invoiceNumber)}`,
          isNull(t.deletedAt),
        ),
      );
  }

  /**
   * The rows of these charges on these shipments that an invoice's real cost can go onto, in the order
   * Costs Breakdown lists them: live, entered here, with an estimate and no real cost or invoice number yet.
   */
  async openEstimateRows(companyId: string, shipmentIds: string[], categories: string[], reader: Reader = db): Promise<OpenEstimateRow[]> {
    if (!shipmentIds.length || !categories.length) return [];
    return reader
      .select({ id: t.id, shipmentId: t.shipmentId, category: t.category })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), inArray(t.category, categories), OPEN_ESTIMATE))
      .orderBy(asc(t.sortOrder), asc(t.createdAt), asc(t.id));
  }

  /**
   * One invoice's buying rows, all or none, written under the shipments' trucking-lines locks taken in
   * one order (so two writers can't wait on each other). Once they are held `check` runs in their transaction, and then a
   * row of this invoice number under the same charge, unless `allowRepeat`: a second post of the same
   * invoice waits for the first and sees its rows, so it is refused ("repeated") instead of counted
   * twice. With `fillEstimates` a row's real cost goes onto the open estimate row of its shipment and
   * charge (openEstimateRows); any other is a new row after the shipment's own lines. Every row written
   * is marked postedFromLines. Answers, per row, whether it went onto an estimate. The shipments'
   * billing-currency locks (shared) come before those, and the invoice number's own lock first of all. `before` runs
   * once they are held, before `check` and the first row; a repeat rolls back what it did.
   */
  async addInvoiceRows(
    companyId: string,
    invoiceNumber: string,
    rows: InvoiceRowWrite[],
    opts: {
      vendor: string;
      fillEstimates: boolean;
      allowRepeat: boolean;
      check: (tx: Tx) => Promise<void>;
      /** The supplier picked for the invoice (Accounts Payable D13): every row written links it */
      supplierCustomerId?: string | null;
      /** The invoice came (D6): every row written is ticked Received, stamped now unless it was already */
      received?: boolean;
      /** It is a credit note: only another credit of the number repeats it (lib/invoiceLines isSameDocument) */
      creditNote?: boolean;
      /** The approval of the invoice the rows come to, taken back in their transaction (BeforeLineWrite) */
      before?: BeforeLineWrite;
    },
  ): Promise<"repeated" | { ontoEstimate: boolean[] }> {
    return writtenOrRolledBack(async (tx): Promise<"repeated" | { ontoEstimate: boolean[] }> => {
      const shipmentIds = [...new Set(rows.map((r) => r.shipmentId))].sort();
      await supplierInvoiceNumberLock(tx, companyId, invoiceNumber);
      for (const id of shipmentIds) await billingCurrencyLock(tx, companyId, id, "shared");
      for (const id of shipmentIds) await truckingLinesLock(tx, id);
      await opts.before?.(tx);
      await opts.check(tx);
      if (!opts.allowRepeat) {
        const earlier = new Set((await this.ofInvoiceNumber(companyId, shipmentIds, invoiceNumber, tx)).filter((r) => isSameDocument(r, opts.creditNote === true)).map((r) => `${r.shipmentId} ${r.category}`));
        if (rows.some((r) => earlier.has(`${r.shipmentId} ${r.category}`))) return "repeated";
      }
      const open = opts.fillEstimates ? await this.openEstimateRows(companyId, shipmentIds, [...new Set(rows.map((r) => r.category))], tx) : [];
      const targets = ontoEstimates(rows, open);
      const vendor = opts.vendor.trim();
      const ontoEstimate: boolean[] = [];
      const fresh: InvoiceRowWrite[] = [];
      for (const [i, row] of rows.entries()) {
        const estimateId = targets[i];
        // The estimate keeps its charge and words (a quote's stay the quote's); a vendor named here
        // replaces the one it was estimated with, and a supplier picked for another name goes with it.
        const filled = estimateId
          ? await tx
              .update(t)
              .set({
                realAmount: row.realAmount,
                // The amount posted is the whole amount: never times the quantity the estimate was priced by.
                realQty: null,
                realCurrency: row.realCurrency,
                invoiceNumber,
                postedFromLines: true,
                updatedAt: new Date(),
                ...(vendor ? { vendor, supplierCustomerId: sql`CASE WHEN ${t.vendor} = ${vendor} THEN ${t.supplierCustomerId} ELSE NULL END` } : {}),
                ...(opts.supplierCustomerId ? { supplierCustomerId: opts.supplierCustomerId } : {}),
                ...(opts.received ? { received: true, receivedAt: sql`coalesce(${t.receivedAt}, now())` } : {}),
              })
              // Open still: someone may have typed a real cost on it since it was read.
              .where(and(eq(t.id, estimateId), eq(t.companyId, companyId), eq(t.shipmentId, row.shipmentId), OPEN_ESTIMATE))
              .returning({ id: t.id })
          : [];
        ontoEstimate.push(filled.length > 0);
        if (!filled.length) fresh.push(row);
      }
      if (fresh.length) {
        const lasts = await tx
          .select({ shipmentId: t.shipmentId, last: max(t.sortOrder) })
          .from(t)
          .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), isNull(t.deletedAt)))
          .groupBy(t.shipmentId);
        const next = new Map(lasts.map((l) => [l.shipmentId, (l.last ?? -1) + 1]));
        const values = fresh.map((row) => {
          const sortOrder = next.get(row.shipmentId) ?? 0;
          next.set(row.shipmentId, sortOrder + 1);
          return {
            ...row,
            companyId,
            vendor,
            invoiceNumber,
            postedFromLines: true,
            sortOrder,
            ...(opts.supplierCustomerId ? { supplierCustomerId: opts.supplierCustomerId } : {}),
            ...(opts.received ? { received: true, receivedAt: new Date() } : {}),
          };
        });
        await tx.insert(t).values(values);
      }
      return { ontoEstimate };
    }, (answer) => answer !== "repeated");
  }

  /**
   * The first live line of a charge code of a shipment, in the order Costs Breakdown lists them: the one
   * a cost posted by charge code goes onto. Trucking's and master jobs' rows are left out, and so are the
   * rows of an invoice or credit note read line by line (postedFromLines): a later invoice never
   * overwrites them, and a credit is never taken for the real cost a shipment already has. Nor is what only owes a
   * collectable on to its agent (collectedSellingId): a cost of ours on it would be left out of the job's profit.
   */
  async findByCategory(shipmentId: string, companyId: string, category: string, invoice?: { number: string; supplierCustomerId?: string | null }, reader: Reader = db): Promise<InvoiceCostRecord | null> {
    const [row] = await reader
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          eq(t.shipmentId, shipmentId),
          eq(t.category, category),
          isNull(t.deletedAt),
          isNull(t.sourceTruckingRef),
          isNull(t.sourceMasterJobRef),
          isNull(t.collectedSellingId),
          eq(t.postedFromLines, false),
          // The line that invoice is on already (Accounts Payable D19: posted again, it goes onto its own line);
          // another supplier's invoice of the same number is not it (lib/supplierInvoices onOtherInvoice).
          invoice && sql`upper(regexp_replace(${t.invoiceNumber}, '[[:space:]]+', '', 'g')) = ${invoiceNumberKey(invoice.number)}`,
          invoice?.supplierCustomerId ? or(isNull(t.supplierCustomerId), eq(t.supplierCustomerId, invoice.supplierCustomerId)) : undefined,
        ),
      )
      .orderBy(asc(t.sortOrder), asc(t.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * These shipments' own live lines of any of these charge codes that have a real cost, in Costs Breakdown's order: a
   * master job's share is no cost of theirs.
   */
  async ownRealCostsOf(companyId: string, shipmentIds: string[], categories: string[]): Promise<InvoiceCostRecord[]> {
    if (!shipmentIds.length || !categories.length) return [];
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, shipmentIds), inArray(t.category, categories), isNull(t.deletedAt), isNotNull(t.realAmount), isNull(t.sourceMasterJobRef)))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
  }

  /**
   * A deleted shipment's cost lines go with it - but not those of a supplier invoice marked paid, whose lines stay
   * as paid (Finance → Accounts Payable, D11): checked in this statement, so a payment noted a moment before is seen.
   * Answers how many lines were kept that way.
   */
  async softDeleteForShipment(shipmentId: string, companyId: string): Promise<number> {
    const onPaidInvoice = sql`EXISTS (SELECT 1 FROM supplier_invoice h WHERE h.id = ${t.supplierInvoiceId} AND h.company_id = ${companyId}::uuid AND h.deleted_at IS NULL AND h.paid_on IS NOT NULL)`;
    const live = and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt));
    await this.db
      .update(t)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(live, sql`NOT ${onPaidInvoice}`));
    const [kept] = await this.db.select({ n: count() }).from(t).where(and(live, onPaidInvoice));
    return kept?.n ?? 0;
  }
}

export const invoiceCostRepository = new InvoiceCostRepository();
