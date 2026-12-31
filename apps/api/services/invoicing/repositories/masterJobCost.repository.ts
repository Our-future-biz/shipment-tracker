import { and, asc, count, eq, inArray, isNotNull, isNull, like, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { CHARGE_CODES } from "../../../lib/chargeCodes";
import { db } from "../db/db";
import { invoiceCostTable, type InvoiceCostRecord, type NewInvoiceCostRecord } from "../schemas/invoiceCost.schema";
import { invoiceSellingCostTable } from "../schemas/invoiceSellingCost.schema";
import { masterJobCostTable as t, type MasterJobCostRecord, type NewMasterJobCostRecord } from "../schemas/masterJobCost.schema";
import { masterJobContainerRenameTable } from "../schemas/masterJobContainerRename.schema";
import { supplierInvoiceTable as si } from "../schemas/supplierInvoice.schema";
import type { MasterJobOwedRow } from "../lib/supplierCosts";
import {
  masterJobIdOfRef,
  masterJobRefPrefix,
  notBilled,
  planSoldAtCost,
  soldAtCostInSync,
  soldAtCostRows,
  splitRowColumns,
  splitRowUnchanged,
  splitStateOf,
  SPLIT_SORT_BASE,
  waivedShares,
  type CarriedShare,
  type CurrentSoldAtCostRow,
  type SoldAtCostPlan,
  type SoldAtCostRow,
  type SplitFacts,
  type SplitRowValues,
} from "../lib/masterJobSplit";
import { billingCurrencyLock, supplierInvoiceNumberLock, supplierInvoicesLock } from "./billingCurrencyLock.repository";
import { invoiceRepository } from "./invoice.repository";
import { sellingAmountRequestRepository } from "./sellingAmountRequest.repository";
import { truckingLinesLock } from "./truckingLines.repository";
import type { AfterSellingSetWrite } from "./sellingCost.repository";

export type { SplitRowValues };

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Reader = typeof db | Tx;

const CODES = CHARGE_CODES.map((c) => c.code);

const lineOf = (id: string, companyId: string, masterJobId: string) =>
  and(eq(t.id, id), eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt));

/** Master job lines on a live supplier invoice still open, as Accounts Payable has it: neither refused nor paid. */
const onOpenInvoice = (companyId: string) =>
  and(eq(t.companyId, companyId), isNull(t.deletedAt), eq(si.companyId, companyId), isNull(si.deletedAt), ne(si.status, "refused"), isNull(si.paidOn));

/** The live rows of a master job's shares in its shipments' Costs Breakdowns. */
const liveSplitRows = (companyId: string, masterJobId: string) =>
  and(
    eq(invoiceCostTable.companyId, companyId),
    like(invoiceCostTable.sourceMasterJobRef, `${masterJobRefPrefix(masterJobId)}%`),
    isNull(invoiceCostTable.deletedAt),
  );

/**
 * The locks of the shipments a master job's costs are written on, all taken before the first row is (the one lock
 * order: repositories/billingCurrencyLock): an invoice issued, a quote copied, a Trucking push or an approval of one
 * of them waits for the write, or the write for it, and neither waits for the other halfway.
 */
async function lockShipments(tx: Tx, companyId: string, shipmentIds: Iterable<string>): Promise<void> {
  const ids = [...new Set(shipmentIds)].sort();
  for (const id of ids) await billingCurrencyLock(tx, companyId, id, "shared");
  for (const id of ids) await truckingLinesLock(tx, id);
  await supplierInvoicesLock(tx, companyId);
}

const lockMasterJobCosts = (masterJobId: string) => sql`select pg_advisory_xact_lock(hashtext(${`master-job-costs:${masterJobId}`}))`;

/** What runs first in a line's write, in its transaction: the approval its supplier invoice loses by it (services/supplierInvoice beforeLineChange). */
export type BeforeLineWrite = (tx: Tx) => Promise<void>;

/** A line write that wrote no line: its transaction is rolled back (lineWrite). */
class NoLineWritten extends Error {}

/**
 * `work` in a transaction of its own. One that writes no line (null) is rolled back - an approval taken back in it
 * first too - and answers null; one that does commits it all.
 */
async function lineWrite(work: (tx: Tx) => Promise<MasterJobCostRecord | null | undefined>): Promise<MasterJobCostRecord | null> {
  try {
    return await db.transaction(async (tx) => {
      const row = await work(tx);
      if (!row) throw new NoLineWritten();
      return row;
    });
  } catch (err) {
    if (err instanceof NoLineWritten) return null;
    throw err;
  }
}

/** The line's columns still as they were read. */
const stillAs = (asRead: Partial<MasterJobCostRecord>) =>
  (Object.keys(asRead) as (keyof MasterJobCostRecord)[]).map((k) => {
    const value = asRead[k];
    return value == null ? isNull(t[k]) : eq(t[k], value);
  });

/** The master job a share's ref names ("master:<id>:<line>"). */
const masterJobOfRef = (ref: typeof invoiceCostTable.sourceMasterJobRef | typeof invoiceSellingCostTable.sourceMasterJobRef) => sql<string>`split_part(${ref}, ':', 2)`;

/** The rows of each master job, in their order. */
function byMasterJob<T>(rows: readonly T[], idOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const list = out.get(idOf(row));
    if (list) list.push(row);
    else out.set(idOf(row), [row]);
  }
  return out;
}

/** The live selling rows a master job's split keeps. */
const liveSoldAtCostRows = (companyId: string, masterJobId: string) =>
  and(
    eq(invoiceSellingCostTable.companyId, companyId),
    like(invoiceSellingCostTable.sourceMasterJobRef, `${masterJobRefPrefix(masterJobId)}%`),
    isNull(invoiceSellingCostTable.deletedAt),
  );

/** The selling rows the master job's split keeps now. */
const currentSoldAtCost = (reader: Reader, companyId: string, masterJobId: string) => {
  const s = invoiceSellingCostTable;
  return reader
    .select({ id: s.id, shipmentId: s.shipmentId, category: s.category, description: s.description, amount: s.amount, currency: s.currency, sourceMasterJobRef: s.sourceMasterJobRef, amountOverrideCost: s.amountOverrideCost })
    .from(s)
    .where(liveSoldAtCostRows(companyId, masterJobId));
};

/** Of these shipments' selling rows, those on an issued invoice. */
async function invoicedAmong(reader: Reader, companyId: string, shipmentIds: Iterable<string>): Promise<Set<string>> {
  const invoiced = new Set<string>();
  for (const shipmentId of shipmentIds) {
    for (const id of await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId, reader)) invoiced.add(id);
  }
  return invoiced;
}

/** The buying share rows of a master job by shipment and ref, and those someone copied with Copy from buying. */
async function buyingSharesOf(reader: Reader, companyId: string, masterJobId: string) {
  const c = invoiceCostTable;
  const s = invoiceSellingCostTable;
  const buying = await reader.select({ id: c.id, shipmentId: c.shipmentId, ref: c.sourceMasterJobRef }).from(c).where(liveSplitRows(companyId, masterJobId));
  const idOf = new Map(buying.map((b) => [`${b.shipmentId} ${b.ref}`, b.id]));
  if (buying.length === 0) return { idOf, copied: new Set<string>() };
  const handCopies = await reader
    .select({ buyId: s.sourceBuyId })
    .from(s)
    .where(and(eq(s.companyId, companyId), isNull(s.deletedAt), isNull(s.sourceMasterJobRef), inArray(s.sourceBuyId, buying.map((b) => b.id))));
  const copiedIds = new Set(handCopies.map((r) => r.buyId));
  return { idOf, copied: new Set(buying.filter((b) => copiedIds.has(b.id)).map((b) => `${b.shipmentId} ${b.ref}`)) };
}

/** The shares a manager approved taking off the selling, each at its cost then. */
async function waivedOf(reader: Reader, companyId: string, masterJobId: string) {
  const s = invoiceSellingCostTable;
  return reader
    .select({ shipmentId: s.shipmentId, sourceMasterJobRef: s.sourceMasterJobRef, currency: s.currency, amountOverrideCost: s.amountOverrideCost })
    .from(s)
    .where(and(eq(s.companyId, companyId), like(s.sourceMasterJobRef, `${masterJobRefPrefix(masterJobId)}%`), isNotNull(s.waivedAt)));
}

class MasterJobCostRepository {
  async list(companyId: string, masterJobId: string, reader: Reader = db): Promise<MasterJobCostRecord[]> {
    return reader
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
  }

  /** What we owe a supplier on master jobs: their lines on its open invoices (picked, or its haulier id). */
  async openOfSupplier(companyId: string, supplierId: string): Promise<MasterJobOwedRow[]> {
    return db
      .select({
        id: t.id,
        masterJobId: t.masterJobId,
        category: t.category,
        description: t.description,
        invoiceNumber: t.invoiceNumber,
        realQty: t.realQty,
        realAmount: t.realAmount,
        realCurrency: t.realCurrency,
        kind: si.kind,
        dueDate: si.dueDate,
        bookedAt: sql<Date>`coalesce(${si.receivedAt}, ${si.createdAt})`.mapWith(si.createdAt),
      })
      .from(t)
      .innerJoin(si, eq(si.id, t.supplierInvoiceId))
      .where(and(onOpenInvoice(companyId), or(eq(si.supplierCustomerId, supplierId), eq(si.haulierId, supplierId))));
  }

  /** The vendor texts of master job lines on an open invoice linked to no company, each with its line count. */
  async openTypedVendors(companyId: string): Promise<{ vendor: string; lines: number }[]> {
    return db
      .select({ vendor: t.vendor, lines: count() })
      .from(t)
      .innerJoin(si, eq(si.id, t.supplierInvoiceId))
      .where(and(onOpenInvoice(companyId), isNull(si.supplierCustomerId), isNull(si.haulierId), sql`btrim(${t.vendor}) <> ''`))
      .groupBy(t.vendor);
  }

  /**
   * Adds a line below `afterId`, the lines under it moving down one - all or nothing, so a copy never lands without
   * them (fault 121). Null, with nothing written, when that line was deleted meanwhile, or `values.id` is taken. `values`
   * as a function: worked out from that line as it is stored now (a copy). `before` runs once the line is
   * found, after the master job's lock and before the first row (the one lock order: billingCurrencyLock.repository).
   */
  async createAfter(
    companyId: string,
    masterJobId: string,
    values: Partial<NewMasterJobCostRecord> | ((line: MasterJobCostRecord) => Partial<NewMasterJobCostRecord>),
    afterId: string,
    before?: BeforeLineWrite,
  ): Promise<MasterJobCostRecord | null> {
    return lineWrite(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      const lines = await tx
        .select({ id: t.id, sortOrder: t.sortOrder })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)))
        .orderBy(asc(t.sortOrder), asc(t.createdAt));
      const found = lines.findIndex((l) => l.id === afterId);
      if (found < 0) return null;
      let written = values;
      if (typeof written === "function") {
        const [line] = await tx.select().from(t).where(lineOf(afterId, companyId, masterJobId)).limit(1);
        if (!line) return null;
        written = written(line);
      }
      await before?.(tx);
      const place = found + 1;
      for (const [i, l] of lines.entries()) {
        const sortOrder = i < place ? i : i + 1;
        if (l.sortOrder !== sortOrder) await tx.update(t).set({ sortOrder }).where(lineOf(l.id, companyId, masterJobId));
      }
      const [row] = await tx.insert(t).values({ ...written, sortOrder: place, companyId, masterJobId }).onConflictDoNothing({ target: t.id }).returning();
      return row;
    });
  }

  /** A new line at the end; `before` runs first in its transaction. Null, with nothing written, when `values.id` is taken. */
  async create(companyId: string, masterJobId: string, values: Partial<NewMasterJobCostRecord>, before?: BeforeLineWrite): Promise<MasterJobCostRecord | null> {
    return lineWrite(async (tx) => {
      await before?.(tx);
      const [{ next }] = await tx
        .select({ next: sql<number>`coalesce(max(${t.sortOrder}), -1)::int + 1` })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)));
      const [made] = await tx
        .insert(t)
        .values({ sortOrder: next ?? 0, ...values, companyId, masterJobId })
        .onConflictDoNothing({ target: t.id })
        .returning();
      return made;
    });
  }

  /** Lines of a master job that has none, in this order; null, with nothing written, when it has one. */
  async createFirst(companyId: string, masterJobId: string, lines: readonly Partial<NewMasterJobCostRecord>[]): Promise<MasterJobCostRecord[] | null> {
    return db.transaction(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      const [had] = await tx.select({ id: t.id }).from(t).where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt))).limit(1);
      if (had) return null;
      if (lines.length === 0) return [];
      return tx.insert(t).values(lines.map((line, sortOrder) => ({ ...line, sortOrder, companyId, masterJobId }))).returning();
    });
  }

  /** Lines below those the master job has, in this order, all of them; null, with nothing written, when one's id is there already. */
  async createMany(companyId: string, masterJobId: string, lines: readonly Partial<NewMasterJobCostRecord>[]): Promise<MasterJobCostRecord[] | null> {
    return db
      .transaction(async (tx) => {
        await tx.execute(lockMasterJobCosts(masterJobId));
        const [{ next }] = await tx
          .select({ next: sql<number>`coalesce(max(${t.sortOrder}), -1)::int + 1` })
          .from(t)
          .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)));
        const made = await tx
          .insert(t)
          .values(lines.map((line, i) => ({ ...line, sortOrder: (next ?? 0) + i, companyId, masterJobId })))
          .onConflictDoNothing({ target: t.id })
          .returning();
        if (made.length !== lines.length) throw new NoLineWritten();
        return made.sort((a, b) => a.sortOrder - b.sortOrder);
      })
      .catch((err: unknown) => {
        if (err instanceof NoLineWritten) return null;
        throw err;
      });
  }

  /** The master job's line with the id a page gave it when it added it (add), one deleted since too. */
  async addedLine(id: string, companyId: string, masterJobId: string): Promise<MasterJobCostRecord | null> {
    const [row] = await db.select().from(t).where(and(eq(t.id, id), eq(t.companyId, companyId), eq(t.masterJobId, masterJobId))).limit(1);
    return row ?? null;
  }

  async get(id: string, companyId: string, masterJobId: string): Promise<MasterJobCostRecord | null> {
    const [row] = await db.select().from(t).where(lineOf(id, companyId, masterJobId)).limit(1);
    return row ?? null;
  }

  /** The line as it is now, held until its write ends (after the write's other locks: billingCurrencyLock.repository). */
  async getHeld(tx: Tx, id: string, companyId: string, masterJobId: string): Promise<MasterJobCostRecord | null> {
    const [row] = await tx.select().from(t).where(lineOf(id, companyId, masterJobId)).limit(1).for("update");
    return row ?? null;
  }

  /**
   * `asRead`: the columns the write was judged on - a line whose one of them changed since is not written (null).
   * `before` runs first in the write's transaction: rolled back with a line not written, committed with one written.
   */
  async update(
    id: string,
    companyId: string,
    masterJobId: string,
    values: Partial<NewMasterJobCostRecord>,
    asRead: Partial<MasterJobCostRecord> = {},
    before?: BeforeLineWrite,
  ): Promise<MasterJobCostRecord | null> {
    return lineWrite(async (tx) => {
      // Waits for an invoice posting onto this line, or it for this: a change let through beside it was lost.
      await tx.execute(lockMasterJobCosts(masterJobId));
      await before?.(tx);
      const { containerNumber } = values;
      const containerSetAt = containerNumber === undefined ? {} : { containerSetAt: sql`case when ${t.containerNumber} is distinct from ${containerNumber} then clock_timestamp() else ${t.containerSetAt} end` };
      const [row] = await tx.update(t).set({ ...values, ...containerSetAt, updatedAt: new Date() }).where(and(lineOf(id, companyId, masterJobId), ...stillAs(asRead))).returning();
      return row;
    });
  }

  /**
   * A supplier invoice's real cost, onto one of the master job's lines or as a new one at the end. `plan` says which from
   * the live lines as they are under the master job's lock and the invoice number's: two posts of one invoice wait for each
   * other, so the second sees the first. Its `before` runs next, before the first row. Null, with nothing written, when the
   * line was changed by hand since it was read here.
   */
  async postInvoice(
    companyId: string,
    masterJobId: string,
    invoiceNumber: string,
    plan: (lines: MasterJobCostRecord[], tx: Tx) => Promise<{ line: MasterJobCostRecord | null; values: Partial<NewMasterJobCostRecord>; before: BeforeLineWrite }>,
  ): Promise<MasterJobCostRecord | null> {
    return lineWrite(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      await supplierInvoiceNumberLock(tx, companyId, invoiceNumber);
      const lines = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), isNull(t.deletedAt)))
        .orderBy(asc(t.sortOrder), asc(t.createdAt));
      const { line, values, before } = await plan(lines, tx);
      await before(tx);
      if (line) {
        // How it is split too: `plan` judged by it who may be left out.
        const { category, realAmount, realQty, realCurrency, invoiceNumber: number, supplierInvoiceId, inSplit, splitMethod, containerNumber } = line;
        const asRead = { category, realAmount, realQty, realCurrency, invoiceNumber: number, supplierInvoiceId, inSplit, splitMethod, containerNumber };
        const [row] = await tx.update(t).set({ ...values, updatedAt: new Date() }).where(and(lineOf(line.id, companyId, masterJobId), ...stillAs(asRead))).returning();
        return row;
      }
      const sortOrder = lines.reduce((last, l) => Math.max(last, l.sortOrder), -1) + 1;
      const [row] = await tx.insert(t).values({ ...values, sortOrder, companyId, masterJobId }).returning();
      return row;
    });
  }

  /**
   * Corrects the container numbers the live lines name, all at once: each line goes by the number it had before any of
   * them. Written once for a `changeId`. A line that named its container after `correctedAt` stays: it is of the container
   * that has the number now. Answers the lines it changed, before and after.
   */
  async renameContainers(companyId: string, masterJobId: string, changeId: string, correctedAt: Date, newNumbers: ReadonlyMap<string, string>): Promise<{ before: MasterJobCostRecord; after: MasterJobCostRecord }[]> {
    return db.transaction(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      await supplierInvoicesLock(tx, companyId);
      const [first] = await tx.insert(masterJobContainerRenameTable).values({ companyId, changeId, masterJobId }).onConflictDoNothing().returning();
      if (!first || newNumbers.size === 0) return [];
      const lines = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.masterJobId, masterJobId), inArray(t.containerNumber, [...newNumbers.keys()]), lte(sql`coalesce(${t.containerSetAt}, ${t.createdAt})`, correctedAt.toISOString()), isNull(t.deletedAt)))
        .orderBy(asc(t.sortOrder), asc(t.createdAt))
        .for("update");
      const changed: { before: MasterJobCostRecord; after: MasterJobCostRecord }[] = [];
      for (const before of lines) {
        const [after] = await tx
          .update(t)
          .set({ containerNumber: newNumbers.get(before.containerNumber)!, updatedAt: new Date() })
          .where(lineOf(before.id, companyId, masterJobId))
          .returning();
        changed.push({ before, after: after! });
      }
      return changed;
    });
  }

  /** Deletes a line, judged on `asRead` and with `before` in its transaction as update does; false when nothing was deleted. */
  async softDelete(id: string, companyId: string, masterJobId: string, asRead: Partial<MasterJobCostRecord> = {}, before?: BeforeLineWrite): Promise<boolean> {
    return (await this.update(id, companyId, masterJobId, { deletedAt: new Date() }, asRead, before)) !== null;
  }

  /**
   * How the billed shipments stand in the master job's split: those of `houseIds` (its shipments) and of the shipments
   * that carry a share, and every share a billed one carries - one that left keeps what it carried
   * (dropSplitRowsOutside), one still on it keeps it too. Once its invoice is credited it is billed no more.
   */
  async billedStanding(companyId: string, masterJobId: string, houseIds: string[], reader: Reader = db): Promise<{ carried: CarriedShare[]; billed: Set<string> }> {
    const c = invoiceCostTable;
    const rows = await reader
      .select({ shipmentId: c.shipmentId, ref: c.sourceMasterJobRef, est: c.estAmount, estCurrency: c.estCurrency, real: c.realAmount, realCurrency: c.realCurrency })
      .from(c)
      .where(liveSplitRows(companyId, masterJobId))
      .orderBy(asc(c.shipmentId), asc(c.sortOrder));
    const billed = await invoiceRepository.billedShipmentIds([...houseIds, ...rows.map((r) => r.shipmentId)], companyId, reader);
    const prefix = masterJobRefPrefix(masterJobId);
    return { billed, carried: rows.filter((r) => billed.has(r.shipmentId)).map(({ ref, ...r }) => ({ ...r, lineId: ref!.slice(prefix.length) })) };
  }

  /**
   * How many share rows the shipments carry, and whether they, and the selling rows the shares call for,
   * are exactly these on every shipment the split writes to. A billed shipment is left as it is: those
   * that differ from the split are named instead (billedKept). `rows`: what the split writes, and for each billed
   * shipment what it would be given were it not billed. `carrying`: the shipments not billed that carry a share.
   */
  async splitState(
    companyId: string,
    masterJobId: string,
    rows: SplitRowValues[],
  ): Promise<{ written: number; inSync: boolean; sellingOnInvoices: number; billedKept: string[]; carrying: string[] }> {
    const written = await db.select().from(invoiceCostTable).where(liveSplitRows(companyId, masterJobId));
    const current = await currentSoldAtCost(db, companyId, masterJobId);
    const billed = await invoiceRepository.billedShipmentIds([...written, ...rows, ...current].map((r) => r.shipmentId), companyId);
    const invoiced = await invoicedAmong(db, companyId, new Set(current.map((r) => r.shipmentId)));
    const { copied } = await buyingSharesOf(db, companyId, masterJobId);
    return splitStateOf({ written, current, billed, invoiced, copied, waived: await waivedOf(db, companyId, masterJobId) }, rows);
  }

  /** Of these lines, those charged on to the customers. */
  async chargedOn(companyId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await db.select({ id: t.id }).from(t).where(and(eq(t.companyId, companyId), inArray(t.id, ids), eq(t.chargeOn, true), isNull(t.deletedAt)));
    return new Set(rows.map((r) => r.id));
  }

  /** The lines of many master jobs, by master job. */
  async listMany(companyId: string, masterJobIds: string[]): Promise<Map<string, MasterJobCostRecord[]>> {
    if (!masterJobIds.length) return new Map();
    const rows = await db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.masterJobId, masterJobIds), isNull(t.deletedAt)))
      .orderBy(asc(t.sortOrder), asc(t.createdAt));
    return byMasterJob(rows, (r) => r.masterJobId);
  }

  /** The company's master jobs with a cost of their own, or a share of one still on a shipment. */
  async masterJobsWithCosts(companyId: string): Promise<string[]> {
    const c = invoiceCostTable;
    const [lines, shares] = await Promise.all([
      db.selectDistinct({ id: t.masterJobId }).from(t).where(and(eq(t.companyId, companyId), isNull(t.deletedAt))),
      db.selectDistinct({ id: masterJobOfRef(c.sourceMasterJobRef) }).from(c).where(and(eq(c.companyId, companyId), isNotNull(c.sourceMasterJobRef), isNull(c.deletedAt))),
    ]);
    return [...new Set([...lines, ...shares].map((r) => r.id))];
  }

  /** What splitState reads, for many master jobs in a fixed number of queries. `shipmentIds`: their shipments, asked besides those that carry a share. */
  async splitFactsOf(companyId: string, masterJobIds: string[], shipmentIds: string[]): Promise<Map<string, SplitFacts>> {
    if (!masterJobIds.length) return new Map();
    const c = invoiceCostTable;
    const s = invoiceSellingCostTable;
    const ofThese = (ref: typeof c.sourceMasterJobRef | typeof s.sourceMasterJobRef) => and(isNotNull(ref), inArray(masterJobOfRef(ref), masterJobIds));
    const [written, selling] = await Promise.all([
      db.select().from(c).where(and(eq(c.companyId, companyId), ofThese(c.sourceMasterJobRef), isNull(c.deletedAt))).orderBy(asc(c.shipmentId), asc(c.sortOrder)),
      // A row a manager took off is deleted, and still told apart by its approval.
      db.select().from(s).where(and(eq(s.companyId, companyId), ofThese(s.sourceMasterJobRef), or(isNull(s.deletedAt), isNotNull(s.waivedAt)))),
    ]);
    const live = selling.filter((r) => !r.deletedAt);
    const [billed, documented, handCopies] = await Promise.all([
      invoiceRepository.billedShipmentIds([...shipmentIds, ...[...written, ...live].map((r) => r.shipmentId)], companyId),
      invoiceRepository.documentedSellingRows([...new Set(live.map((r) => r.shipmentId))], companyId),
      written.length
        ? db.select({ buyId: s.sourceBuyId }).from(s).where(and(eq(s.companyId, companyId), isNull(s.deletedAt), isNull(s.sourceMasterJobRef), inArray(s.sourceBuyId, written.map((r) => r.id))))
        : [],
    ]);
    const copiedIds = new Set(handCopies.map((r) => r.buyId));
    const [writtenOf, sellingOf] = [byMasterJob(written, (r) => masterJobIdOfRef(r.sourceMasterJobRef)), byMasterJob(selling, (r) => masterJobIdOfRef(r.sourceMasterJobRef))];
    return new Map(
      masterJobIds.map((id) => {
        const [shares, sold] = [writtenOf.get(id) ?? [], sellingOf.get(id) ?? []];
        return [
          id,
          {
            written: shares,
            current: sold.filter((r) => !r.deletedAt),
            billed,
            invoiced: documented.billed,
            copied: new Set(shares.filter((r) => copiedIds.has(r.id)).map((r) => `${r.shipmentId} ${r.sourceMasterJobRef}`)),
            waived: sold.filter((r) => r.waivedAt),
          },
        ];
      }),
    );
  }

  /** The live selling rows the master job's split keeps on the shipments. */
  async soldAtCost(reader: Reader, companyId: string, masterJobId: string): Promise<CurrentSoldAtCostRow[]> {
    return currentSoldAtCost(reader, companyId, masterJobId);
  }

  /** The lines the shipments carry a part of, buying or selling, by their refs. */
  async carriedRefs(reader: Reader, companyId: string, masterJobId: string): Promise<{ shipmentId: string; ref: string }[]> {
    const c = invoiceCostTable;
    const buying = await reader.select({ shipmentId: c.shipmentId, ref: c.sourceMasterJobRef }).from(c).where(liveSplitRows(companyId, masterJobId));
    const selling = await currentSoldAtCost(reader, companyId, masterJobId);
    return [...buying.map((r) => ({ shipmentId: r.shipmentId, ref: r.ref! })), ...selling.map((r) => ({ shipmentId: r.shipmentId, ref: r.sourceMasterJobRef! }))];
  }

  /**
   * Every live share of the company's shipments beside each real cost of the shipment's own for the same charge (not
   * Trucking's rows: the split leaves out what Trucking keeps). A category written before the catalogue ("rail freight") may
   * be the other's code, so it is brought too. Which of them may be one cost is lib/countedTwice's to say.
   */
  async sharesBesideOwnCosts(companyId: string): Promise<{ share: InvoiceCostRecord; own: InvoiceCostRecord }[]> {
    const share = alias(invoiceCostTable, "share");
    const own = alias(invoiceCostTable, "own");
    return db
      .select({ share, own })
      .from(share)
      .innerJoin(
        own,
        and(
          eq(own.companyId, companyId),
          eq(own.shipmentId, share.shipmentId),
          or(eq(own.category, share.category), notInArray(own.category, CODES), notInArray(share.category, CODES)),
          isNull(own.deletedAt),
          isNull(own.sourceMasterJobRef),
          isNull(own.sourceTruckingRef),
          sql`${own.realAmount} > 0`,
        ),
      )
      .where(and(eq(share.companyId, companyId), isNull(share.deletedAt), isNotNull(share.sourceMasterJobRef), ne(share.category, "")))
      .orderBy(asc(share.shipmentId), asc(share.sortOrder), asc(own.sortOrder), asc(own.id));
  }

  /** The master jobs a shipment carries a share of, buying or selling: the one it is on and any it left. */
  async masterJobsCarriedBy(companyId: string, shipmentId: string): Promise<string[]> {
    const refs: { ref: string | null }[] = [];
    for (const c of [invoiceCostTable, invoiceSellingCostTable]) {
      refs.push(
        ...(await db
          .selectDistinct({ ref: c.sourceMasterJobRef })
          .from(c)
          .where(and(eq(c.companyId, companyId), eq(c.shipmentId, shipmentId), isNotNull(c.sourceMasterJobRef), isNull(c.deletedAt)))),
      );
    }
    return [...new Set(refs.map(({ ref }) => ref!.split(":")[1]!))].sort();
  }

  /**
   * Takes the master job's shares off every shipment but these (worked out under its lock), and
   * the selling rows they called for unless those are on an issued invoice: a shipment that left
   * carries no cost of it. Nothing is written to the shipments still on it, nor to a billed one that left: its
   * costs stay as they were billed, as a split leaves them (fault 91; splitState names it). The selling rows taken
   * away are handed, per shipment, to the hook `followOf` gives (services/sellingStatusFollow), in the
   * same transaction (n9): a job that read Not Invoiced only for such a row reads Invoiced again.
   */
  async dropSplitRowsOutside(companyId: string, masterJobId: string, shipmentIds: () => Promise<string[]>, followOf?: (shipmentId: string) => AfterSellingSetWrite): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      const keep = await shipmentIds();
      const c = invoiceCostTable;
      const now = new Date();
      const carrying = await tx.selectDistinct({ shipmentId: c.shipmentId }).from(c).where(liveSplitRows(companyId, masterJobId));
      const left = [...new Set([...carrying, ...(await currentSoldAtCost(tx, companyId, masterJobId))].map((r) => r.shipmentId))].filter((id) => !keep.includes(id));
      if (!left.length) return;
      await lockShipments(tx, companyId, left);
      // Read under the shipments' locks: an invoice issued, or an approval answered, meanwhile is seen.
      const stays = [...new Set([...keep, ...(await invoiceRepository.billedShipmentIds(left, companyId, tx))])];
      await tx
        .update(c)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(liveSplitRows(companyId, masterJobId), stays.length ? notInArray(c.shipmentId, stays) : undefined));
      const gone = (await currentSoldAtCost(tx, companyId, masterJobId)).filter((r) => !stays.includes(r.shipmentId));
      const invoiced = await invoicedAmong(tx, companyId, new Set(gone.map((r) => r.shipmentId)));
      const remove = gone.filter((r) => !invoiced.has(r.id)).map((r) => r.id);
      const s = invoiceSellingCostTable;
      const dropped = remove.length ? await tx.update(s).set({ deletedAt: now, updatedAt: now }).where(and(inArray(s.id, remove), eq(s.companyId, companyId), isNull(s.deletedAt))).returning() : [];
      await sellingAmountRequestRepository.withdrawFor(tx, companyId, remove);
      if (followOf) {
        for (const shipmentId of [...new Set(dropped.map((r) => r.shipmentId))].sort()) {
          await followOf(shipmentId)(tx, dropped.filter((r) => r.shipmentId === shipmentId).map((before) => ({ before, now: null })));
        }
      }
    });
  }

  /**
   * Writes the selling rows the shares call for, under the shipments' locks the split holds (lockShipments).
   * Rows on an issued invoice stay, and a billed shipment's rows all do. Answers whether it wrote any.
   */
  private async writeSoldAtCost(tx: Tx, companyId: string, masterJobId: string, rows: SplitRowValues[], billed: ReadonlySet<string>): Promise<boolean> {
    const wanted = notBilled(soldAtCostRows(rows), billed);
    // Read under the shipments' locks, so an approval answered meanwhile is kept, not overwritten.
    const current = notBilled(await currentSoldAtCost(tx, companyId, masterJobId), billed);
    if (!wanted.length && !current.length) return false;
    const invoiced = await invoicedAmong(tx, companyId, new Set(current.map((r) => r.shipmentId)));
    const { idOf, copied } = await buyingSharesOf(tx, companyId, masterJobId);
    const plan: SoldAtCostPlan = planSoldAtCost(current, wanted, invoiced, new Set([...copied, ...waivedShares(await waivedOf(tx, companyId, masterJobId), wanted)]));
    const s = invoiceSellingCostTable;
    const now = new Date();
    const sortOf = new Map(rows.map((r) => [`${r.shipmentId} ${r.sourceMasterJobRef}`, SPLIT_SORT_BASE + r.lineSort]));
    const columns = (row: SoldAtCostRow) => {
      const key = `${row.shipmentId} ${row.sourceMasterJobRef}`;
      return {
        category: row.category,
        description: row.description,
        qty: "1.00",
        amount: row.amount,
        currency: row.currency,
        // Copy from buying sees the buying row is sold already.
        sourceBuyId: idOf.get(key) ?? null,
        sourceMasterJobRef: row.sourceMasterJobRef,
        sortOrder: sortOf.get(key) ?? SPLIT_SORT_BASE,
      };
    };
    const live = (ids: string[]) => and(inArray(s.id, ids), eq(s.companyId, companyId), isNull(s.deletedAt));
    if (plan.remove.length) await tx.update(s).set({ deletedAt: now, updatedAt: now }).where(live(plan.remove));
    // A row that left the split has nothing left to approve.
    await sellingAmountRequestRepository.withdrawFor(tx, companyId, plan.remove);
    for (const { id, row, keepAmount } of plan.change) {
      const { amount, ...others } = columns(row);
      await tx.update(s).set({ ...others, ...(keepAmount ? {} : { amount, amountOverrideCost: null }), updatedAt: now }).where(live([id]));
    }
    if (plan.add.length) await tx.insert(s).values(plan.add.map((row) => ({ ...columns(row), companyId, shipmentId: row.shipmentId })));
    return !soldAtCostInSync(plan);
  }

  /**
   * Writes the master job's shares into its shipments' Costs Breakdowns as one set, in one
   * transaction: a row whose shipment and line are still in the set is updated in place (so
   * what refers to its id - a selling row copied from it - keeps working), a new one comes in and
   * every other live row of the master job goes (also on a shipment no longer linked). `prepare` tells the
   * master job's shipments, and works the rows out (`rows`) while the master job's and the shipments' locks are held:
   * two writes can't interleave, the one that writes last has read the lines as they are then, and no
   * invoice is issued or credited between what the rows were worked out on and the write.
   * A billed shipment (lib/billedLock) is left as it is, buying and selling: splitState names it.
   * `after` runs in the same transaction (the shares of a paid invoice's line are paid too). `rows` reads with that
   * transaction: a second connection asked for while the locks are held could wait for those that wait for them.
   * Answers whether a shipment's costs changed by it.
   */
  async replaceSplitRows(
    companyId: string,
    masterJobId: string,
    prepare: () => Promise<{ shipmentIds: string[]; rows: (tx: Tx) => Promise<SplitRowValues[]> }>,
    after?: (tx: Tx) => Promise<void>,
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      await tx.execute(lockMasterJobCosts(masterJobId));
      const { shipmentIds, rows: compute } = await prepare();
      const c = invoiceCostTable;
      // The master job's lock is held: no share of it comes or goes on another shipment meanwhile.
      const carrying = await tx.selectDistinct({ shipmentId: c.shipmentId }).from(c).where(liveSplitRows(companyId, masterJobId));
      const selling = await currentSoldAtCost(tx, companyId, masterJobId);
      await lockShipments(tx, companyId, [...shipmentIds, ...[...carrying, ...selling].map((r) => r.shipmentId)]);
      const computed = await compute(tx);
      const now = new Date();
      const carried = await tx.select().from(c).where(liveSplitRows(companyId, masterJobId));
      const sold = await currentSoldAtCost(tx, companyId, masterJobId);
      const billed = await invoiceRepository.billedShipmentIds([...computed, ...carried, ...sold].map((r) => r.shipmentId), companyId, tx);
      const rows = notBilled(computed, billed);
      const existing = notBilled(carried, billed);
      const byKey = new Map<string, InvoiceCostRecord>();
      const gone: string[] = [];
      for (const row of existing) {
        const key = `${row.shipmentId} ${row.sourceMasterJobRef}`;
        if (byKey.has(key)) gone.push(row.id);
        else byKey.set(key, row);
      }
      const fresh: NewInvoiceCostRecord[] = [];
      let updated = false;
      for (const row of rows) {
        const values = splitRowColumns(row);
        const key = `${row.shipmentId} ${row.sourceMasterJobRef}`;
        const current = byKey.get(key);
        if (!current) {
          fresh.push({ ...values, companyId });
          continue;
        }
        byKey.delete(key);
        if (!splitRowUnchanged(current, row)) {
          await tx.update(c).set({ ...values, updatedAt: now }).where(and(eq(c.id, current.id), eq(c.companyId, companyId)));
          updated = true;
        }
      }
      gone.push(...[...byKey.values()].map((r) => r.id));
      if (gone.length) await tx.update(c).set({ deletedAt: now, updatedAt: now }).where(and(inArray(c.id, gone), eq(c.companyId, companyId)));
      if (fresh.length) await tx.insert(c).values(fresh);
      const soldChanged = await this.writeSoldAtCost(tx, companyId, masterJobId, rows, billed);
      await after?.(tx);
      return updated || gone.length > 0 || fresh.length > 0 || soldChanged;
    });
  }
}

export const masterJobCostRepository = new MasterJobCostRepository();
