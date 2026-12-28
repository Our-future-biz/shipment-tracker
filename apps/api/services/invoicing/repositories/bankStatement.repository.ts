import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "../db/db";
import {
  bankStatementEntryTable as e,
  bankStatementTable as s,
  type BankEntryAllocation,
  type BankEntryStatus,
  type BankStatementEntryRecord,
  type BankStatementRecord,
  type NewBankStatementEntryRecord,
  type NewBankStatementRecord,
} from "../schemas/bankStatement.schema";
import { invoiceTable as inv } from "../schemas/invoice.schema";
import { receivablePaymentTable as rp } from "../schemas/receivable.schema";
import type { NotedPayment } from "../lib/bankMatch";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Bank statements read into Accounts Receivable (schemas/bankStatement). A file once per company (file_sha256), an
// entry once per company (entry_key): an entry read again from an overlapping file is not stored twice.

const LIST_LIMIT = 200;
/** Open incoming entries read for the "payment waiting" check: far more than a month's statements leave undecided. */
const OPEN_INCOMING_LIMIT = 2000;
const INSERT_CHUNK = 500;

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export interface StatusCount {
  statementId: string;
  status: BankEntryStatus;
  n: number;
}

/** Who decided and why, written with a confirm or a set-aside. */
export interface Decision {
  userId: string;
  by: string;
  reason?: string;
}

/** Set aside, and a payment it noted taken back by mistake after that: what was paid is on no invoice again. */
const ASIDE_AND_FREED = sql`(${e.status} = 'ignored' and exists (select 1 from jsonb_array_elements(coalesce(${e.allocations}, '[]'::jsonb)) a
  join "receivable_payment" x on x.id::text = a->>'paymentId' and x.company_id = ${e.companyId}
  where x.taken_back_at > ${e.decidedAt} and coalesce(x.taken_back_kind, 'mistake') = 'mistake'))`;

const OPEN = sql`${e.status} in ('proposed', 'no_match')`;
/** Open, or - `reopened`: a payment it noted was taken back since - confirmed or its rest set aside (decided again from the version seen). */
const DECIDABLE_NOW = (reopened: boolean) => (reopened ? sql`${e.status} in ('proposed', 'no_match', 'confirmed', 'ignored')` : OPEN);

/**
 * The entries shown under a statement: its own, and those of the same account booked within its days that another
 * file stored first (a CAMT.053 statement lists every booked entry of its account in its period).
 */
function shownUnder(statement: Pick<BankStatementRecord, "id" | "companyId" | "accountIban" | "fromDate" | "toDate">) {
  const own = eq(e.statementId, statement.id);
  if (!statement.fromDate || !statement.toDate || !statement.accountIban) return own;
  const sameAccount = sql`${e.statementId} in (select x.id from bank_statement x where x.company_id = ${statement.companyId}::uuid and x.account_iban = ${statement.accountIban} and x.deleted_at is null)`;
  return or(own, and(sameAccount, isNotNull(e.bookingDate), gte(e.bookingDate, statement.fromDate), lte(e.bookingDate, statement.toDate)));
}

class BankStatementRepository {
  async bySha(companyId: string, sha: string): Promise<BankStatementRecord | null> {
    const [row] = await db
      .select()
      .from(s)
      .where(and(eq(s.companyId, companyId), eq(s.fileSha256, sha), isNull(s.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The statement and its entries in one transaction. Answers null when the same file was stored meanwhile (the
   * unique file key), else the statement and how many entries were new (the rest were stored before by another file).
   */
  async importStatement(statement: NewBankStatementRecord, entries: Omit<NewBankStatementEntryRecord, "statementId">[]): Promise<{ statement: BankStatementRecord; added: number } | null> {
    return db.transaction(async (tx) => {
      const [made] = await tx.insert(s).values(statement).onConflictDoNothing().returning();
      if (!made) return null;
      let added = 0;
      for (const batch of chunks(entries, INSERT_CHUNK)) {
        const rows = await tx
          .insert(e)
          .values(batch.map((x) => ({ ...x, statementId: made.id })))
          .onConflictDoNothing()
          .returning({ id: e.id });
        added += rows.length;
      }
      return { statement: made, added };
    });
  }

  async list(companyId: string): Promise<BankStatementRecord[]> {
    return db
      .select()
      .from(s)
      .where(and(eq(s.companyId, companyId), isNull(s.deletedAt)))
      .orderBy(desc(s.createdAt), desc(s.id))
      .limit(LIST_LIMIT);
  }

  async byId(companyId: string, id: string): Promise<BankStatementRecord | null> {
    const [row] = await db
      .select()
      .from(s)
      .where(and(eq(s.companyId, companyId), eq(s.id, id), isNull(s.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** How many entries of each status each statement stored itself. */
  async statusCounts(companyId: string, statementIds: string[]): Promise<StatusCount[]> {
    if (!statementIds.length) return [];
    const rows = await db
      .select({ statementId: e.statementId, status: e.status, n: sql<number>`count(*)::int` })
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), inArray(e.statementId, statementIds)))
      .groupBy(e.statementId, e.status);
    return rows.map((r) => ({ statementId: r.statementId, status: r.status, n: Number(r.n) }));
  }

  /**
   * The confirmed incoming entries of these statements that may have something left to decide: a payment of theirs was
   * taken back, or less than their amount was put on invoices; also those set aside before a payment of theirs was taken
   * back by mistake (the list counts them as their page does).
   */
  async confirmedWithRest(companyId: string, statementIds: string[]): Promise<BankStatementEntryRecord[]> {
    if (!statementIds.length) return [];
    const allocated = sql`(select coalesce(sum((a->>'amount')::numeric), 0) from jsonb_array_elements(${e.allocations}) a)`;
    const takenBack = sql`exists (select 1 from jsonb_array_elements(${e.allocations}) a
      join "receivable_payment" x on x.id::text = a->>'paymentId' and x.company_id = ${e.companyId}
      where x.taken_back_at is not null)`;
    return db
      .select()
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), inArray(e.statementId, statementIds), eq(e.credit, true), or(and(eq(e.status, "confirmed"), or(sql`${allocated} <> ${e.amount}`, takenBack)), ASIDE_AND_FREED)));
  }

  /**
   * The customers' payments (money noted on invoices, not write-offs) paid from `from` to `to`, live ones and those taken
   * back, to compare a statement's entries with (lib/bankMatch notedByHand, returnedPaymentsOf).
   */
  async paymentsBetween(companyId: string, from: string, to: string): Promise<NotedPayment[]> {
    const rows = await db
      .select({
        id: rp.id,
        invoiceId: rp.invoiceId,
        number: inv.number,
        jobNumber: sql<string>`coalesce(${inv.shipment}->>'jobNumber', '')`,
        amount: rp.amount,
        currency: inv.currency,
        paidOn: rp.paidOn,
        by: rp.by,
        idempotencyKey: rp.idempotencyKey,
        takenBackAt: rp.takenBackAt,
        takenBackKind: rp.takenBackKind,
        reversedOn: rp.reversedOn,
      })
      .from(rp)
      .innerJoin(inv, and(eq(inv.id, rp.invoiceId), eq(inv.companyId, companyId)))
      .where(and(eq(rp.companyId, companyId), isNull(rp.deletedAt), eq(rp.kind, "payment"), gte(rp.paidOn, from), lte(rp.paidOn, to)))
      .orderBy(asc(rp.paidOn), asc(rp.createdAt), asc(rp.id));
    return rows.map(({ takenBackAt, takenBackKind, ...r }) => ({
      ...r,
      paidOn: r.paidOn ?? "",
      amount: Number(r.amount),
      takenBack: takenBackAt ? (takenBackKind === "reversed" ? "reversed" : "mistake") : null,
    }));
  }

  /**
   * A later live statement of the same account and days that holds entries this one stored first (it shows them from
   * here, and its own file can't be read again while it is there): that one has to be removed before this. Null when
   * none, as for a statement whose entries were all read before from another file.
   */
  async leaningOn(statement: BankStatementRecord): Promise<BankStatementRecord | null> {
    if (!statement.accountIban || !statement.fromDate || !statement.toDate) return null;
    const own = sql`(select count(*) from bank_statement_entry x where x.statement_id = ${s.id} and x.deleted_at is null)`;
    const [row] = await db
      .select()
      .from(s)
      .where(
        and(
          eq(s.companyId, statement.companyId),
          isNull(s.deletedAt),
          ne(s.id, statement.id),
          eq(s.accountIban, statement.accountIban),
          gte(s.createdAt, statement.createdAt),
          lte(s.fromDate, statement.toDate),
          gte(s.toDate, statement.fromDate),
          sql`${s.entries} > ${own}`,
          sql`exists (select 1 from bank_statement_entry x where x.statement_id = ${statement.id}::uuid and x.deleted_at is null
            and x.booking_date between ${s.fromDate} and ${s.toDate})`,
        ),
      )
      .orderBy(desc(s.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * Removes a statement read by mistake, with the entries it stored (deleted_at: kept in the database, the file may be
   * read again). `check` sees its entries under their locks, so none is confirmed meanwhile; anything it throws leaves
   * all as it was. Null when it was removed a moment ago.
   */
  async remove(companyId: string, id: string, by: Decision, check: (entries: BankStatementEntryRecord[]) => Promise<void>): Promise<BankStatementRecord | null> {
    return db.transaction(async (tx) => {
      const now = new Date();
      const [row] = await tx
        .update(s)
        .set({ deletedAt: now, updatedAt: now, removedByUserId: by.userId, removedBy: by.by })
        .where(and(eq(s.companyId, companyId), eq(s.id, id), isNull(s.deletedAt)))
        .returning();
      if (!row) return null;
      const mine = and(eq(e.companyId, companyId), eq(e.statementId, id), isNull(e.deletedAt));
      await check(await tx.select().from(e).where(mine).for("update"));
      await tx.update(e).set({ deletedAt: now, updatedAt: now }).where(mine);
      return row;
    });
  }

  /**
   * Runs `work` holding an entry's lock, for a payment that is noted elsewhere (a haulier's, in Trucking): the entry's
   * statement is not removed meanwhile - `remove` waits here, then finds the payment. The one order everywhere: the
   * statement, its entries, then Trucking. Null, and no `work`, when the entry is gone.
   */
  async holding<T>(companyId: string, entryId: string, work: (entry: BankStatementEntryRecord) => Promise<T>): Promise<{ done: T } | null> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(e)
        .where(and(eq(e.companyId, companyId), eq(e.id, entryId), isNull(e.deletedAt)))
        .for("update");
      return row ? { done: await work(row) } : null;
    });
  }

  /** The payments that came back (money out marked as a reversal) of these days, on any statement, not set aside. */
  async returnsBetween(companyId: string, from: string, to: string): Promise<BankStatementEntryRecord[]> {
    const day = sql`coalesce(${e.bookingDate}, ${e.valueDate})`;
    return db
      .select()
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), eq(e.credit, false), eq(e.reversal, true), eq(e.status, "not_incoming"), sql`${day} between ${from}::date and ${to}::date`));
  }

  /**
   * An entry set aside waits for a decision again, from the version the manager saw: as what it was before - confirmed
   * when payments were noted from it, else to decide. Who set it aside and why stays on the row. Null when it changed.
   */
  async reopen(companyId: string, entryId: string, version: number, status: BankEntryStatus): Promise<BankStatementEntryRecord | null> {
    const [row] = await db
      .update(e)
      .set({ status, version: version + 1, updatedAt: new Date() })
      .where(and(eq(e.companyId, companyId), eq(e.id, entryId), eq(e.version, version), isNull(e.deletedAt), eq(e.status, "ignored")))
      .returning();
    return row ?? null;
  }

  async entriesOf(statement: BankStatementRecord): Promise<BankStatementEntryRecord[]> {
    return db
      .select()
      .from(e)
      .where(and(eq(e.companyId, statement.companyId), isNull(e.deletedAt), shownUnder(statement)))
      .orderBy(asc(e.bookingDate), asc(e.createdAt), asc(e.id));
  }

  /** One entry shown under the statement, or null. */
  async entryOf(statement: BankStatementRecord, entryId: string): Promise<BankStatementEntryRecord | null> {
    const [row] = await db
      .select()
      .from(e)
      .where(and(eq(e.companyId, statement.companyId), eq(e.id, entryId), isNull(e.deletedAt), shownUnder(statement)))
      .limit(1);
    return row ?? null;
  }

  /** The entries of the company under these keys (the repeats of one entry in a statement, lib/camt053 keyed). */
  async byKeys(companyId: string, entryKeys: string[]): Promise<BankStatementEntryRecord[]> {
    return db
      .select()
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), inArray(e.entryKey, entryKeys)));
  }

  /** Whether a statement of this account was read before (and is still there). */
  async accountRead(companyId: string, accountIban: string): Promise<boolean> {
    const [row] = await db
      .select({ id: s.id })
      .from(s)
      .where(and(eq(s.companyId, companyId), isNull(s.deletedAt), eq(s.accountIban, accountIban)))
      .limit(1);
    return !!row;
  }

  /** The file names of these statements (an entry read first from another file says which). */
  async fileNames(companyId: string, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await db
      .select({ id: s.id, fileName: s.fileName })
      .from(s)
      .where(and(eq(s.companyId, companyId), inArray(s.id, [...new Set(ids)])));
    return new Map(rows.map((r) => [r.id, r.fileName]));
  }

  /**
   * Confirms an open entry from the version the manager saw: the entry is taken first (a second click or a second
   * manager waits here, then finds the version moved and gets null), then `work` notes the payments in the same
   * transaction and answers what was noted, which is stored on the entry. Anything `work` throws rolls all back. An
   * entry whose rest was set aside, confirmed again for what was taken back since, stays set aside as it was decided:
   * the rest stays aside, and what frees money again is counted from that decision (lib/bankMatch entryAllocationState).
   */
  async confirm(
    companyId: string,
    entryId: string,
    version: number,
    decision: Decision,
    work: (tx: Tx) => Promise<BankEntryAllocation[]>,
    reopened = false,
  ): Promise<BankStatementEntryRecord | null> {
    return db.transaction(async (tx) => {
      const now = new Date();
      const of = and(eq(e.companyId, companyId), eq(e.id, entryId), eq(e.version, version), isNull(e.deletedAt));
      const [aside] = reopened ? await tx.update(e).set({ version: version + 1, updatedAt: now }).where(and(of, eq(e.status, "ignored"))).returning() : [];
      const [taken] = aside
        ? [aside]
        : await tx
            .update(e)
            .set({ status: "confirmed", version: version + 1, decidedAt: now, decidedByUserId: decision.userId, decidedBy: decision.by, decisionReason: "", updatedAt: now })
            .where(and(of, DECIDABLE_NOW(reopened)))
            .returning();
      if (!taken) return null;
      const allocations = await work(tx);
      const [row] = await tx.update(e).set({ allocations }).where(eq(e.id, taken.id)).returning();
      return row ?? null;
    });
  }

  /**
   * The company's money out of a day on or after `since` and not set aside (the list's "haulier payments to decide"):
   * its booking day, else its value day - the day its statement matches it on. The newest first, at most `limit`.
   */
  async outgoingSince(companyId: string, since: string, limit: number): Promise<BankStatementEntryRecord[]> {
    const day = sql`coalesce(${e.bookingDate}, ${e.valueDate})`;
    return db
      .select()
      .from(e)
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), eq(e.credit, false), eq(e.status, "not_incoming"), gte(day, since)))
      .orderBy(sql`${day} DESC`, desc(e.id))
      .limit(limit);
  }

  /** Sets money out aside with a reason: it only looks like a haulier's payment (Owl Council 4, step 8); null when it changed meanwhile. */
  async ignoreOutgoing(companyId: string, entryId: string, version: number, decision: Decision): Promise<BankStatementEntryRecord | null> {
    const now = new Date();
    const [row] = await db
      .update(e)
      .set({ status: "ignored", version: version + 1, decidedAt: now, decidedByUserId: decision.userId, decidedBy: decision.by, decisionReason: decision.reason ?? "", updatedAt: now })
      .where(and(eq(e.companyId, companyId), eq(e.id, entryId), eq(e.version, version), isNull(e.deletedAt), eq(e.credit, false), eq(e.status, "not_incoming")))
      .returning();
    return row ?? null;
  }

  /**
   * Money out set aside waits again: Trucking has it as a haulier's payment after all (noted at the same moment it was
   * set aside). Null when it is not set aside.
   */
  async unignoreOutgoing(companyId: string, entryId: string): Promise<BankStatementEntryRecord | null> {
    const [row] = await db
      .update(e)
      .set({ status: "not_incoming", version: sql`${e.version} + 1`, decidedAt: null, decidedByUserId: null, decidedBy: "", decisionReason: "", updatedAt: new Date() })
      .where(and(eq(e.companyId, companyId), eq(e.id, entryId), isNull(e.deletedAt), eq(e.credit, false), eq(e.status, "ignored")))
      .returning();
    return row ?? null;
  }

  /** Sets an open entry aside with a reason, from the version the manager saw; null when it changed meanwhile. */
  async ignore(companyId: string, entryId: string, version: number, decision: Decision, reopened = false): Promise<BankStatementEntryRecord | null> {
    const now = new Date();
    const [row] = await db
      .update(e)
      .set({ status: "ignored", version: version + 1, decidedAt: now, decidedByUserId: decision.userId, decidedBy: decision.by, decisionReason: decision.reason ?? "", updatedAt: now })
      .where(and(eq(e.companyId, companyId), eq(e.id, entryId), eq(e.version, version), isNull(e.deletedAt), DECIDABLE_NOW(reopened)))
      .returning();
    return row ?? null;
  }

  /**
   * The company's incoming entries no manager has decided yet (proposed or no match), with the file each was read
   * from - the newest booked first, at most `limit` (the "payment waiting" check, mock test council X5).
   */
  async openIncoming(companyId: string, limit = OPEN_INCOMING_LIMIT): Promise<(BankStatementEntryRecord & { fileName: string })[]> {
    const rows = await db
      .select({ entry: e, fileName: s.fileName })
      .from(e)
      .innerJoin(s, eq(s.id, e.statementId))
      .where(and(eq(e.companyId, companyId), isNull(e.deletedAt), isNull(s.deletedAt), eq(e.credit, true), OPEN))
      .orderBy(desc(e.bookingDate), desc(e.createdAt))
      .limit(limit);
    return rows.map((r) => ({ ...r.entry, fileName: r.fileName }));
  }

  /**
   * Incoming entries, confirmed or their rest set aside, a payment of which was taken back by mistake since (mock test council n2): the entry is
   * open again for what is free on it, so it may pay an invoice as an undecided one does. Booked on or after `since`
   * (or with no booking day), at most `limit`, the newest booked first. A payment taken back as reversed (P8) frees
   * nothing: the money went back.
   */
  async reopenedIncoming(companyId: string, since: string, limit = OPEN_INCOMING_LIMIT): Promise<(BankStatementEntryRecord & { fileName: string })[]> {
    const takenBackByMistake = sql`exists (select 1 from jsonb_array_elements(coalesce(${e.allocations}, '[]'::jsonb)) a
      join "receivable_payment" x on x.id::text = a->>'paymentId' and x.company_id = ${e.companyId}
      where x.taken_back_at is not null and coalesce(x.taken_back_kind, 'mistake') = 'mistake')`;
    const rows = await db
      .select({ entry: e, fileName: s.fileName })
      .from(e)
      .innerJoin(s, eq(s.id, e.statementId))
      .where(
        and(
          eq(e.companyId, companyId),
          isNull(e.deletedAt),
          isNull(s.deletedAt),
          eq(e.credit, true),
          or(isNull(e.bookingDate), gte(e.bookingDate, since)),
          or(and(eq(e.status, "confirmed"), takenBackByMistake), ASIDE_AND_FREED),
        ),
      )
      .orderBy(desc(e.bookingDate), desc(e.createdAt))
      .limit(limit);
    return rows.map((r) => ({ ...r.entry, fileName: r.fileName }));
  }

  /** Of these payments (lines an entry's confirm noted), the ids of those taken back since. */
  async takenBack(companyId: string, paymentIds: string[]): Promise<Set<string>> {
    return (await this.takenBackKinds(companyId, paymentIds)).takenBack;
  }

  /**
   * Of these payments, those taken back since, and of them those taken back as reversed (P8: the money went back to the
   * customer - it is not free on the entry again), when each was, and every payment's amount as it is now (a part refund
   * makes it smaller, receivable.repository takeBackPart) and when it was noted. One taken back before migration 0039 was a mistake.
   */
  async takenBackKinds(
    companyId: string,
    paymentIds: string[],
  ): Promise<{ takenBack: Set<string>; reversed: Set<string>; amounts: Map<string, number>; takenBackAt: Map<string, Date>; notedAt: Map<string, Date> }> {
    const ids = [...new Set(paymentIds)];
    const takenBack = new Set<string>();
    const reversed = new Set<string>();
    const amounts = new Map<string, number>();
    const takenBackAt = new Map<string, Date>();
    const notedAt = new Map<string, Date>();
    for (const batch of chunks(ids, 5000)) {
      const rows = await db
        .select({ id: rp.id, kind: rp.takenBackKind, amount: rp.amount, at: rp.takenBackAt, noted: rp.createdAt })
        .from(rp)
        .where(and(eq(rp.companyId, companyId), inArray(rp.id, batch)));
      for (const r of rows) {
        amounts.set(r.id, Number(r.amount));
        notedAt.set(r.id, r.noted);
        if (!r.at) continue;
        takenBack.add(r.id);
        takenBackAt.set(r.id, r.at);
        if (r.kind === "reversed") reversed.add(r.id);
      }
    }
    return { takenBack, reversed, amounts, takenBackAt, notedAt };
  }

  /** When the company last read a bank statement (null: never) - the automatic reminders wait for a recent one (P11). */
  async lastImportAt(companyId: string): Promise<Date | null> {
    const [row] = await db
      .select({ at: sql<Date | string | null>`max(${s.createdAt})` })
      .from(s)
      .where(and(eq(s.companyId, companyId), isNull(s.deletedAt)));
    if (!row?.at) return null;
    return row.at instanceof Date ? row.at : new Date(row.at);
  }
}

export const bankStatementRepository = new BankStatementRepository();
