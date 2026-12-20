import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import {
  truckingHaulierInvoiceLineTable,
  truckingHaulierInvoiceTable,
  type HaulierInvoiceAllocation,
  type NewTruckingHaulierInvoiceLineRecord,
  type NewTruckingHaulierInvoiceRecord,
  type TruckingHaulierInvoiceLineRecord,
  type TruckingHaulierInvoiceRecord,
  truckingPohodaExportTable,
  type TruckingPohodaExportRecord,
} from "../schemas/haulierInvoice.schema";
import {
  truckingConsignmentTable,
  truckingLegTable,
  truckingTripTable,
  type TruckingConsignmentRecord,
  type TruckingLegRecord,
  type TruckingTripRecord,
} from "../schemas/truckingConsignment.schema";
import type { HaulierInvoiceStatus, HaulierInvoiceTargetKind, HaulierInvoiceStoredView, HaulierInvoiceViewCounts } from "../interfaces/haulierInvoice.interfaces";
import { truckingPaymentTrackingTable } from "../schemas/paymentTracking.schema";
import { businessDay } from "../../../lib/businessDate";
import { enteredOrderTimes } from "../lib/haulierInvoiceRules";
import { invoiceSymbolSql } from "../lib/invoiceSymbolSql";

const i = truckingHaulierInvoiceTable;
const li = truckingHaulierInvoiceLineTable;
const MAX_LIST = 1000;
const OPEN: HaulierInvoiceStatus[] = ["DRAFT", "MATCHED", "NEEDS_APPROVAL", "BLOCKED"];

/**
 * A view of the list as a condition on an approved invoice, on `today`. `trackedSince`: since when payments are noted
 * here - one approved before may have been paid. "Overdue" is the rule of a shown invoice's `daysOverdue`.
 */
export function invoiceViewClause(view: HaulierInvoiceStoredView, today: string, trackedSince: Date | null): SQL {
  if (view === "notInPohoda") return isNull(i.pohodaExportedAt);
  const owed = [eq(i.kind, "INVOICE"), isNull(i.paidOn), ...(trackedSince ? [gte(i.approvedAt, trackedSince)] : [])];
  return and(...owed, ...(view === "overdue" ? [lt(i.dueDate, today)] : []))!;
}


export interface StoredInvoice {
  invoice: TruckingHaulierInvoiceRecord;
  lines: TruckingHaulierInvoiceLineRecord[];
}

/** Invoice columns a save writes (the version is bumped here). */
export type InvoiceValues = Partial<Omit<NewTruckingHaulierInvoiceRecord, "id" | "companyId" | "version" | "createdAt">>;
/** A line as a save writes it (without company and invoice). */
export type LineValues = Omit<NewTruckingHaulierInvoiceLineRecord, "id" | "companyId" | "invoiceId" | "createdAt" | "updatedAt" | "deletedAt">;

/** The lines of one save stamped a millisecond apart, so they are read back (by createdAt) in the order entered. */
function inEnteredOrder(lines: LineValues[]): (LineValues & { createdAt: Date; updatedAt: Date })[] {
  const times = enteredOrderTimes(lines.length);
  return lines.map((l, n) => ({ ...l, createdAt: times[n]!, updatedAt: times[n]! }));
}

/** A live invoice line of a target, with its invoice. */
export interface TargetUse {
  targetKind: HaulierInvoiceTargetKind;
  targetId: string;
  invoiceId: string;
  invoiceNumber: string;
  status: HaulierInvoiceStatus;
}

const liveLine = (companyId: string) => and(eq(li.companyId, companyId), isNull(li.deletedAt));

// Not on an approved invoice yet. Filtered in SQL, before the list limit: otherwise a haulier's
// already billed old trips fill the limit and their newer ones can never be invoiced.
const notOnApprovedInvoice = (companyId: string, kind: HaulierInvoiceTargetKind, targetId: AnyColumn): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${li} JOIN ${i} ON ${i.id} = ${li.invoiceId} WHERE ${li.companyId} = ${companyId} AND ${li.deletedAt} IS NULL AND ${li.live} AND NOT ${li.credit} AND ${li.targetKind} = ${kind} AND ${li.targetId} = ${targetId} AND ${i.deletedAt} IS NULL AND ${i.status} = 'APPROVED')`;

/** What the credit notes of a target give back: approved, and still open (not rejected). */
export interface TargetCredits {
  approved: number;
  open: number;
}

/** A credit note of an invoice, as the invoice shows it. */
export interface CreditNoteRef {
  id: string;
  creditsInvoiceId: string;
  invoiceNumber: string;
  status: HaulierInvoiceStatus;
  totalNet: number;
  currency: "CZK" | "EUR";
}

// Haulier invoices and their lines. Every write runs in the caller's transaction after
// lockHaulier, so two saves for one haulier never interleave: the duplicate-number and
// target-already-invoiced checks see each other's rows, and the unique indexes catch the rest.
class HaulierInvoiceRepository {
  private trackingSince: Date | null | undefined;

  /** Since when payments of approved invoices are noted here (trucking migration 0013): read once, it never changes. */
  async paymentTrackingSince(): Promise<Date | null> {
    if (this.trackingSince === undefined) {
      const [row] = await db.select({ since: truckingPaymentTrackingTable.since }).from(truckingPaymentTrackingTable).where(eq(truckingPaymentTrackingTable.id, 1));
      this.trackingSince = row?.since ?? null;
    }
    return this.trackingSince;
  }

  /** Holds a transaction-scoped lock on the haulier's invoices until the transaction ends. */
  async lockHaulier(tx: Tx, companyId: string, haulierCustomerId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`trucking-haulier-invoice:${companyId}:${haulierCustomerId}`}))`);
  }

  /** The live, not rejected invoice of the haulier with this number key (other than `exceptId`). */
  async findByNumber(tx: Tx | typeof db, companyId: string, haulierCustomerId: string, numberKey: string, exceptId?: string): Promise<TruckingHaulierInvoiceRecord | null> {
    const clauses: SQL[] = [
      eq(i.companyId, companyId),
      eq(i.haulierCustomerId, haulierCustomerId),
      eq(i.invoiceNumberKey, numberKey),
      ne(i.status, "REJECTED"),
      isNull(i.deletedAt),
    ];
    if (exceptId) clauses.push(ne(i.id, exceptId));
    const [row] = await tx.select().from(i).where(and(...clauses));
    return row ?? null;
  }

  /** Where these targets are invoiced: their live lines (on invoices not rejected), other than on `exceptInvoiceId`. */
  async targetUses(
    companyId: string,
    targets: { kind: HaulierInvoiceTargetKind; id: string }[],
    exceptInvoiceId?: string,
    reader: Tx | typeof db = db,
  ): Promise<TargetUse[]> {
    if (!targets.length) return [];
    const which = or(...targets.map((t) => and(eq(li.targetKind, t.kind), eq(li.targetId, t.id))));
    // A credit note's lines are not the target's invoice: they give back on it.
    const clauses: SQL[] = [liveLine(companyId)!, eq(li.live, true), eq(li.credit, false), which!, isNull(i.deletedAt)];
    if (exceptInvoiceId) clauses.push(ne(li.invoiceId, exceptInvoiceId));
    return reader
      .select({ targetKind: li.targetKind, targetId: li.targetId, invoiceId: i.id, invoiceNumber: i.invoiceNumber, status: i.status })
      .from(li)
      .innerJoin(i, eq(i.id, li.invoiceId))
      .where(and(...clauses));
  }

  /**
   * What the credit notes give back on these targets, in their line's currency, by target ("KIND:id"): approved,
   * and still open; a rejected one gives nothing. `exceptId`: a credit note saved again, left out.
   */
  async creditsFor(
    companyId: string,
    targets: { kind: HaulierInvoiceTargetKind; id: string }[],
    exceptId?: string,
    reader: Tx | typeof db = db,
  ): Promise<Map<string, TargetCredits>> {
    const out = new Map<string, TargetCredits>();
    if (!targets.length) return out;
    // By id alone: an id names one trip or one leg, and a condition per target would be thousands of them on the Money tab.
    const clauses: SQL[] = [liveLine(companyId)!, eq(li.live, true), eq(li.credit, true), inArray(li.targetId, [...new Set(targets.map((t) => t.id))]), isNull(i.deletedAt), ne(i.status, "REJECTED")];
    if (exceptId) clauses.push(ne(li.invoiceId, exceptId));
    const rows = await reader
      .select({ targetKind: li.targetKind, targetId: li.targetId, approved: sql<boolean>`${i.status} = 'APPROVED'`, amount: sql<string>`sum(${li.invoiced})` })
      .from(li)
      .innerJoin(i, eq(i.id, li.invoiceId))
      .where(and(...clauses))
      .groupBy(li.targetKind, li.targetId, sql`${i.status} = 'APPROVED'`);
    for (const r of rows) {
      const key = `${r.targetKind}:${r.targetId}`;
      const now = out.get(key) ?? { approved: 0, open: 0 };
      const side = r.approved ? "approved" : "open";
      now[side] = Math.round((now[side] + Number(r.amount ?? 0)) * 100) / 100;
      out.set(key, now);
    }
    return out;
  }

  /** The credit notes of these invoices that are not rejected, oldest first. */
  async creditNotesOf(companyId: string, invoiceIds: string[]): Promise<CreditNoteRef[]> {
    if (!invoiceIds.length) return [];
    const rows = await db
      .select({ id: i.id, creditsInvoiceId: i.creditsInvoiceId, invoiceNumber: i.invoiceNumber, status: i.status, totalNet: i.totalNet, currency: i.currency })
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), eq(i.kind, "CREDIT_NOTE"), inArray(i.creditsInvoiceId, invoiceIds), ne(i.status, "REJECTED")))
      .orderBy(asc(i.createdAt), asc(i.id));
    return rows.map((r) => ({ ...r, creditsInvoiceId: r.creditsInvoiceId! }));
  }

  /** Where these invoices stand (the ones credit notes give back on): their stored status and the day they were paid. */
  async standingOf(companyId: string, invoiceIds: string[]): Promise<{ id: string; status: HaulierInvoiceStatus; paidOn: string | null }[]> {
    if (!invoiceIds.length) return [];
    return db
      .select({ id: i.id, status: i.status, paidOn: i.paidOn })
      .from(i)
      .where(and(eq(i.companyId, companyId), inArray(i.id, invoiceIds)));
  }

  async insert(tx: Tx, values: NewTruckingHaulierInvoiceRecord, lines: LineValues[]): Promise<StoredInvoice> {
    const [invoice] = await tx.insert(i).values(values).returning();
    const rows = lines.length
      ? await tx
          .insert(li)
          .values(inEnteredOrder(lines).map((l) => ({ ...l, companyId: invoice!.companyId, invoiceId: invoice!.id })))
          .returning()
      : [];
    return { invoice: invoice!, lines: rows };
  }

  /**
   * Writes `values` when the invoice is still at `version` and in one of `statuses`; bumps the
   * version. Null when it no longer is (someone saved, approved or rejected it meanwhile).
   */
  async update(tx: Tx, companyId: string, id: string, version: number, statuses: HaulierInvoiceStatus[], values: InvoiceValues): Promise<TruckingHaulierInvoiceRecord | null> {
    const [row] = await tx
      .update(i)
      .set({ ...values, version: sql`${i.version} + 1`, updatedAt: new Date() })
      .where(and(eq(i.companyId, companyId), eq(i.id, id), isNull(i.deletedAt), eq(i.version, version), inArray(i.status, statuses)))
      .returning();
    return row ?? null;
  }

  /**
   * "Entered in Pohoda by hand" on an approved document (`mark`), or taken back (null), with the version read (Review 3
   * R3A-3). The mark is set only while no export has filed the document, and taken back only while it is the mark: an
   * export marks what it carries without a new version (recordPohodaExport), so the version alone would not see one
   * that filed it meanwhile. Null when the document changed or an export got there first.
   */
  async setPohodaByHand(tx: Tx, companyId: string, id: string, version: number, mark: { by: string; reason: string } | null): Promise<TruckingHaulierInvoiceRecord | null> {
    const [row] = await tx
      .update(i)
      .set({
        ...(mark
          ? { pohodaExportedAt: new Date(), pohodaExportId: null, pohodaByHandBy: mark.by, pohodaByHandReason: mark.reason }
          : { pohodaExportedAt: null, pohodaExportId: null, pohodaByHandBy: null, pohodaByHandReason: null }),
        version: sql`${i.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(i.companyId, companyId),
          eq(i.id, id),
          isNull(i.deletedAt),
          eq(i.version, version),
          eq(i.status, "APPROVED"),
          mark ? isNull(i.pohodaExportedAt) : isNotNull(i.pohodaByHandBy),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** Replaces the invoice's lines (the old ones are soft-deleted). */
  async replaceLines(tx: Tx, companyId: string, invoiceId: string, lines: LineValues[]): Promise<TruckingHaulierInvoiceLineRecord[]> {
    const now = new Date();
    await tx
      .update(li)
      .set({ deletedAt: now, updatedAt: now, live: false })
      .where(and(liveLine(companyId), eq(li.invoiceId, invoiceId)));
    if (!lines.length) return [];
    return tx
      .insert(li)
      .values(inEnteredOrder(lines).map((l) => ({ ...l, companyId, invoiceId })))
      .returning();
  }

  /** A rejected invoice frees its targets for another invoice. */
  async releaseLines(tx: Tx, companyId: string, invoiceId: string): Promise<void> {
    await tx
      .update(li)
      .set({ live: false, updatedAt: new Date() })
      .where(and(liveLine(companyId), eq(li.invoiceId, invoiceId)));
  }

  /** Where an approved line's real cost went. */
  async setAllocations(tx: Tx, companyId: string, lineId: string, allocations: HaulierInvoiceAllocation[]): Promise<void> {
    await tx
      .update(li)
      .set({ allocations, updatedAt: new Date() })
      .where(and(liveLine(companyId), eq(li.id, lineId)));
  }

  async find(companyId: string, id: string): Promise<StoredInvoice | null> {
    const [invoice] = await db.select().from(i).where(and(eq(i.companyId, companyId), eq(i.id, id), isNull(i.deletedAt)));
    if (!invoice) return null;
    const lines = await db
      .select()
      .from(li)
      .where(and(liveLine(companyId), eq(li.invoiceId, id)))
      .orderBy(asc(li.createdAt), asc(li.id));
    return { invoice, lines };
  }

  /** Every company's hauliers with an invoice still open, or approved and not paid (the daily VAT register check, D14 (b)). */
  async hauliersOwed(): Promise<Map<string, string[]>> {
    const rows = await db
      .selectDistinct({ companyId: i.companyId, haulierId: i.haulierCustomerId })
      .from(i)
      .where(and(isNull(i.deletedAt), eq(i.kind, "INVOICE"), or(inArray(i.status, ["MATCHED", "NEEDS_APPROVAL", "BLOCKED", "DRAFT"]), and(eq(i.status, "APPROVED"), isNull(i.paidOn)))));
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.companyId, [...(out.get(r.companyId) ?? []), r.haulierId]);
    return out;
  }

  // ---- the export to Pohoda (Owl Council 3, D13) ---------------------------------------------------

  /** Approved invoices and credit notes whose DUZP (the issue day without one) is from `from` to `to`, with their lines; at most `limit`. */
  async approvedForExport(companyId: string, from: string, to: string, limit: number): Promise<StoredInvoice[]> {
    const day = sql`coalesce(${i.duzp}, ${i.issueDate})`;
    const invoices = await db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), eq(i.status, "APPROVED"), sql`${day} >= ${from}`, sql`${day} <= ${to}`))
      .orderBy(asc(day), asc(i.invoiceNumber))
      .limit(limit);
    return this.withLines(companyId, invoices);
  }

  /**
   * Approved invoices and credit notes that never went in an export (Test Council S11-04): one approved after its
   * month was exported is in no later period's file. `before`: only those whose DUZP (the issue day without one) is
   * before that day; null = all of them. Oldest first, with their lines; at most `limit`.
   */
  async approvedNotExported(companyId: string, before: string | null, limit: number): Promise<StoredInvoice[]> {
    const day = sql`coalesce(${i.duzp}, ${i.issueDate})`;
    const invoices = await db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), eq(i.status, "APPROVED"), isNull(i.pohodaExportedAt), ...(before ? [sql`${day} < ${before}`] : [])))
      .orderBy(asc(day), asc(i.invoiceNumber))
      .limit(limit);
    return this.withLines(companyId, invoices);
  }

  /**
   * The export and the invoices it carried, marked (no version bump: an export is no edit of the invoice). `firstTime`:
   * those of them the file carries as never exported - each is marked only while it still is (Test Council S11-14), and
   * how many were is answered: fewer than asked means another export took some in the same moment (the caller then
   * fails the transaction, so nothing of this export is kept). The others are in the file "again" and marked as before.
   */
  async recordPohodaExport(tx: Tx, row: typeof truckingPohodaExportTable.$inferInsert, invoiceIds: string[], at: Date, firstTime: string[] = []): Promise<number> {
    await tx.insert(truckingPohodaExportTable).values(row);
    const again = invoiceIds.filter((id) => !firstTime.includes(id));
    if (again.length) await tx.update(i).set({ pohodaExportId: row.id!, pohodaExportedAt: at }).where(and(eq(i.companyId, row.companyId), inArray(i.id, again)));
    if (!firstTime.length) return 0;
    const marked = await tx
      .update(i)
      .set({ pohodaExportId: row.id!, pohodaExportedAt: at })
      .where(and(eq(i.companyId, row.companyId), inArray(i.id, firstTime), isNull(i.pohodaExportedAt)))
      .returning({ id: i.id });
    return marked.length;
  }

  /** The company's exports, newest first. */
  async pohodaExports(companyId: string, limit: number): Promise<Omit<TruckingPohodaExportRecord, "fileBase64">[]> {
    const e = truckingPohodaExportTable;
    return db
      .select({
        id: e.id,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
        deletedAt: e.deletedAt,
        companyId: e.companyId,
        fromDate: e.fromDate,
        toDate: e.toDate,
        documents: e.documents,
        invoiceIds: e.invoiceIds,
        fileName: e.fileName,
        fileSha256: e.fileSha256,
        skipped: e.skipped,
        createdByUserId: e.createdByUserId,
        createdBy: e.createdBy,
      })
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt)))
      .orderBy(desc(e.createdAt))
      .limit(limit);
  }

  async pohodaExport(companyId: string, id: string): Promise<TruckingPohodaExportRecord | null> {
    const e = truckingPohodaExportTable;
    const [row] = await db.select().from(e).where(and(eq(e.companyId, companyId), eq(e.id, id), isNull(e.deletedAt)));
    return row ?? null;
  }

  /** Invoices, newest first (at most 1000), each with its lines. */
  async list(companyId: string, filter: { statuses?: HaulierInvoiceStatus[]; haulierCustomerId?: string; view?: HaulierInvoiceStoredView; today?: string }): Promise<StoredInvoice[]> {
    const clauses: SQL[] = [eq(i.companyId, companyId), isNull(i.deletedAt)];
    if (filter.view) clauses.push(invoiceViewClause(filter.view, filter.today ?? businessDay(new Date()), await this.paymentTrackingSince()));
    if (filter.statuses) clauses.push(inArray(i.status, filter.statuses));
    if (filter.haulierCustomerId) clauses.push(eq(i.haulierCustomerId, filter.haulierCustomerId));
    const invoices = await db
      .select()
      .from(i)
      .where(and(...clauses))
      .orderBy(desc(i.issueDate), desc(i.createdAt))
      .limit(MAX_LIST);
    return this.withLines(companyId, invoices);
  }

  /**
   * The live invoices of these statuses, the longest entered first, each with its lines: at most `limit`, so that when
   * there are more it is the newest that are left out, never the ones that waited longest (the managers' Approvals).
   */
  async oldestOpen(companyId: string, statuses: HaulierInvoiceStatus[], limit: number): Promise<StoredInvoice[]> {
    const invoices = await db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), inArray(i.status, statuses)))
      .orderBy(asc(i.createdAt), asc(i.id))
      .limit(limit);
    return this.withLines(companyId, invoices);
  }

  /**
   * A page of live invoices, newest issued first then by id (so pages never overlap), each with its lines, and how
   * many match in all. An invoice matches when its stored status is one of `statuses` or its id is one of `ids`
   * (an open invoice whose status as worked out now was asked for); with neither given, every invoice matches.
   */
  async page(
    companyId: string,
    filter: { statuses?: HaulierInvoiceStatus[]; ids?: string[] },
    limit: number,
    offset: number,
  ): Promise<{ stored: StoredInvoice[]; total: number }> {
    const clauses: SQL[] = [eq(i.companyId, companyId), isNull(i.deletedAt)];
    if (filter.statuses || filter.ids) {
      const which: SQL[] = [];
      if (filter.statuses?.length) which.push(inArray(i.status, filter.statuses));
      if (filter.ids?.length) which.push(inArray(i.id, filter.ids));
      // Asked for, but nothing can match: no query (an empty IN list is not valid SQL everywhere).
      if (!which.length) return { stored: [], total: 0 };
      clauses.push(or(...which)!);
    }
    const where = and(...clauses);
    const [invoices, [count]] = await Promise.all([
      db.select().from(i).where(where).orderBy(desc(i.issueDate), desc(i.id)).limit(limit).offset(offset),
      db.select({ n: sql<number>`count(*)::int` }).from(i).where(where),
    ]);
    return { stored: await this.withLines(companyId, invoices), total: Number(count?.n ?? 0) };
  }

  /** The invoices with their live lines (oldest line first). */
  private async withLines(companyId: string, invoices: TruckingHaulierInvoiceRecord[]): Promise<StoredInvoice[]> {
    if (!invoices.length) return [];
    const lines = await db
      .select()
      .from(li)
      .where(and(liveLine(companyId), inArray(li.invoiceId, invoices.map((x) => x.id))))
      .orderBy(asc(li.createdAt), asc(li.id));
    const of = new Map<string, TruckingHaulierInvoiceLineRecord[]>();
    for (const l of lines) of.set(l.invoiceId, [...(of.get(l.invoiceId) ?? []), l]);
    return invoices.map((invoice) => ({ invoice, lines: of.get(invoice.id) ?? [] }));
  }

  /** How many invoices (of the haulier) are in each view, on `today`. */
  async viewCounts(companyId: string, today: string, haulierCustomerId?: string): Promise<HaulierInvoiceViewCounts> {
    const since = await this.paymentTrackingSince();
    const clauses: SQL[] = [eq(i.companyId, companyId), isNull(i.deletedAt), eq(i.status, "APPROVED")];
    if (haulierCustomerId) clauses.push(eq(i.haulierCustomerId, haulierCustomerId));
    const n = (view: HaulierInvoiceStoredView) => sql<number>`(count(*) FILTER (WHERE ${invoiceViewClause(view, today, since)}))::int`;
    const [row] = await db.select({ toPay: n("toPay"), overdue: n("overdue"), notInPohoda: n("notInPohoda") }).from(i).where(and(...clauses));
    return { toPay: Number(row?.toPay ?? 0), overdue: Number(row?.overdue ?? 0), notInPohoda: Number(row?.notInPohoda ?? 0) };
  }

  /**
   * What the managers' Money tab looks at: every invoice and credit note still open, not paid or not in Pohoda, and the
   * settled ones approved since `since` (a claim accepted later still makes their haulier owe a credit). At most
   * `limit`: what is open or still to pay first, then what only waits for Pohoda, so a cut leaves out the settled ones.
   */
  async forMoney(companyId: string, since: Date, limit: number): Promise<StoredInvoice[]> {
    const unsettled = or(inArray(i.status, OPEN), and(eq(i.status, "APPROVED"), or(isNull(i.paidOn), isNull(i.pohodaExportedAt))))!;
    const owed = or(inArray(i.status, OPEN), and(eq(i.status, "APPROVED"), invoiceViewClause("toPay", "", await this.paymentTrackingSince())))!;
    const invoices = await db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), or(unsettled, and(eq(i.status, "APPROVED"), gte(i.approvedAt, since)))))
      .orderBy(desc(owed), desc(unsettled), desc(i.issueDate), desc(i.id))
      .limit(limit);
    return this.withLines(companyId, invoices);
  }

  /** The invoices not settled that bill a trip or a partner delivery of these jobs (forJobs): open, or approved and not paid. */
  async unsettledOfTargets(companyId: string, targetIds: string[]): Promise<StoredInvoice[]> {
    if (!targetIds.length) return [];
    const ids = db.select({ id: li.invoiceId }).from(li).where(and(liveLine(companyId), inArray(li.targetId, targetIds)));
    const invoices = await db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), inArray(i.id, ids), or(inArray(i.status, OPEN), and(eq(i.status, "APPROVED"), isNull(i.paidOn)))));
    return this.withLines(companyId, invoices);
  }

  /**
   * The trips and partner deliveries of these jobs: a job's own truck, the runs its groupage legs ride on, the
   * partners' legs, and a cancelled truck that is charged to it.
   */
  async targetsOfJobs(companyId: string, shipmentIds: string[]): Promise<{ shipmentId: string; targetId: string }[]> {
    if (!shipmentIds.length) return [];
    const c = truckingConsignmentTable;
    const l = truckingLegTable;
    const t = truckingTripTable;
    const mine = and(eq(c.companyId, companyId), inArray(c.shipmentId, shipmentIds), isNull(c.deletedAt));
    const [direct, legs, cancelled] = await Promise.all([
      db.select({ shipmentId: c.shipmentId, targetId: c.tripId }).from(c).where(and(mine, isNotNull(c.tripId))),
      db
        .select({ shipmentId: c.shipmentId, legId: l.id, tripId: l.tripId })
        .from(l)
        .innerJoin(c, eq(c.id, l.consignmentId))
        .where(and(mine, eq(l.companyId, companyId), isNull(l.deletedAt), isNull(c.cancelledAt))),
      db
        .select({ shipmentId: c.shipmentId, targetId: t.id })
        .from(t)
        .innerJoin(c, sql`${c.id}::text = ${t.charges}->>'consignmentId'`)
        .where(and(mine, eq(t.companyId, companyId), isNull(t.deletedAt), isNotNull(t.cancelledAt))),
    ]);
    return [...direct.flatMap((d) => (d.targetId ? [{ shipmentId: d.shipmentId, targetId: d.targetId }] : [])), ...legs.map((x) => ({ shipmentId: x.shipmentId, targetId: x.tripId ?? x.legId })), ...cancelled];
  }

  /** Every invoice (of the haulier) counted by its stored status. */
  async statusCounts(companyId: string, haulierCustomerId?: string): Promise<{ status: HaulierInvoiceStatus; n: number }[]> {
    const clauses: SQL[] = [eq(i.companyId, companyId), isNull(i.deletedAt)];
    if (haulierCustomerId) clauses.push(eq(i.haulierCustomerId, haulierCustomerId));
    const rows = await db.select({ status: i.status, n: sql<number>`count(*)::int` }).from(i).where(and(...clauses)).groupBy(i.status);
    return rows.map((r) => ({ status: r.status, n: Number(r.n) }));
  }

  /**
   * A haulier's approved invoices not noted as paid, without their lines: the soonest due first (no due day
   * last), then the oldest issued (at most `limit`).
   */
  async unpaidApproved(
    companyId: string,
    haulierCustomerId: string,
    limit: number,
  ): Promise<Pick<TruckingHaulierInvoiceRecord, "id" | "invoiceNumber" | "issueDate" | "dueDate" | "totalGross" | "currency" | "approvedAt" | "kind">[]> {
    // Its credit notes not settled yet too: what they give back is owed the other way.
    return db
      .select({ id: i.id, invoiceNumber: i.invoiceNumber, issueDate: i.issueDate, dueDate: i.dueDate, totalGross: i.totalGross, currency: i.currency, approvedAt: i.approvedAt, kind: i.kind })
      .from(i)
      .where(and(eq(i.companyId, companyId), eq(i.haulierCustomerId, haulierCustomerId), isNull(i.deletedAt), eq(i.status, "APPROVED"), isNull(i.paidOn)))
      .orderBy(sql`${i.dueDate} ASC NULLS LAST`, asc(i.issueDate), asc(i.id))
      .limit(limit);
  }

  // ---- payments read back from the bank (Owl Council 4, step 8) -------------------------------------

  /**
   * What a bank statement's money out may have paid: every document approved and not paid or still open, those the
   * entries paid, and those noted as paid on or after `handSince` otherwise - by hand, or from another bank entry (a
   * second payment of one is then seen). Each once: the soonest due first, at most `limit` of the unpaid and of the paid.
   */
  async forBank(companyId: string, entryIds: string[], handSince: string, limit: number): Promise<TruckingHaulierInvoiceRecord[]> {
    const mine = and(eq(i.companyId, companyId), isNull(i.deletedAt));
    const chunks = Array.from({ length: Math.ceil(entryIds.length / 5000) }, (_, k) => entryIds.slice(k * 5000, (k + 1) * 5000));
    // Paid by none of the entries asked about (those are read below, whenever they were paid).
    const notTheirs = chunks.length ? or(isNull(i.paidBankEntryId), and(...chunks.map((ids) => notInArray(i.paidBankEntryId, ids)))) : undefined;
    const [unpaid, paidLately, ...noted] = await Promise.all([
      db
        .select()
        .from(i)
        .where(and(mine, isNull(i.paidOn), inArray(i.status, ["APPROVED", ...OPEN])))
        .orderBy(sql`${i.status} = 'APPROVED' DESC`, sql`${i.dueDate} ASC NULLS LAST`, asc(i.id))
        .limit(limit),
      db
        .select()
        .from(i)
        .where(and(mine, gte(i.paidOn, handSince), notTheirs))
        .orderBy(desc(i.paidOn), asc(i.id))
        .limit(limit),
      ...chunks.map((ids) =>
        db
          .select()
          .from(i)
          .where(and(mine, inArray(i.paidBankEntryId, ids)))
          .orderBy(asc(i.invoiceNumber), asc(i.id)),
      ),
    ]);
    return [...noted.flat(), ...unpaid, ...paidLately];
  }

  /**
   * The documents noted as paid from a bank entry that a statement's payments name by their symbol, whenever they were
   * paid (re-review of system-29: a second payment of one is seen also long after the first; forBank reads the others
   * from `handSince` only). `symbols` count with the account the document was paid to among `accounts` - a payment to the
   * haulier's account; `anyPayee` with any account, for payments that name no account (Invoicing then compares the
   * haulier's name). Read by the symbol's expression index (lib/invoiceSymbolSql), so the cost follows the names asked,
   * not the history. The newest paid first, at most `limit`.
   */
  async paidFromBankNamed(companyId: string, names: { accounts: string[]; symbols: string[]; anyPayee: string[] }, limit: number): Promise<TruckingHaulierInvoiceRecord[]> {
    const symbol = invoiceSymbolSql(i.invoiceNumber);
    // The names are digits, and accounts as normaliseBankAccount writes them: no comma in either, so one text split at
    // commas is each list, one parameter whatever its length.
    const list = (values: string[]) => sql`string_to_array(${values.join(",")}, ',')`;
    const named = or(
      names.symbols.length && names.accounts.length ? and(sql`${symbol} = ANY(${list(names.symbols)})`, sql`${i.bankAccount} = ANY(${list(names.accounts)})`) : undefined,
      names.anyPayee.length ? sql`${symbol} = ANY(${list(names.anyPayee)})` : undefined,
    );
    if (!named) return [];
    return db
      .select()
      .from(i)
      .where(and(eq(i.companyId, companyId), isNull(i.deletedAt), isNotNull(i.paidBankEntryId), named))
      .orderBy(desc(i.paidOn), asc(i.id))
      .limit(limit);
  }

  /** Holds the bank entry until the transaction ends, and answers the documents it paid already: an entry is noted once. */
  async lockBankEntry(tx: Tx, companyId: string, entryId: string): Promise<TruckingHaulierInvoiceRecord[]> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`trucking-bank-entry:${companyId}:${entryId}`}))`);
    return tx.select().from(i).where(and(eq(i.companyId, companyId), isNull(i.deletedAt), eq(i.paidBankEntryId, entryId)));
  }

  // ---- what a haulier may invoice ---------------------------------------------------------------

  /** The haulier's done, priced, not cancelled trips that no approved invoice has billed yet. */
  async doneTrips(companyId: string, haulierCustomerId: string): Promise<TruckingTripRecord[]> {
    const t = truckingTripTable;
    return db
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          eq(t.haulierCustomerId, haulierCustomerId),
          isNull(t.deletedAt),
          // Done and priced, or cancelled with a cancellation charge the haulier invoices (Owl Council 3, R7 · H6).
          or(
            and(eq(t.status, "DONE"), isNull(t.cancelledAt), isNotNull(t.buy)),
            and(isNotNull(t.cancelledAt), eq(t.kind, "FTL"), sql`${t.charges}->>'kind' = 'CANCELLED'`, sql`jsonb_typeof(${t.charges}->'haulier') = 'object'`),
          ),
          notOnApprovedInvoice(companyId, "TRIP", t.id),
        ),
      )
      .orderBy(asc(t.plannedPickupDate), asc(t.ref))
      .limit(MAX_LIST);
  }

  /** The haulier's done, priced partner deliveries (delivery legs on no trip) of live consignments not yet billed by an approved invoice, with the consignment. */
  async donePartnerLegs(companyId: string, haulierCustomerId: string): Promise<{ leg: TruckingLegRecord; consignment: TruckingConsignmentRecord }[]> {
    const l = truckingLegTable;
    const c = truckingConsignmentTable;
    const rows = await db
      .select({ leg: l, consignment: c })
      .from(l)
      .innerJoin(c, eq(c.id, l.consignmentId))
      .where(
        and(
          eq(l.companyId, companyId),
          eq(l.haulierCustomerId, haulierCustomerId),
          eq(l.kind, "DELIVERY"),
          eq(l.status, "DONE"),
          isNull(l.tripId),
          isNull(l.deletedAt),
          isNotNull(l.buy),
          isNull(c.cancelledAt),
          isNull(c.deletedAt),
          notOnApprovedInvoice(companyId, "PARTNER_LEG", l.id),
        ),
      )
      .orderBy(asc(c.deliveredAt), asc(c.ref))
      .limit(MAX_LIST);
    return rows;
  }
}

export const haulierInvoiceRepository = new HaulierInvoiceRepository();
