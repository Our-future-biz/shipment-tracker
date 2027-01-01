import { and, desc, eq, gte, inArray, isNotNull, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { invoiceCostTable as c, type InvoiceCostRecord } from "../schemas/invoiceCost.schema";
import { masterJobCostTable as m, type MasterJobCostRecord } from "../schemas/masterJobCost.schema";
import {
  supplierInvoiceEventTable as ev,
  supplierInvoiceSeenTable as seen,
  supplierInvoiceTable as t,
  type NewSupplierInvoiceRecord,
  type RefusedLine,
  type SupplierInvoiceAction,
  type SupplierInvoiceEventRecord,
  type SupplierInvoiceKind,
  type SupplierInvoiceRecord,
  type SupplierInvoiceSource,
} from "../schemas/supplierInvoice.schema";
import {
  baseNumberKey,
  invoiceNumberKey,
  joinsCreditNote,
  linkedMasterSiblings,
  masterSiblingKey,
  recordNumberKey,
  recordSupplierKey,
  staysWithSupplier,
  supplierKeyOf,
  supplierKeysOf,
  type EarlierNumber,
  type SameNumberInvoice,
  type SupplierOfLine,
} from "../lib/supplierInvoices";
import { masterJobRef } from "../lib/masterJobSplit";
import { supplierInvoicesLock } from "./billingCurrencyLock.repository";
import { NOT_REPLACED } from "./replacedEstimate";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Which lines a sync looks at: a few shipments' or master jobs' after a write, or the whole company's. */
export type SyncScope = { shipmentIds: string[] } | { masterJobIds: string[] } | { all: true };

/** Who and what made the invoices a sync creates. */
export interface SyncOrigin {
  source: SupplierInvoiceSource;
  userId?: string | null;
  userEmail?: string;
  /** The lines went with their deleted job: an invoice left with none goes, whatever its approval was. */
  jobDeleted?: boolean;
}

export interface EventInput {
  action: SupplierInvoiceAction;
  fromStatus?: string;
  toStatus?: string;
  byUserId?: string | null;
  by?: string;
  reason?: string;
  payload?: Record<string, unknown>;
}

// Lines entered on a job (Trucking's rows and a master job's shares have their invoices elsewhere).
const ENTERED_HERE = [isNull(c.sourceTruckingRef), isNull(c.sourceMasterJobRef)];
// What still waits for a supplier's invoice (the Expected tab, what to accrue at month-end): the lines
// entered on a job and Trucking's haulier rows - its haulier invoice is entered in Trucking, but until
// then the cost is as much to accrue as any other (Owl Council 3, F1 · M6). A master job's share is
// accrued on the master job.
const AWAITING_INVOICE = [isNull(c.sourceMasterJobRef)];
// A cost waiting for its invoice on Accounts Payable's Expected tab: an estimate with no real cost and no number, or a
// real cost typed without the invoice's number (else it would be on neither list). Not one noted paid, nor ticked
// Received before that day was kept (it may have been paid already), nor a real cost Trucking has the invoice of, nor a
// quote's estimate the master job has brought at its real cost.
const roundedOf = (amount: SQL | typeof c.estAmount, qty: SQL | typeof c.estQty) => sql`round(${amount} * coalesce(${qty}, 1), 2)`;
const JOB_EXPECTED = and(
  sql`btrim(${c.invoiceNumber}) = ''`,
  NOT_REPLACED,
  or(
    and(isNull(c.realAmount), isNotNull(c.estAmount), sql`${roundedOf(c.estAmount, c.estQty)} <> 0`),
    and(isNull(c.sourceTruckingRef), isNull(c.paidOn), or(eq(c.received, false), isNotNull(c.receivedAt)), sql`${roundedOf(sql`${c.realAmount}`, sql`${c.realQty}`)} <> 0`),
  ),
);
// Whether an invoice waiting for approval was approved and no manager has decided since: only a change of its lines
// undid the approval. Its latest decision then is still that approval, or the line change that undid it. Such an
// invoice does not go with its last line (owner's decision, 23 Dec 2026).
const DECISIONS = ["approved", "approval_taken_back", "refused", "paid", "payment_taken_back", "line_changed"] as const;
const UNDONE_BY_LINES: readonly SupplierInvoiceAction[] = ["approved", "line_changed"];

// A master job's line waiting for its invoice. Co-Loading's month-end list takes these off what it accrues of a
// sailing's box (shipments lib/coLoadingBooked `onExpected`): change one with the other, or a cost is accrued twice or never.
const MASTER_EXPECTED = and(
  sql`btrim(${m.invoiceNumber}) = ''`,
  sql`(CASE WHEN ${m.realAmount} IS NULL THEN ${roundedOf(sql`${m.estAmount}`, sql`${m.estQty}`)} ELSE ${roundedOf(sql`${m.realAmount}`, sql`${m.realQty}`)} END) <> 0`,
);

/** What is expected on one job (or master job) in one currency: every such line, not only those listed. */
export interface ExpectedGroup {
  ownerId: string;
  currency: string;
  fromTrucking: boolean;
  amount: string;
  lines: number;
}

const hasTotals = (h: Pick<SupplierInvoiceRecord, "totalNet" | "vatAmount" | "totalGross">) => h.totalNet !== null || h.vatAmount !== null || h.totalGross !== null;
const LIVE = (companyId: string) => and(eq(t.companyId, companyId), isNull(t.deletedAt));

/** A payment noted on Accounts Payable, as its job lines take it. */
export interface LinePayment {
  paidOn: string;
  paidAt: Date;
  paidByUserId: string;
  paidBy: string;
}

/** The payment taken back, as it was on the invoice. */
export interface PaymentTakenBack {
  paidOn: string;
  paidAt: Date | null;
  /** Taken as paid from its lines, all paid before Accounts Payable existed (no manager noted it) */
  fromLines: boolean;
}

interface SyncLine {
  id: string;
  invoiceNumber: string;
  vendor: string;
  supplierCustomerId: string | null;
  haulierId: string | null;
  supplierInvoiceId: string | null;
  currency: string;
  receivedAt: Date | null;
  realAmount: string | null;
  description: string;
  postedFromLines: boolean;
  /** The job, or master job, it is on */
  ownerId: string;
  /** A master job's line: its master job */
  masterJobId?: string;
}

/** A live line, on a job or a master job, that names an invoice number. */
export interface NumberedLine {
  shipmentId: string | null;
  masterJobId: string | null;
  category: string;
  vendor: string;
  /** The supplier it links, or the one its invoice was linked to */
  supplierCustomerId: string | null;
  realAmount: string | null;
  description: string;
  postedFromLines: boolean;
}

class SupplierInvoiceRepository {
  /**
   * Keeps lines and their invoices in step: every live line with an invoice number points to the invoice of its
   * supplier and number (created when there is none yet), a line without a number to none. Under one lock per
   * company, so two posts of one invoice make one record; the unique key holds it too. An invoice left with no
   * line that was never decided nor paid goes (a number typed and taken back), and comes back with what it held when
   * its line does. The number or the supplier corrected on its only line moves the record with it, so its totals, dates,
   * file, history and claims stay. A credit note with its invoice's
   * number is a record of its own (lib/supplierInvoices recordNumberKey), and a line on one of the two stays on it.
   * Answers the invoices it touched, and those a line came to (an approved one goes back to be approved again: services/supplierInvoice).
   */
  async sync(companyId: string, scope: SyncScope, origin: SyncOrigin): Promise<{ touched: string[]; gained: string[] }> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice:${companyId}`}))`);
      await this.markCreditNotes(tx, companyId);
      const costScope =
        "shipmentIds" in scope ? (scope.shipmentIds.length ? inArray(c.shipmentId, scope.shipmentIds) : sql`false`) : "all" in scope ? undefined : sql`false`;
      const masterScope =
        "masterJobIds" in scope ? (scope.masterJobIds.length ? inArray(m.masterJobId, scope.masterJobIds) : sql`false`) : "all" in scope ? undefined : sql`false`;
      const numbered = (num: typeof c.invoiceNumber | typeof m.invoiceNumber, link: typeof c.supplierInvoiceId | typeof m.supplierInvoiceId) =>
        or(sql`btrim(${num}) <> ''`, isNotNull(link));
      const touched = new Set<string>();
      const gained = new Set<string>();
      const created = new Set<string>();
      const now = new Date();
      // A deleted line leaves its invoice (a restored one is matched again): so an invoice whose only line went is
      // seen below, and goes while it was never decided nor paid.
      const deletedCost = await tx
        .select({ id: c.id, invoiceId: c.supplierInvoiceId })
        .from(c)
        .where(and(eq(c.companyId, companyId), isNotNull(c.deletedAt), isNotNull(c.supplierInvoiceId), costScope));
      const deletedMaster = await tx
        .select({ id: m.id, invoiceId: m.supplierInvoiceId })
        .from(m)
        .where(and(eq(m.companyId, companyId), isNotNull(m.deletedAt), isNotNull(m.supplierInvoiceId), masterScope));
      if (deletedCost.length) await tx.update(c).set({ supplierInvoiceId: null }).where(inArray(c.id, deletedCost.map((l) => l.id)));
      if (deletedMaster.length) await tx.update(m).set({ supplierInvoiceId: null }).where(inArray(m.id, deletedMaster.map((l) => l.id)));
      for (const l of [...deletedCost, ...deletedMaster]) if (l.invoiceId) touched.add(l.invoiceId);
      const costLines: SyncLine[] = await tx
        .select({
          id: c.id,
          invoiceNumber: c.invoiceNumber,
          vendor: c.vendor,
          supplierCustomerId: c.supplierCustomerId,
          haulierId: c.haulierId,
          supplierInvoiceId: c.supplierInvoiceId,
          currency: c.realCurrency,
          receivedAt: c.receivedAt,
          realAmount: c.realAmount,
          description: c.description,
          postedFromLines: c.postedFromLines,
          ownerId: c.shipmentId,
        })
        .from(c)
        .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), ...ENTERED_HERE, numbered(c.invoiceNumber, c.supplierInvoiceId), costScope));
      const masterLines: SyncLine[] = (
        await tx
          .select({ id: m.id, masterJobId: m.masterJobId, invoiceNumber: m.invoiceNumber, vendor: m.vendor, supplierCustomerId: m.supplierCustomerId, supplierInvoiceId: m.supplierInvoiceId, currency: m.realCurrency, realAmount: m.realAmount, description: m.description })
          .from(m)
          .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), numbered(m.invoiceNumber, m.supplierInvoiceId), masterScope))
      ).map((l) => ({ ...l, ownerId: l.masterJobId, haulierId: null, receivedAt: null, postedFromLines: false }));

      // The live invoices those lines could belong to, by supplier and number, and the credit notes (few: all of them).
      const keys = [...costLines, ...masterLines].filter((l) => invoiceNumberKey(l.invoiceNumber)).map((l) => invoiceNumberKey(l.invoiceNumber));
      const existing = keys.length
        ? await tx
            .select()
            .from(t)
            .where(and(LIVE(companyId), ne(t.status, "refused"), or(inArray(t.numberKey, [...new Set(keys)]), eq(t.kind, "credit_note"))))
        : [];
      const byKey = new Map(existing.map((h) => [`${h.supplierKey}|${h.numberKey}`, h]));
      // A master job's line that names its supplier by text only: once its invoice is linked to a supplier it keeps
      // that invoice while the number is the same, instead of being matched again by the text. A job's line stays on
      // its record too while its supplier and number are the same: that is what tells an invoice from its credit note.
      const linkedIds = [...new Set([...costLines, ...masterLines].map((l) => l.supplierInvoiceId).filter((id): id is string => !!id))];
      const linkedById = new Map(
        [...existing, ...(linkedIds.length ? await tx.select().from(t).where(and(LIVE(companyId), ne(t.status, "refused"), inArray(t.id, linkedIds))) : [])].map((h) => [h.id, h]),
      );
      // …and a new line of the same master job, supplier text and number joins that linked invoice too (a minus the
      // credit note's).
      const onMasterJobs = await this.withEarlierVendors(tx, companyId, masterLines.map((l) => ({ masterJobId: l.masterJobId ?? "", vendor: l.vendor, invoiceNumber: l.invoiceNumber, supplierInvoiceId: l.supplierInvoiceId })));
      const masterSiblings = linkedMasterSiblings(onMasterJobs, linkedById);
      const creditSiblings = linkedMasterSiblings(onMasterJobs, linkedById, "credit_note");
      // A line naming nobody is told by its job - but a record of no name that has a line on that job already is its
      // invoice: one from before jobs told such lines apart, or a document read onto several jobs.
      const namelessOn = await this.namelessRecordsOn(tx, companyId, existing);
      const keysFor = (line: SyncLine, numberKey: string) => {
        const own = recordSupplierKey(line, (key) => byKey.get(`${key}|${numberKey}`)?.vendor);
        if (!own.startsWith("n:?") || byKey.has(`${own}|${numberKey}`)) return { numberKey, supplierKey: own };
        const shared = namelessOn.get(`${line.ownerId}|${numberKey}`);
        return { numberKey, supplierKey: shared !== undefined && byKey.has(`${shared}|${numberKey}`) ? shared : own };
      };
      /** The record a line belongs to by its supplier, number and kind. */
      const placeOf = (line: SyncLine): { kind: SupplierInvoiceKind; supplierKey: string; numberKey: string } => {
        const base = invoiceNumberKey(line.invoiceNumber);
        const creditKey = recordNumberKey(base, "credit_note");
        const credit = keysFor(line, creditKey);
        const wasOnCreditNote = !!line.supplierInvoiceId && linkedById.get(line.supplierInvoiceId)?.kind === "credit_note";
        return joinsCreditNote(line, byKey.has(`${credit.supplierKey}|${creditKey}`), wasOnCreditNote) ? { kind: "credit_note", ...credit } : { kind: "invoice", ...keysFor(line, base) };
      };
      // One document read onto several jobs with no supplier's name is one invoice, though a nameless line is told by its job.
      const namelessRead = new Map<string, SupplierInvoiceRecord>();
      const headerFor = async (line: SyncLine, source: SupplierInvoiceSource): Promise<SupplierInvoiceRecord> => {
        const { kind, supplierKey, numberKey } = placeOf(line);
        const key = `${supplierKey}|${numberKey}`;
        const nameless = source === "reading" && supplierKey.startsWith("n:?");
        const found = (nameless ? namelessRead.get(numberKey) : undefined) ?? byKey.get(key);
        if (found) return found;
        // Taken off the jobs and now back (Undo of a deleted line, a number typed again): the same record, with what it held.
        const back = source === "reading" ? null : await this.revive(tx, companyId, supplierKey, numberKey, line, source, origin);
        if (back) {
          created.add(back.id);
          byKey.set(key, back);
          return back;
        }
        const values: NewSupplierInvoiceRecord = {
          companyId,
          supplierKey,
          supplierCustomerId: line.supplierCustomerId,
          haulierId: line.haulierId,
          vendor: line.vendor.trim(),
          invoiceNumber: line.invoiceNumber.trim(),
          numberKey,
          kind,
          currency: line.currency,
          receivedAt: line.receivedAt,
          source,
          enteredByUserId: source === "backfill" ? null : (origin.userId ?? null),
          enteredBy: source === "backfill" ? "" : (origin.userEmail ?? ""),
        };
        const [made] = await tx.insert(t).values(values).onConflictDoNothing().returning();
        const header =
          made ??
          (await tx
            .select()
            .from(t)
            .where(and(LIVE(companyId), ne(t.status, "refused"), eq(t.supplierKey, supplierKey), eq(t.numberKey, numberKey)))
            .limit(1))[0]!;
        if (made) created.add(made.id);
        if (made) await this.addEvent(tx, companyId, made.id, { action: "booked", toStatus: "booked", byUserId: values.enteredByUserId, by: values.enteredBy, payload: { source, ...(line.supplierInvoiceId ? { movedFrom: line.supplierInvoiceId } : {}) } });
        byKey.set(key, header);
        if (nameless) namelessRead.set(numberKey, header);
        return header;
      };

      // Where the lines of an invoice went (leftFor), for one left with none.
      const leftFor = new Map<string, Set<string>>();
      /**
       * The number or the supplier put right on the only line of an invoice waiting for approval: the record is that
       * invoice still, so it takes the new one with all it holds - unless the supplier has an invoice of that number
       * already, or another document was posted over the line (reading). Entered then by who put it right, as a new
       * record would be (four eyes): naming another invoice and approving it alone is not for one person. Answers whether it moved.
       */
      const moveRecord = async (table: "cost" | "master", kept: SupplierInvoiceRecord, line: SyncLine, sameSupplier: boolean): Promise<boolean> => {
        if (origin.source === "reading" || kept.status !== "booked" || kept.paidOn) return false;
        const place = placeOf(line);
        // A master job's line with a typed supplier: the invoice keeps the one it was linked to.
        const linked = table === "master" && !line.supplierCustomerId && !kept.supplierKey.startsWith("n:");
        if (!linked && byKey.has(`${place.supplierKey}|${place.numberKey}`)) return false;
        const own = keysFor(line, recordNumberKey(invoiceNumberKey(line.invoiceNumber), kept.kind));
        // One a manager approved, waiting again only for a line change, keeps its number until a manager decides (decision 6).
        if (own.numberKey !== kept.numberKey && (await this.approvalUndone(companyId, kept.id, tx))) return false;
        const supplierKey = linked ? kept.supplierKey : own.supplierKey;
        if (byKey.has(`${supplierKey}|${own.numberKey}`) || (await this.otherLines(companyId, kept.id, line.id, tx))) return false;
        const invoiceNumber = line.invoiceNumber.trim();
        const vendor = linked ? kept.vendor : line.vendor.trim();
        const [moved] = await tx
          .update(t)
          .set({
            supplierKey,
            numberKey: own.numberKey,
            invoiceNumber,
            ...(linked ? {} : { supplierCustomerId: line.supplierCustomerId, haulierId: line.haulierId, vendor }),
            ...(origin.source !== "backfill" && origin.userId ? { enteredByUserId: origin.userId, enteredBy: origin.userEmail ?? "" } : {}),
            version: sql`${t.version} + 1`,
            updatedAt: now,
          })
          .where(eq(t.id, kept.id))
          .returning();
        await this.addEvent(tx, companyId, kept.id, {
          action: "details_changed",
          fromStatus: kept.status,
          toStatus: kept.status,
          byUserId: origin.source === "backfill" ? null : (origin.userId ?? null),
          by: origin.source === "backfill" ? "" : (origin.userEmail ?? ""),
          payload: {
            ...(kept.invoiceNumber !== invoiceNumber ? { invoiceNumber: { from: kept.invoiceNumber, to: invoiceNumber } } : {}),
            ...(sameSupplier ? {} : { supplier: { from: kept.vendor, to: vendor } }),
          },
        });
        byKey.delete(`${kept.supplierKey}|${kept.numberKey}`);
        byKey.set(`${supplierKey}|${own.numberKey}`, moved!);
        linkedById.set(kept.id, moved!);
        touched.add(kept.id);
        return true;
      };
      const link = async (table: "cost" | "master", line: SyncLine) => {
        const numbered = !!invoiceNumberKey(line.invoiceNumber);
        const kept = line.supplierInvoiceId ? linkedById.get(line.supplierInvoiceId) : undefined;
        // A decided invoice keeps its lines while its supplier's name is the same, whatever legal form each is typed with.
        // A master job's line that names its supplier by text only stays on an invoice linked to a supplier, and on a
        // decided one, whatever the text says; on one known by the name only, a name put right moves the record.
        const masterStays = table === "master" && !line.supplierCustomerId && !!kept && (!kept.supplierKey.startsWith("n:") || kept.status !== "booked" || !!kept.paidOn);
        const sameSupplier = masterStays || (!!kept && (staysWithSupplier(kept, line) || (kept.status !== "booked" && kept.supplierKey === supplierKeyOf(line))));
        const sameNumber = !!kept && baseNumberKey(kept.numberKey) === invoiceNumberKey(line.invoiceNumber);
        if (kept && numbered && sameSupplier && sameNumber) return;
        const siblingKey = table === "master" && numbered && line.masterJobId && !line.supplierCustomerId ? masterSiblingKey({ ...line, masterJobId: line.masterJobId }) : "";
        const sibling = (Number(line.realAmount ?? 0) < 0 ? creditSiblings.get(siblingKey) : undefined) ?? masterSiblings.get(siblingKey);
        if (kept && numbered && !sibling && (sameSupplier || sameNumber || table === "master") && (await moveRecord(table, kept, line, sameSupplier))) return;
        const header = numbered ? (sibling ?? (await headerFor(line, table === "master" ? "master_job" : origin.source))) : null;
        const want = header?.id ?? null;
        if (line.supplierInvoiceId === want) return;
        if (line.supplierInvoiceId) touched.add(line.supplierInvoiceId);
        if (kept && want && origin.source !== "reading") leftFor.set(kept.id, (leftFor.get(kept.id) ?? new Set()).add(want));
        if (want) {
          touched.add(want);
          gained.add(want);
        }
        if (table === "cost") await tx.update(c).set({ supplierInvoiceId: want, updatedAt: now }).where(eq(c.id, line.id));
        else await tx.update(m).set({ supplierInvoiceId: want, updatedAt: now }).where(eq(m.id, line.id));
      };
      for (const line of costLines) await link("cost", line);
      for (const line of masterLines) await link("master", line);

      for (const [from, targets] of leftFor) if (targets.size === 1) await this.absorb(tx, companyId, linkedById.get(from)!, [...targets][0]!, origin);

      // One a manager approved, waiting again only for a line change, stays with no line until a manager decides.
      const mayGo = origin.jobDeleted
        ? sql``
        : sql`AND coalesce((SELECT e.action FROM supplier_invoice_event e
              WHERE e.company_id = h.company_id AND e.invoice_id = h.id AND e.action IN (${sql.join(DECISIONS.map((a) => sql`${a}::text`), sql`, `)})
              ORDER BY e.created_at DESC LIMIT 1), '') NOT IN (${sql.join(UNDONE_BY_LINES.map((a) => sql`${a}::text`), sql`, `)})`;
      const ids = [...touched];
      const inIds = (list: string[]) => sql`(${sql.join(list.map((id) => sql`${id}::uuid`), sql`, `)})`;
      // An invoice gathered from lines that were all paid before Accounts Payable existed stays paid (D11): it is
      // taken as approved and paid on its lines' last day, so it is neither approved nor paid again. Only with every
      // line's amount in: a line paid with no real cost paid nothing anyone knows of, so its invoice is booked to wait
      // for its amount, and is approved and paid on Accounts Payable as any other (User Council A1) - this runs on
      // every cost write, for a number typed on a line paid on the job before it had one, not only for the backfill.
      const fresh = [...created];
      if (fresh.length) {
        const paid = (await tx.execute(sql`
          UPDATE supplier_invoice h
             SET status = 'approved', paid_on = s.paid_on, paid_at = s.paid_at, paid_by = coalesce(s.paid_by, ''),
                 decision_reason = 'Paid before Accounts Payable existed', version = h.version + 1, updated_at = now()
          FROM (SELECT supplier_invoice_id AS id, max(paid_on) AS paid_on, max(paid_at) AS paid_at, max(paid_by) AS paid_by,
                       bool_and(paid_on IS NOT NULL) AS all_paid, bool_and(real_amount IS NOT NULL) AS all_priced
                FROM invoice_cost WHERE deleted_at IS NULL AND supplier_invoice_id IN ${inIds(fresh)}
                GROUP BY supplier_invoice_id) s
          WHERE h.id = s.id AND s.all_paid AND s.all_priced AND h.status = 'booked'
          RETURNING h.id, h.paid_on`)) as unknown as { rows?: { id: string; paid_on: string }[] } | { id: string; paid_on: string }[];
        const rows = Array.isArray(paid) ? paid : (paid.rows ?? []);
        for (const row of rows) {
          await this.addEvent(tx, companyId, row.id, { action: "paid", fromStatus: "booked", toStatus: "approved", reason: "Paid before Accounts Payable existed", payload: { paidOn: row.paid_on } });
        }
      }
      // Lines came to or left an invoice waiting for approval: who has it open sees another amount, and looks again before approving.
      const changedOnes = ids.filter((id) => !created.has(id));
      if (changedOnes.length) {
        await tx.update(t).set({ version: sql`${t.version} + 1`, updatedAt: now }).where(and(LIVE(companyId), eq(t.status, "booked"), inArray(t.id, changedOnes)));
      }
      await this.followLines(tx, companyId, "all" in scope ? null : [...new Set([...ids, ...linkedIds])]);
      if (ids.length) {
        // Booked when its first line was: the earliest Received stamp of its lines.
        await tx.execute(sql`
          UPDATE supplier_invoice h SET received_at = s.first, updated_at = now()
          FROM (SELECT supplier_invoice_id AS id, min(received_at) AS first FROM invoice_cost
                WHERE deleted_at IS NULL AND supplier_invoice_id IN ${sql`(${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`}
                GROUP BY supplier_invoice_id) s
          WHERE h.id = s.id AND h.received_at IS NULL AND s.first IS NOT NULL`);
        // An invoice no line points to any more, never decided nor paid, was a number taken back: it goes.
        await tx.execute(sql`
          UPDATE supplier_invoice h SET deleted_at = now(), updated_at = now()
          WHERE h.id IN ${sql`(${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`}
            AND h.deleted_at IS NULL AND h.status = 'booked' AND h.paid_on IS NULL ${mayGo}
            AND NOT EXISTS (SELECT 1 FROM invoice_cost l WHERE l.supplier_invoice_id = h.id AND l.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM master_job_cost l WHERE l.supplier_invoice_id = h.id AND l.deleted_at IS NULL)`);
      }
      if ("all" in scope) {
        // The whole company: any invoice left with no line, never decided nor paid, goes too.
        await tx.execute(sql`
          UPDATE supplier_invoice h SET deleted_at = now(), updated_at = now()
          WHERE h.company_id = ${companyId}::uuid AND h.deleted_at IS NULL AND h.status = 'booked' AND h.paid_on IS NULL ${mayGo}
            AND NOT EXISTS (SELECT 1 FROM invoice_cost l WHERE l.supplier_invoice_id = h.id AND l.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM master_job_cost l WHERE l.supplier_invoice_id = h.id AND l.deleted_at IS NULL)`);
      }
      return { touched: ids, gained: [...gained] };
    });
  }

  /** The supplier keys of these records that name nobody, by "<job or master job>|<number key>" of each live line on them. */
  private async namelessRecordsOn(reader: Tx | typeof db, companyId: string, records: readonly Pick<SupplierInvoiceRecord, "id" | "supplierKey" | "numberKey">[]): Promise<Map<string, string>> {
    const nameless = new Map(records.filter((h) => h.supplierKey === "n:" || h.supplierKey.startsWith("n:?")).map((h) => [h.id, h]));
    if (!nameless.size) return new Map();
    const ids = [...nameless.keys()];
    const onJobs = await reader.select({ ownerId: c.shipmentId, invoiceId: c.supplierInvoiceId }).from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt), inArray(c.supplierInvoiceId, ids)));
    const onMasters = await reader.select({ ownerId: m.masterJobId, invoiceId: m.supplierInvoiceId }).from(m).where(and(eq(m.companyId, companyId), isNull(m.deletedAt), inArray(m.supplierInvoiceId, ids)));
    return new Map(
      [...onJobs, ...onMasters].map((l) => {
        const h = nameless.get(l.invoiceId!)!;
        return [`${l.ownerId}|${h.numberKey}`, h.supplierKey];
      }),
    );
  }

  /**
   * An invoice that went when its last line did, never decided, paid or merged into another: brought back as it was,
   * entered by whoever wrote the line now (four eyes). Null when there is none.
   */
  private async revive(tx: Tx, companyId: string, supplierKey: string, numberKey: string, line: SyncLine, source: SupplierInvoiceSource, origin: SyncOrigin): Promise<SupplierInvoiceRecord | null> {
    const [gone] = await tx
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          isNotNull(t.deletedAt),
          eq(t.status, "booked"),
          isNull(t.paidOn),
          eq(t.supplierKey, supplierKey),
          eq(t.numberKey, numberKey),
          sql`NOT EXISTS (SELECT 1 FROM supplier_invoice_event e WHERE e.company_id = ${companyId}::uuid AND e.payload->>'mergedFrom' = ${t.id}::text)`,
        ),
      )
      .orderBy(desc(t.updatedAt))
      .limit(1);
    if (!gone) return null;
    const entered = source === "backfill" ? {} : { enteredByUserId: origin.userId ?? null, enteredBy: origin.userEmail ?? "" };
    const [back] = await tx
      .update(t)
      .set({ deletedAt: null, invoiceNumber: line.invoiceNumber.trim(), receivedAt: line.receivedAt, ...entered, version: sql`${t.version} + 1`, updatedAt: new Date() })
      .where(eq(t.id, gone.id))
      .returning();
    await this.addEvent(tx, companyId, gone.id, { action: "booked", toStatus: "booked", byUserId: entered.enteredByUserId ?? null, by: entered.enteredBy ?? "", payload: { source, again: true } });
    return back!;
  }

  /**
   * An invoice whose lines all went to another one: the other says so, and a claim on the first holds the second
   * (successorsOf). One made for those very lines (their number corrected one by one) takes the dates, totals and file too.
   */
  private async absorb(tx: Tx, companyId: string, from: SupplierInvoiceRecord, intoId: string, origin: SyncOrigin): Promise<void> {
    if (from.status !== "booked" || from.paidOn || from.id === intoId || (await this.otherLines(companyId, from.id, null, tx)) || (await this.approvalUndone(companyId, from.id, tx))) return;
    const [into] = await tx.select().from(t).where(and(LIVE(companyId), eq(t.id, intoId))).limit(1);
    if (!into) return;
    const [madeForThem] = await tx
      .select({ id: ev.id })
      .from(ev)
      .where(and(eq(ev.companyId, companyId), eq(ev.invoiceId, intoId), sql`${ev.payload}->>'movedFrom' = ${from.id}`))
      .limit(1);
    if (madeForThem) await tx.update(t).set(this.detailsOnto(from, into)).where(eq(t.id, intoId));
    await this.addEvent(tx, companyId, intoId, {
      action: "details_changed",
      fromStatus: into.status,
      toStatus: into.status,
      byUserId: origin.userId ?? null,
      by: origin.userEmail ?? "",
      payload: { mergedFrom: from.id, ...(madeForThem ? await this.typedTotalsOnto(tx, companyId, from, into) : {}) },
    });
  }

  /** What an invoice merged into another gives it where it holds nothing itself. */
  private detailsOnto(from: SupplierInvoiceRecord, into: SupplierInvoiceRecord) {
    return {
      issueDate: into.issueDate ?? from.issueDate,
      dueDate: into.dueDate ?? from.dueDate,
      // The file with the shipment that keeps it, never one of each.
      ...(into.documentAttachmentId ? {} : { documentShipmentId: from.documentShipmentId, documentAttachmentId: from.documentAttachmentId, documentName: from.documentName }),
      // The totals come over together, or a full amount to pay typed on this one would be lost with it.
      ...(!hasTotals(into) && hasTotals(from) ? { totalNet: from.totalNet, vatAmount: from.vatAmount, totalGross: from.totalGross, currency: from.currency } : {}),
    };
  }

  /** The totals an invoice takes over with a merge that were typed by hand there, as its own history names them. */
  private async typedTotalsOnto(tx: Tx, companyId: string, from: SupplierInvoiceRecord, into: SupplierInvoiceRecord): Promise<Record<string, unknown>> {
    if (hasTotals(into) || !hasTotals(from)) return {};
    const events = await tx.select({ payload: ev.payload }).from(ev).where(and(eq(ev.companyId, companyId), eq(ev.invoiceId, from.id), eq(ev.action, "details_changed")));
    const keys = (["totalNet", "vatAmount", "totalGross"] as const).filter((k) => from[k] !== null && events.some((e) => k in e.payload));
    return Object.fromEntries(keys.map((k) => [k, { from: null, to: from[k] }]));
  }

  /**
   * An unpaid invoice's number as its lines all write it now ("FP074AB" for "FP074 ab"), and its currency as theirs
   * while no total of the document is known and nobody typed one: a total typed later is then in the right currency.
   * `ids` null: the whole company's.
   */
  private async followLines(tx: Tx, companyId: string, ids: string[] | null): Promise<void> {
    if (ids && !ids.length) return;
    const which = (col: SQL) => (ids ? sql`AND ${col} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``);
    const linesOf = sql`
      SELECT supplier_invoice_id AS id, btrim(invoice_number) AS number, CASE WHEN real_amount IS NULL THEN NULL ELSE real_currency END AS currency
        FROM invoice_cost WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL AND supplier_invoice_id IS NOT NULL ${which(sql`supplier_invoice_id`)}
      UNION ALL
      SELECT supplier_invoice_id, btrim(invoice_number), CASE WHEN real_amount IS NULL THEN NULL ELSE real_currency END
        FROM master_job_cost WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL AND supplier_invoice_id IS NOT NULL ${which(sql`supplier_invoice_id`)}`;
    const open = sql`h.company_id = ${companyId}::uuid AND h.deleted_at IS NULL AND h.status <> 'refused' AND h.paid_on IS NULL`;
    const suffix = recordNumberKey("X", "credit_note").slice(1);
    await tx.execute(sql`
      UPDATE supplier_invoice h SET invoice_number = s.number, updated_at = now()
        FROM (SELECT id, min(number) AS number FROM (${linesOf}) l GROUP BY id HAVING count(DISTINCT number) = 1) s
       WHERE h.id = s.id AND ${open} AND h.invoice_number <> s.number
         AND h.number_key IN (upper(regexp_replace(s.number, '[[:space:]]+', '', 'g')), upper(regexp_replace(s.number, '[[:space:]]+', '', 'g')) || ${suffix}::text)`);
    await tx.execute(sql`
      UPDATE supplier_invoice h SET currency = s.currency, updated_at = now()
        FROM (SELECT id, min(currency) AS currency FROM (${linesOf}) l GROUP BY id HAVING count(DISTINCT currency) = 1) s
       WHERE h.id = s.id AND ${open} AND h.currency <> s.currency
         AND h.total_net IS NULL AND h.vat_amount IS NULL AND h.total_gross IS NULL
         AND NOT EXISTS (SELECT 1 FROM supplier_invoice_event e WHERE e.invoice_id = h.id AND e.action = 'details_changed' AND e.payload->'currency' IS NOT NULL)`);
  }

  /** Whether the invoice has another live line than this one (null: any at all), on a job or a master job. */
  async otherLines(companyId: string, invoiceId: string, lineId: string | null, reader: Tx | typeof db = db): Promise<boolean> {
    const [onJob] = await reader
      .select({ id: c.id })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), eq(c.supplierInvoiceId, invoiceId), lineId ? ne(c.id, lineId) : undefined))
      .limit(1);
    if (onJob) return true;
    const [onMaster] = await reader
      .select({ id: m.id })
      .from(m)
      .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), eq(m.supplierInvoiceId, invoiceId), lineId ? ne(m.id, lineId) : undefined))
      .limit(1);
    return !!onMaster;
  }

  /** Whether this invoice, waiting for approval, was approved and only a change of its lines undid that: no manager has decided since. */
  async approvalUndone(companyId: string, invoiceId: string, reader: Tx | typeof db = db): Promise<boolean> {
    const [last] = await reader
      .select({ action: ev.action })
      .from(ev)
      .where(and(eq(ev.companyId, companyId), eq(ev.invoiceId, invoiceId), inArray(ev.action, [...DECISIONS])))
      .orderBy(desc(ev.createdAt))
      .limit(1);
    return !!last && UNDONE_BY_LINES.includes(last.action);
  }

  /**
   * The numbers these invoices had before: corrected on their lines, or of a record merged into them (its own earlier
   * ones too), as their history says, each with the moment it stopped being theirs.
   */
  async earlierNumbers(companyId: string, ids: string[]): Promise<Map<string, EarlierNumber[]>> {
    const out = new Map<string, EarlierNumber[]>();
    // The invoices asked for that each record of this round belongs to.
    let open = new Map(ids.map((id) => [id, new Set([id])]));
    // Each round follows one merge, as successorsOf does.
    for (let round = 0; open.size && round < 5; round++) {
      const rows = await db
        .select({ invoiceId: ev.invoiceId, at: ev.createdAt, from: sql<string | null>`${ev.payload}->'invoiceNumber'->>'from'`, merged: sql<string | null>`${ev.payload}->>'mergedFrom'`, mergedNumber: t.invoiceNumber })
        .from(ev)
        .leftJoin(t, and(eq(t.companyId, ev.companyId), sql`${t.id}::text = ${ev.payload}->>'mergedFrom'`))
        .where(and(eq(ev.companyId, companyId), inArray(ev.invoiceId, [...open.keys()]), eq(ev.action, "details_changed"), sql`(${ev.payload}->'invoiceNumber' IS NOT NULL OR ${ev.payload}->>'mergedFrom' IS NOT NULL)`));
      const next = new Map<string, Set<string>>();
      for (const r of rows) {
        for (const id of open.get(r.invoiceId)!) {
          for (const number of [r.from, r.mergedNumber]) if (number?.trim()) out.set(id, [...(out.get(id) ?? []), { number: number.trim(), until: r.at.toISOString() }]);
          if (r.merged) next.set(r.merged, (next.get(r.merged) ?? new Set()).add(id));
        }
      }
      open = next;
    }
    return out;
  }

  /**
   * What an invoice waiting for approval bills is about to change: its version goes up, so a manager who has it open
   * looks at it again before approving. False when it is no longer waiting (approved meanwhile, or gone). `outer`: the
   * line's write it belongs to, which then holds the invoice's row to its end - under the lock sync takes, as decide.
   */
  async touchBooked(companyId: string, id: string, outer?: Tx): Promise<boolean> {
    if (outer) await supplierInvoicesLock(outer, companyId);
    const rows = await (outer ?? db)
      .update(t)
      .set({ version: sql`${t.version} + 1`, updatedAt: new Date() })
      .where(and(LIVE(companyId), eq(t.id, id), eq(t.status, "booked")))
      .returning({ id: t.id });
    return rows.length > 0;
  }

  /** The live invoices, not refused, that have one of these numbers (their keys): one invoice booked twice shows by it. */
  async withNumbers(companyId: string, numberKeys: string[]): Promise<(SameNumberInvoice & { numberKey: string })[]> {
    const keys = [...new Set(numberKeys)];
    if (!keys.length) return [];
    return db
      .select({ id: t.id, supplierKey: t.supplierKey, vendor: t.vendor, numberKey: t.numberKey })
      .from(t)
      .where(and(LIVE(companyId), ne(t.status, "refused"), inArray(t.numberKey, keys)));
  }

  /** The invoice each of these gone ones was merged into, by the gone one's id (a merge of a merge followed to the end). */
  async successorsOf(companyId: string, ids: string[]): Promise<Map<string, string>> {
    const out = new Map(ids.map((id) => [id, id]));
    let open = [...new Set(ids)];
    // Each round follows one merge; a handful is more than any invoice goes through.
    for (let round = 0; open.length && round < 5; round++) {
      const rows = await db
        .select({ from: sql<string>`${ev.payload}->>'mergedFrom'`, into: ev.invoiceId })
        .from(ev)
        .where(and(eq(ev.companyId, companyId), inArray(sql`${ev.payload}->>'mergedFrom'`, open)))
        .orderBy(ev.createdAt);
      const next = new Map(rows.map((r) => [r.from, r.into]));
      for (const [id, at] of out) if (next.has(at)) out.set(id, next.get(at)!);
      open = [...new Set(next.values())];
    }
    return new Map([...out].filter(([id, into]) => id !== into));
  }

  /**
   * Credit notes kept under their plain number, from before a credit note had a key of its own: marked as one, so the
   * invoice of the same number gets its own record. Once done it finds none.
   */
  private async markCreditNotes(tx: Tx, companyId: string): Promise<void> {
    const marked = recordNumberKey("X", "credit_note").slice(1);
    await tx.execute(sql`
      UPDATE supplier_invoice h SET number_key = h.number_key || ${marked}::text, updated_at = now()
       WHERE h.company_id = ${companyId}::uuid AND h.deleted_at IS NULL AND h.kind = 'credit_note' AND h.number_key NOT LIKE ${`%${marked}`}
         AND (h.status = 'refused' OR NOT EXISTS (
           SELECT 1 FROM supplier_invoice o
            WHERE o.company_id = h.company_id AND o.supplier_key = h.supplier_key AND o.number_key = h.number_key || ${marked}::text
              AND o.deleted_at IS NULL AND o.status <> 'refused'))`);
  }

  async addEvent(tx: Tx | typeof db, companyId: string, invoiceId: string, e: EventInput): Promise<void> {
    await tx.insert(ev).values({
      companyId,
      invoiceId,
      action: e.action,
      fromStatus: e.fromStatus ?? "",
      toStatus: e.toStatus ?? "",
      byUserId: e.byUserId ?? null,
      by: e.by ?? "",
      reason: e.reason ?? "",
      payload: e.payload ?? {},
    });
  }

  /** The live invoice, or credit note, of this supplier (its key, or a line that names it) and number (not a refused one), or null. */
  async idOf(companyId: string, supplier: string | SupplierOfLine, numberKey: string, kind: SupplierInvoiceKind = "invoice", reader: Tx | typeof db = db): Promise<string | null> {
    if (!numberKey) return null;
    const keys = typeof supplier === "string" ? [supplier] : supplierKeysOf(supplier);
    // No name and no job to tell it by ("n:", a document just read): the last one of that number without a name.
    const nameless = (typeof supplier === "string" ? supplier : supplierKeyOf(supplier)) === "n:";
    const rows = await reader
      .select({ id: t.id, supplierKey: t.supplierKey, vendor: t.vendor })
      .from(t)
      .where(and(LIVE(companyId), ne(t.status, "refused"), nameless ? or(eq(t.supplierKey, "n:"), like(t.supplierKey, "n:?%")) : inArray(t.supplierKey, keys), eq(t.kind, kind), inArray(t.numberKey, [...new Set([numberKey, recordNumberKey(numberKey, kind)])])))
      .orderBy(desc(t.updatedAt));
    if (nameless) return rows[0]?.id ?? null;
    const key = typeof supplier === "string" ? supplier : recordSupplierKey(supplier, (k) => rows.find((r) => r.supplierKey === k)?.vendor);
    const found = rows.find((r) => r.supplierKey === key)?.id;
    if (found || typeof supplier === "string" || !key.startsWith("n:?") || !supplier.ownerId) return found ?? null;
    // A record of no name that has a line on the same job: as the sync matches it.
    const others = await reader
      .select({ id: t.id, supplierKey: t.supplierKey, numberKey: t.numberKey })
      .from(t)
      .where(and(LIVE(companyId), ne(t.status, "refused"), or(eq(t.supplierKey, "n:"), like(t.supplierKey, "n:?%")), eq(t.kind, kind), eq(t.numberKey, recordNumberKey(numberKey, kind))));
    const shared = (await this.namelessRecordsOn(reader, companyId, others)).get(`${supplier.ownerId}|${recordNumberKey(numberKey, kind)}`);
    return others.find((r) => r.supplierKey === shared)?.id ?? null;
  }

  /**
   * The live invoice, linked to a supplier, that another line of this master job with this supplier text and number
   * is on (lib/supplierInvoices linkedMasterSiblings): the invoice a new such line joins.
   */
  async idOfMasterSibling(companyId: string, masterJobId: string, vendor: string, numberKey: string, kind: SupplierInvoiceKind = "invoice", reader: Tx | typeof db = db): Promise<string | null> {
    if (!numberKey || !masterJobId) return null;
    const rows = await reader
      .select({ id: t.id, numberKey: t.numberKey, supplierKey: t.supplierKey, vendor: m.vendor, invoiceNumber: m.invoiceNumber, supplierInvoiceId: m.supplierInvoiceId, masterJobId: m.masterJobId })
      .from(m)
      .innerJoin(t, eq(t.id, m.supplierInvoiceId))
      .where(and(eq(m.companyId, companyId), eq(m.masterJobId, masterJobId), isNull(m.deletedAt), LIVE(companyId), ne(t.status, "refused"), eq(t.numberKey, recordNumberKey(numberKey, kind))));
    const siblings = linkedMasterSiblings(await this.withEarlierVendors(reader, companyId, rows), new Map(rows.map((r) => [r.id, r])), kind);
    return siblings.get(masterSiblingKey({ masterJobId, vendor, invoiceNumber: numberKey }))?.id ?? null;
  }

  /**
   * Master job lines, each also by the texts that named its invoice's supplier before it was linked (linkSupplier puts the
   * company's name over them): a new line typed with the old text still joins that invoice. The lines' own texts come last, so they win.
   */
  private async withEarlierVendors<T extends { vendor: string; supplierInvoiceId: string | null }>(reader: Tx | typeof db, companyId: string, lines: T[]): Promise<T[]> {
    const ids = [...new Set(lines.flatMap((l) => (l.supplierInvoiceId ? [l.supplierInvoiceId] : [])))];
    if (!ids.length) return lines;
    const linked = await reader
      .select({ invoiceId: ev.invoiceId, vendors: sql<string[]>`${ev.payload} -> 'earlierVendors'` })
      .from(ev)
      .where(and(eq(ev.companyId, companyId), inArray(ev.invoiceId, ids), sql`jsonb_typeof(${ev.payload} -> 'earlierVendors') = 'array'`));
    return [...linked.flatMap(({ invoiceId, vendors }) => lines.filter((l) => l.supplierInvoiceId === invoiceId).flatMap((l) => vendors.map((vendor) => ({ ...l, vendor })))), ...lines];
  }

  /** The day each of these live invoices was marked paid; the unpaid ones are left out. */
  async paidDays(companyId: string, ids: string[], reader: Tx | typeof db = db): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await reader
      .select({ id: t.id, paidOn: t.paidOn })
      .from(t)
      .where(and(LIVE(companyId), inArray(t.id, ids), isNotNull(t.paidOn)));
    return new Map(rows.filter((r) => !!r.paidOn).map((r) => [r.id, r.paidOn!]));
  }

  /** Which of these invoices are still there (a merge on linking a supplier deletes the record it merged). */
  async liveIds(companyId: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await db.select({ id: t.id }).from(t).where(and(LIVE(companyId), inArray(t.id, ids)));
    return new Set(rows.map((r) => r.id));
  }

  /**
   * The company's live lines that name this invoice number (compared as invoiceNumberKey does), on jobs and master
   * jobs, however they came there: read from a document, split, or typed. Read from the lines themselves, so one not
   * matched to its invoice yet is seen. Trucking's rows and a master job's shares are left out: the first have their
   * invoices in Trucking, the second are the master job's line, which is here.
   */
  async linesOfNumber(companyId: string, invoiceNumber: string, reader: Tx | typeof db = db): Promise<NumberedLine[]> {
    const numberKey = invoiceNumberKey(invoiceNumber);
    if (!numberKey) return [];
    const isNumber = (col: typeof c.invoiceNumber | typeof m.invoiceNumber) => sql`upper(regexp_replace(${col}, '[[:space:]]+', '', 'g')) = ${numberKey}`;
    const costLines = await reader
      .select({ shipmentId: c.shipmentId, category: c.category, vendor: c.vendor, supplierCustomerId: sql<string | null>`coalesce(${c.supplierCustomerId}, ${t.supplierCustomerId})`, realAmount: c.realAmount, description: c.description, postedFromLines: c.postedFromLines })
      .from(c)
      .leftJoin(t, eq(t.id, c.supplierInvoiceId))
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), ...ENTERED_HERE, isNumber(c.invoiceNumber)));
    const masterLines = await reader
      .select({ masterJobId: m.masterJobId, category: m.category, vendor: m.vendor, supplierCustomerId: sql<string | null>`coalesce(${m.supplierCustomerId}, ${t.supplierCustomerId})`, realAmount: m.realAmount, description: m.description })
      .from(m)
      .leftJoin(t, eq(t.id, m.supplierInvoiceId))
      .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), isNumber(m.invoiceNumber)));
    return [...costLines.map((l) => ({ ...l, masterJobId: null })), ...masterLines.map((l) => ({ ...l, shipmentId: null, postedFromLines: false }))];
  }

  async byId(companyId: string, id: string, reader: Tx | typeof db = db): Promise<SupplierInvoiceRecord | null> {
    const [row] = await reader.select().from(t).where(and(LIVE(companyId), eq(t.id, id))).limit(1);
    return row ?? null;
  }

  /** The company's live invoices, newest first, up to `limit`. */
  async list(companyId: string, limit: number): Promise<SupplierInvoiceRecord[]> {
    return db.select().from(t).where(LIVE(companyId)).orderBy(desc(t.createdAt), desc(t.id)).limit(limit);
  }

  /** Live invoices booked since `since` (a user's bell). */
  async bookedSince(companyId: string, since: Date): Promise<SupplierInvoiceRecord[]> {
    return db.select().from(t).where(and(LIVE(companyId), gte(t.createdAt, since))).orderBy(desc(t.createdAt)).limit(300);
  }

  async countByStatus(companyId: string, status: string): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(and(LIVE(companyId), eq(t.status, status as never)));
    return row?.n ?? 0;
  }

  /** How many live invoices and credit notes of this supplier (or haulier) are neither paid nor refused: waiting for approval, or approved. */
  async openCountOfSupplier(companyId: string, customerId: string): Promise<number> {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(and(LIVE(companyId), ne(t.status, "refused"), isNull(t.paidOn), or(eq(t.supplierCustomerId, customerId), eq(t.haulierId, customerId))));
    return row?.n ?? 0;
  }

  /** The job lines of these invoices. */
  async costLinesOf(companyId: string, invoiceIds: string[]): Promise<InvoiceCostRecord[]> {
    if (!invoiceIds.length) return [];
    return db.select().from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt), inArray(c.supplierInvoiceId, invoiceIds)));
  }

  /** The master-job lines of these invoices. */
  async masterLinesOf(companyId: string, invoiceIds: string[]): Promise<MasterJobCostRecord[]> {
    if (!invoiceIds.length) return [];
    return db.select().from(m).where(and(eq(m.companyId, companyId), isNull(m.deletedAt), inArray(m.supplierInvoiceId, invoiceIds)));
  }

  /** The live supplier invoices on this Master Job's lines. */
  async idsOnMasterJob(companyId: string, masterJobId: string): Promise<string[]> {
    const rows = await db
      .selectDistinct({ id: m.supplierInvoiceId })
      .from(m)
      .where(and(eq(m.companyId, companyId), eq(m.masterJobId, masterJobId), isNull(m.deletedAt)));
    return rows.map((r) => r.id).filter((id): id is string => !!id);
  }

  /** The shipments that carry a share of these master job lines, by line: those on the master job, and a billed one that left it. */
  async shareShipmentsOf(companyId: string, lines: Pick<MasterJobCostRecord, "id" | "masterJobId">[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!lines.length) return out;
    const lineOf = new Map(lines.map((l) => [masterJobRef(l.masterJobId, l.id), l.id]));
    const rows = await db
      .selectDistinct({ ref: c.sourceMasterJobRef, shipmentId: c.shipmentId })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), inArray(c.sourceMasterJobRef, [...lineOf.keys()])));
    for (const r of rows) {
      const lineId = lineOf.get(r.ref!)!;
      out.set(lineId, [...(out.get(lineId) ?? []), r.shipmentId]);
    }
    return out;
  }

  /** The company's job lines still waiting for an invoice (the Expected tab, JOB_EXPECTED), the newest up to `limit`. */
  async expectedLines(companyId: string, limit: number): Promise<InvoiceCostRecord[]> {
    return db
      .select()
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), ...AWAITING_INVOICE, JOB_EXPECTED))
      .orderBy(desc(c.createdAt))
      .limit(limit);
  }

  /** The master jobs' own lines still waiting for an invoice (their shares on the jobs are not counted beside them), the newest up to `limit`. */
  async expectedMasterLines(companyId: string, limit: number): Promise<MasterJobCostRecord[]> {
    return db
      .select()
      .from(m)
      .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), MASTER_EXPECTED))
      .orderBy(desc(m.createdAt))
      .limit(limit);
  }

  /** Every line of expectedLines and expectedMasterLines, added up per job (or master job) and currency. */
  async expectedGroups(companyId: string): Promise<{ jobs: ExpectedGroup[]; masters: ExpectedGroup[] }> {
    const currency = sql<string>`CASE WHEN ${c.realAmount} IS NULL THEN ${c.estCurrency} ELSE ${c.realCurrency} END`;
    const amount = sql`CASE WHEN ${c.realAmount} IS NULL THEN ${roundedOf(c.estAmount, c.estQty)} ELSE ${roundedOf(sql`${c.realAmount}`, sql`${c.realQty}`)} END`;
    const fromTrucking = sql<boolean>`(${c.sourceTruckingRef} IS NOT NULL)`;
    const masterCurrency = sql<string>`CASE WHEN ${m.realAmount} IS NULL THEN ${m.estCurrency} ELSE ${m.realCurrency} END`;
    const masterAmount = sql`CASE WHEN ${m.realAmount} IS NULL THEN ${roundedOf(sql`${m.estAmount}`, sql`${m.estQty}`)} ELSE ${roundedOf(sql`${m.realAmount}`, sql`${m.realQty}`)} END`;
    const [jobs, masters] = await Promise.all([
      db
        .select({ ownerId: c.shipmentId, currency, fromTrucking, amount: sql<string>`sum(${amount})`, lines: sql<number>`count(*)::int` })
        .from(c)
        .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), ...AWAITING_INVOICE, JOB_EXPECTED))
        .groupBy(c.shipmentId, currency, fromTrucking),
      db
        .select({ ownerId: m.masterJobId, currency: masterCurrency, amount: sql<string>`sum(${masterAmount})`, lines: sql<number>`count(*)::int` })
        .from(m)
        .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), MASTER_EXPECTED))
        .groupBy(m.masterJobId, masterCurrency),
    ]);
    return { jobs, masters: masters.map((g) => ({ ...g, fromTrucking: false })) };
  }

  /**
   * The live supplier invoices on these jobs (Shipments → Managers, the Money tab): those a live line of one of them
   * points to, and the refused ones whose lines - taken off the job, kept on the record - were on one. One statement.
   */
  async listOfShipments(companyId: string, shipmentIds: string[]): Promise<SupplierInvoiceRecord[]> {
    const ids = [...new Set(shipmentIds)];
    if (!ids.length) return [];
    const onLines = db
      .select({ id: c.supplierInvoiceId })
      .from(c)
      .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), isNotNull(c.supplierInvoiceId), inArray(c.shipmentId, ids)));
    const refusedOnJobs = sql`(${t.status} = 'refused' and exists (select 1 from jsonb_array_elements(${t.refusedLines}) as "kept"("line") where "kept"."line"->>'table' = 'invoice_cost' and "kept"."line"->>'ownerId' in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})))`;
    return db.select().from(t).where(and(LIVE(companyId), or(inArray(t.id, onLines), refusedOnJobs)));
  }

  /** These jobs' estimates still waiting for an invoice, as the Expected tab lists them (a real cost with no number is not among them). */
  async expectedLinesOfShipments(companyId: string, shipmentIds: string[]): Promise<InvoiceCostRecord[]> {
    const ids = [...new Set(shipmentIds)];
    if (!ids.length) return [];
    return db
      .select()
      .from(c)
      .where(
        and(
          eq(c.companyId, companyId),
          isNull(c.deletedAt),
          ...AWAITING_INVOICE,
          isNotNull(c.estAmount),
          isNull(c.realAmount),
          sql`btrim(${c.invoiceNumber}) = ''`,
          sql`round(${c.estAmount} * coalesce(${c.estQty}, 1), 2) <> 0`,
          NOT_REPLACED,
          inArray(c.shipmentId, ids),
        ),
      );
  }

  async events(companyId: string, invoiceId: string): Promise<SupplierInvoiceEventRecord[]> {
    return db.select().from(ev).where(and(eq(ev.companyId, companyId), eq(ev.invoiceId, invoiceId))).orderBy(desc(ev.createdAt));
  }

  /**
   * Moves the invoice from `from` to the values given, only while it still is as read (status and version): two
   * managers at once can't both decide it. Answers the row written, or null when it changed meanwhile. `outer`: the
   * transaction of a cost line's write (an approval a line change takes back, services/supplierInvoice backToBooked) -
   * decided in a savepoint of it, it commits with the line and is rolled back with a line not written.
   */
  async decide(
    companyId: string,
    current: Pick<SupplierInvoiceRecord, "id" | "status" | "version">,
    values: Partial<NewSupplierInvoiceRecord>,
    event: EventInput,
    work?: (tx: Tx) => Promise<void>,
    outer?: Tx,
  ): Promise<SupplierInvoiceRecord | null> {
    const run = async (tx: Tx) => {
      // The lock sync takes: a decision and a sync of the same company's lines never run interleaved (no deadlock).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice:${companyId}`}))`);
      const [row] = await tx
        .update(t)
        .set({ ...values, version: current.version + 1, updatedAt: new Date() })
        .where(and(LIVE(companyId), eq(t.id, current.id), eq(t.status, current.status), eq(t.version, current.version)))
        .returning();
      if (!row) return null;
      if (work) await work(tx);
      await this.addEvent(tx, companyId, row.id, event);
      return row;
    };
    return outer ? outer.transaction(run) : db.transaction(run);
  }

  /**
   * The invoice's payment on its job lines, so the job's Costs and What we owe say the same (D11). Paying stamps the
   * lines not paid yet: one paid before Accounts Payable existed keeps its own day. Taking the payment back unstamps
   * what this payment stamped (the lines of its paid time); an invoice taken as paid from its lines (all paid before
   * Accounts Payable existed) was their payment, so all of them.
   */
  async setLinesPaid(tx: Tx, companyId: string, invoiceId: string, change: { pay: LinePayment } | { takeBack: PaymentTakenBack }): Promise<void> {
    const now = new Date();
    const lines = and(eq(c.companyId, companyId), isNull(c.deletedAt), eq(c.supplierInvoiceId, invoiceId));
    if ("pay" in change) {
      await tx
        .update(c)
        .set({ received: true, receivedAt: sql`coalesce(${c.receivedAt}, ${now.toISOString()}::timestamptz)`, updatedAt: now })
        .where(lines);
      await tx
        .update(c)
        .set({ ...change.pay, updatedAt: now })
        .where(and(lines, isNull(c.paidOn)));
      // A master job's line of a paid invoice is received as a job's is: its shares are written paid, and a paid row is a received one.
      await tx
        .update(m)
        .set({ received: true, updatedAt: now })
        .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), eq(m.supplierInvoiceId, invoiceId), eq(m.received, false)));
    } else {
      const { paidOn, paidAt, fromLines } = change.takeBack;
      const stampedByIt = fromLines
        ? undefined
        : paidAt
          ? sql`date_trunc('milliseconds', ${c.paidAt}) = date_trunc('milliseconds', ${paidAt.toISOString()}::timestamptz)`
          : eq(c.paidOn, paidOn);
      await tx
        .update(c)
        .set({ paidOn: null, paidAt: null, paidByUserId: null, paidBy: null, updatedAt: now })
        .where(and(lines, stampedByIt));
    }
    await this.sharesFollowPaid(tx, companyId, { invoiceId });
  }

  /**
   * A master job's invoice is paid once, at the master job, and its shares on the jobs follow (D16): each share
   * of a line of a paid invoice is paid as the invoice was, and a share of a line whose invoice is not paid (any
   * more) is unpaid. A share with no real cost - its shipment was billed before the invoice came - carries nothing of
   * the invoice, so it is not paid with it. Shares are read-only on the jobs, so their Paid comes from here only. For one invoice's
   * lines, or a master job's (after its split is processed, which may write new shares).
   */
  async sharesFollowPaid(tx: Tx | null, companyId: string, scope: { invoiceId: string } | { masterJobId: string }): Promise<void> {
    const run = tx ?? db;
    const which = "invoiceId" in scope ? sql`l.supplier_invoice_id = ${scope.invoiceId}::uuid` : sql`l.master_job_id = ${scope.masterJobId}::uuid`;
    await run.execute(sql`
      UPDATE invoice_cost s
         SET received = true, received_at = coalesce(s.received_at, now()), paid_on = h.paid_on, paid_at = h.paid_at,
             paid_by_user_id = h.paid_by_user_id, paid_by = nullif(h.paid_by, ''), updated_at = now()
        FROM master_job_cost l
        JOIN supplier_invoice h ON h.id = l.supplier_invoice_id AND h.deleted_at IS NULL
       WHERE s.company_id = ${companyId}::uuid AND s.deleted_at IS NULL
         AND s.source_master_job_ref = 'master:' || l.master_job_id::text || ':' || l.id::text
         AND l.company_id = ${companyId}::uuid AND l.deleted_at IS NULL AND ${which}
         AND s.real_amount IS NOT NULL
         AND h.paid_on IS NOT NULL AND s.paid_on IS DISTINCT FROM h.paid_on`);
    await run.execute(sql`
      UPDATE invoice_cost s
         SET paid_on = NULL, paid_at = NULL, paid_by_user_id = NULL, paid_by = NULL, updated_at = now()
        FROM master_job_cost l
        LEFT JOIN supplier_invoice h ON h.id = l.supplier_invoice_id AND h.deleted_at IS NULL
       WHERE s.company_id = ${companyId}::uuid AND s.deleted_at IS NULL AND s.paid_on IS NOT NULL
         AND s.source_master_job_ref = 'master:' || l.master_job_id::text || ':' || l.id::text
         AND l.company_id = ${companyId}::uuid AND ${which}
         AND (h.id IS NULL OR h.paid_on IS NULL OR s.real_amount IS NULL)`);
  }

  /**
   * Takes a refused invoice's lines off their jobs (D12): a line that was an estimate goes back to it, any other
   * line is deleted - a master job's line likewise; its shares follow at the next split.
   * Answers the lines as they were, which the invoice keeps, and for their histories the jobs' lines whole before and
   * after (null: deleted) and the master jobs' whole as they were.
   */
  async takeLinesOff(tx: Tx, companyId: string, invoiceId: string): Promise<{ kept: RefusedLine[]; jobLines: { before: InvoiceCostRecord; after: InvoiceCostRecord | null }[]; masterLines: MasterJobCostRecord[] }> {
    const now = new Date();
    const lines = await tx.select().from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt), eq(c.supplierInvoiceId, invoiceId)));
    const masters = await tx.select().from(m).where(and(eq(m.companyId, companyId), isNull(m.deletedAt), eq(m.supplierInvoiceId, invoiceId)));
    const kept: RefusedLine[] = [
      ...lines.map((l) => ({ table: "invoice_cost" as const, lineId: l.id, ownerId: l.shipmentId, category: l.category, description: l.description, realQty: l.realQty, realAmount: l.realAmount, realCurrency: l.realCurrency })),
      ...masters.map((l) => ({ table: "master_job_cost" as const, lineId: l.id, ownerId: l.masterJobId, category: l.category, description: l.description, realQty: l.realQty, realAmount: l.realAmount, realCurrency: l.realCurrency })),
    ];
    const back = { realAmount: null, realQty: null, invoiceNumber: "", received: false, receivedAt: null, paidOn: null, paidAt: null, paidByUserId: null, paidBy: null, postedFromLines: false, supplierInvoiceId: null, updatedAt: now };
    const jobLines: { before: InvoiceCostRecord; after: InvoiceCostRecord | null }[] = [];
    for (const before of lines) {
      const [after] = before.estAmount !== null ? await tx.update(c).set(back).where(eq(c.id, before.id)).returning() : [];
      if (!after) await tx.update(c).set({ deletedAt: now, supplierInvoiceId: null, updatedAt: now }).where(eq(c.id, before.id));
      jobLines.push({ before, after: after ?? null });
    }
    for (const l of masters) {
      if (l.estAmount !== null) await tx.update(m).set({ realAmount: null, realQty: null, invoiceNumber: "", received: false, supplierInvoiceId: null, updatedAt: now }).where(eq(m.id, l.id));
      else await tx.update(m).set({ deletedAt: now, supplierInvoiceId: null, updatedAt: now }).where(eq(m.id, l.id));
    }
    return { kept, jobLines, masterLines: masters };
  }

  /** Keeps a refused invoice's lines as they were (D12), in the refusal's transaction. */
  async storeRefusedLines(tx: Tx, companyId: string, invoiceId: string, lines: RefusedLine[]): Promise<void> {
    await tx.update(t).set({ refusedLines: lines }).where(and(eq(t.companyId, companyId), eq(t.id, invoiceId)));
  }

  /**
   * Links a booked invoice's supplier (D13): its lines name the company, by its name too, and so do the shares a master
   * job's line has on its shipments; the invoice is keyed by it. When
   * the supplier has an invoice of that number already, the lines join it and this one goes. Answers the invoice
   * the lines are on, or null when this one changed meanwhile.
   */
  async linkSupplier(
    companyId: string,
    current: Pick<SupplierInvoiceRecord, "id" | "status" | "version" | "numberKey">,
    supplier: { id: string; name: string },
    event: EventInput,
  ): Promise<SupplierInvoiceRecord | null | "paid"> {
    return db.transaction(async (tx) => {
      // Under the lock decide and sync take too: nothing else changes the invoice meanwhile.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`supplier-invoice:${companyId}`}))`);
      await this.markCreditNotes(tx, companyId);
      const [row] = await tx
        .select()
        .from(t)
        .where(and(LIVE(companyId), eq(t.id, current.id), eq(t.status, current.status), eq(t.version, current.version)))
        .limit(1)
        .for("update");
      if (!row) return null;
      const supplierKey = `c:${supplier.id.toLowerCase()}`;
      const now = new Date();
      const [other] = await tx
        .select()
        .from(t)
        .where(and(LIVE(companyId), ne(t.status, "refused"), ne(t.id, row.id), eq(t.supplierKey, supplierKey), eq(t.numberKey, row.numberKey)))
        .limit(1)
        .for("update");
      // Lines don't join an invoice that is paid already: it would bill more than was paid. Nothing is written then.
      if (other?.paidOn) return "paid";
      const ofMasterJobs = await tx
        .selectDistinct({ vendor: m.vendor })
        .from(m)
        .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), eq(m.supplierInvoiceId, row.id)));
      const earlierVendors = ofMasterJobs.map((l) => l.vendor).filter((v) => v.trim() && v !== supplier.name);
      const named = { ...event, payload: { ...event.payload, ...(supplier.name && earlierVendors.length ? { earlierVendors } : {}) } };
      const link = { supplierCustomerId: supplier.id, ...(supplier.name ? { vendor: supplier.name } : {}), updatedAt: now };
      await tx
        .update(c)
        .set(link)
        .where(and(eq(c.companyId, companyId), isNull(c.deletedAt), eq(c.supplierInvoiceId, row.id)));
      // The shares before their lines move on: with the old name they stayed, and the split had nothing to process.
      if (supplier.name) {
        await tx.execute(sql`
          UPDATE invoice_cost s SET vendor = ${supplier.name}, updated_at = now()
          FROM master_job_cost l
          WHERE l.company_id = ${companyId}::uuid AND l.supplier_invoice_id = ${row.id}::uuid AND l.deleted_at IS NULL
            AND s.company_id = l.company_id AND s.deleted_at IS NULL
            AND s.source_master_job_ref = 'master:' || l.master_job_id::text || ':' || l.id::text`);
      }
      await tx
        .update(m)
        .set(link)
        .where(and(eq(m.companyId, companyId), isNull(m.deletedAt), eq(m.supplierInvoiceId, row.id)));
      if (other) {
        await tx.update(c).set({ supplierInvoiceId: other.id, updatedAt: now }).where(and(eq(c.companyId, companyId), eq(c.supplierInvoiceId, row.id)));
        await tx.update(m).set({ supplierInvoiceId: other.id, updatedAt: now }).where(and(eq(m.companyId, companyId), eq(m.supplierInvoiceId, row.id)));
        await tx.update(t).set({ deletedAt: now, updatedAt: now }).where(eq(t.id, row.id));
        const [merged] = await tx
          .update(t)
          .set({
            ...this.detailsOnto(row, other),
            receivedAt: sql`least(${t.receivedAt}, ${row.receivedAt?.toISOString() ?? null}::timestamptz)`,
            // An approved invoice that gains lines is approved again (D8).
            ...(other.status === "approved" ? { status: "booked" as const, decidedByUserId: null, decidedBy: "", decidedAt: null, decisionReason: "", selfDecision: false } : {}),
            version: sql`${t.version} + 1`,
            updatedAt: now,
          })
          .where(eq(t.id, other.id))
          .returning();
        await this.addEvent(tx, companyId, other.id, { ...named, payload: { ...named.payload, mergedFrom: row.id, ...(await this.typedTotalsOnto(tx, companyId, row, other)) } });
        return merged ?? other;
      }
      const [linked] = await tx
        .update(t)
        .set({ supplierKey, supplierCustomerId: supplier.id, haulierId: null, vendor: supplier.name || row.vendor, version: row.version + 1, updatedAt: now })
        .where(eq(t.id, row.id))
        .returning();
      await this.addEvent(tx, companyId, row.id, named);
      return linked ?? null;
    });
  }

  /**
   * Keeps the read document with an invoice that is neither paid nor refused, only while it still has the status and the
   * file `asRead` says (checked in the write: one approved, or given another file, meanwhile is not written - false);
   * `event`: what its history is told, when another file was there.
   */
  async setDocument(
    companyId: string,
    id: string,
    doc: Pick<NewSupplierInvoiceRecord, "documentShipmentId" | "documentAttachmentId" | "documentName">,
    asRead: Pick<SupplierInvoiceRecord, "status" | "documentAttachmentId">,
    event: EventInput | null = null,
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const sameFile = asRead.documentAttachmentId ? eq(t.documentAttachmentId, asRead.documentAttachmentId) : isNull(t.documentAttachmentId);
      const rows = await tx
        .update(t)
        .set({ ...doc, updatedAt: new Date() })
        .where(and(LIVE(companyId), eq(t.id, id), isNull(t.paidOn), ne(t.status, "refused"), eq(t.status, asRead.status), sameFile))
        .returning({ id: t.id });
      if (rows.length && event) await this.addEvent(tx, companyId, id, event);
      return rows.length > 0;
    });
  }

  /** The approved invoice (paid ones too) whose document is this attachment, or null: its file is not deleted from the job. */
  async approvedWithDocument(companyId: string, attachmentId: string): Promise<Pick<SupplierInvoiceRecord, "invoiceNumber" | "paidOn"> | null> {
    const [row] = await db
      .select({ invoiceNumber: t.invoiceNumber, paidOn: t.paidOn })
      .from(t)
      .where(and(LIVE(companyId), eq(t.status, "approved"), eq(t.documentAttachmentId, attachmentId)))
      .limit(1);
    return row ?? null;
  }

  async setDetails(companyId: string, id: string, values: Partial<NewSupplierInvoiceRecord>): Promise<SupplierInvoiceRecord | null> {
    const [row] = await db
      .update(t)
      .set({ ...values, updatedAt: new Date() })
      .where(and(LIVE(companyId), eq(t.id, id)))
      .returning();
    return row ?? null;
  }

  /** Fills what an invoice doesn't know yet from a read (dates, totals, currency): what it holds stays. */
  async fillFromReading(
    companyId: string,
    id: string,
    read: { issueDate?: string | null; dueDate?: string | null; totalNet?: string | null; vatAmount?: string | null; totalGross?: string | null; currency?: string | null },
  ): Promise<void> {
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (read.issueDate) set.issueDate = sql`coalesce(${t.issueDate}, ${read.issueDate}::date)`;
    if (read.dueDate) set.dueDate = sql`coalesce(${t.dueDate}, ${read.dueDate}::date)`;
    if (read.totalNet) set.totalNet = sql`coalesce(${t.totalNet}, ${read.totalNet}::numeric)`;
    if (read.vatAmount) set.vatAmount = sql`coalesce(${t.vatAmount}, ${read.vatAmount}::numeric)`;
    if (read.totalGross) set.totalGross = sql`coalesce(${t.totalGross}, ${read.totalGross}::numeric)`;
    // The currency is that of the document's totals: with the first totals the document's replaces the one taken from a line.
    if (read.currency) {
      const totals = !!(read.totalNet || read.vatAmount || read.totalGross);
      set.currency = totals
        ? sql`CASE WHEN ${t.currency} = '' OR (${t.totalNet} IS NULL AND ${t.vatAmount} IS NULL AND ${t.totalGross} IS NULL) THEN ${read.currency} ELSE ${t.currency} END`
        : sql`coalesce(nullif(${t.currency}, ''), ${read.currency})`;
    }
    await db.update(t).set(set).where(and(LIVE(companyId), eq(t.id, id)));
  }

  async seenIds(companyId: string, userId: string, invoiceIds: string[]): Promise<Set<string>> {
    if (!invoiceIds.length) return new Set();
    const rows = await db
      .select({ id: seen.invoiceId })
      .from(seen)
      .where(and(eq(seen.companyId, companyId), eq(seen.userId, userId), inArray(seen.invoiceId, invoiceIds)));
    return new Set(rows.map((r) => r.id));
  }

  async markSeen(companyId: string, userId: string, invoiceIds: string[]): Promise<void> {
    if (!invoiceIds.length) return;
    await db
      .insert(seen)
      .values(invoiceIds.map((invoiceId) => ({ companyId, userId, invoiceId })))
      .onConflictDoNothing();
  }
}

export const supplierInvoiceRepository = new SupplierInvoiceRepository();
