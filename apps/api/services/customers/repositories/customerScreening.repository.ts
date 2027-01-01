import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { isScreeningHit, type ScreeningResult } from "../../../lib/screening";
import { db } from "../db/db";
import { oweCustomerChanged } from "./customerEventOutbox.repository";
import { customerTable, type CustomerRecord } from "../schemas/customer.schema";
import type { ScreeningsCleared } from "../interfaces/interfaces";
import { customerScreeningTable, type CustomerScreeningRecord } from "../schemas/customerScreening.schema";

/** A screening as it is recorded: what it found, against which lists, the note, and who. */
export interface ScreeningWrite {
  result: ScreeningResult;
  lists: string;
  note: string;
  screenedBy: string;
  screenedByUserId: string | null;
}

class CustomerScreeningRepository extends TenantRepository<typeof customerScreeningTable> {
  constructor() {
    super(db, customerScreeningTable, "customer_screening");
  }

  /**
   * Records a screening of the live company: on the customer as its last one, and in its history, in
   * one transaction. The row is locked first and `judge` asked on what is stored then (a throw
   * refuses), so a manager's clearing and somebody's match recorded at once are judged in turn, and
   * the screening on the company is always the newest of its history. Null when there is no such
   * live company.
   */
  async record(companyId: string, customerId: string, write: ScreeningWrite, judge: (current: string) => void): Promise<CustomerRecord | null> {
    return this.db.transaction(async (tx) => {
      const live = and(eq(customerTable.id, customerId), eq(customerTable.companyId, companyId), isNull(customerTable.deletedAt));
      const [locked] = await tx.select({ id: customerTable.id, screeningResult: customerTable.screeningResult }).from(customerTable).where(live).for("update");
      if (!locked) return null;
      judge(locked.screeningResult);
      const now = new Date();
      const [row] = await tx
        .update(customerTable)
        .set({
          screeningResult: write.result,
          screeningLists: write.lists,
          screeningNote: write.note,
          screenedBy: write.screenedBy,
          screenedByUserId: write.screenedByUserId,
          screenedAt: now,
          // Of the company as it is now: a VAT number it had before no longer counts.
          screenedDic: "",
          updatedAt: now,
        })
        .where(live)
        .returning();
      if (!row) return null;
      await tx.insert(customerScreeningTable).values({ companyId, customerId, ...write, createdAt: now, updatedAt: now });
      // A match is told at once to whoever has the company in a shared box (Council Outlay 19, C6): the event is owed with it.
      if (isScreeningHit(write.result)) await oweCustomerChanged(tx, row, false);
      return row;
    });
  }

  /** Every screening of the company, newest first. */
  async listForCustomer(companyId: string, customerId: string): Promise<CustomerScreeningRecord[]> {
    return this.db
      .select()
      .from(customerScreeningTable)
      .where(and(eq(customerScreeningTable.companyId, companyId), eq(customerScreeningTable.customerId, customerId), isNull(customerScreeningTable.deletedAt)))
      .orderBy(desc(customerScreeningTable.createdAt), desc(customerScreeningTable.id));
  }

  /** The last screening of the company's customers among `ids`, the deleted ones only `withDeleted`: one read whatever their number. */
  async lastOf(companyId: string, ids: string[], withDeleted = false): Promise<{ id: string; companyName: string; screeningResult: string; screenedAt: Date | null }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: customerTable.id, companyName: customerTable.companyName, screeningResult: customerTable.screeningResult, screenedAt: customerTable.screenedAt })
      .from(customerTable)
      .where(and(eq(customerTable.companyId, companyId), inArray(customerTable.id, ids), withDeleted ? undefined : isNull(customerTable.deletedAt)));
  }

  /**
   * The clear screenings right after a match or a possible match, made from `from` until before `to`: their number, and
   * the newest `limit`. The period's clear screenings are taken first (customer_screening_company_id_idx), and only each
   * one's screening before it is looked up (customer_screening_customer_id_idx): the Cockpit asks this every minute,
   * and the company's whole screening history is not read for it.
   */
  async cleared(companyId: string, from: Date, to: Date, limit: number): Promise<ScreeningsCleared> {
    const { rows } = await this.db.execute<{ id: string; customer_id: string; company_name: string; before: "possible_match" | "match"; lists: string; note: string; by_user_id: string | null; by: string; at: string | Date; total: number }>(sql`
      SELECT s.id, s.customer_id, c.company_name, p.result AS before, s.lists, s.note, s.screened_by_user_id AS by_user_id, s.screened_by AS by, s.created_at AS at, (count(*) OVER ())::int AS total
      FROM customer_screening s
      JOIN LATERAL (
        SELECT x.result FROM customer_screening x
        WHERE x.company_id = s.company_id AND x.customer_id = s.customer_id AND x.deleted_at IS NULL AND (x.created_at, x.id) < (s.created_at, s.id)
        ORDER BY x.created_at DESC, x.id DESC LIMIT 1
      ) p ON true
      JOIN customer c ON c.id = s.customer_id AND c.company_id = s.company_id
      WHERE s.company_id = ${companyId} AND s.deleted_at IS NULL AND s.result = 'clear' AND s.created_at >= ${from.toISOString()}::timestamptz AND s.created_at < ${to.toISOString()}::timestamptz
        AND p.result IN ('possible_match', 'match')
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT ${Math.max(limit, 1)}`);
    return {
      count: rows[0]?.total ?? 0,
      clearings: rows.slice(0, limit).map((r) => ({ id: r.id, customerId: r.customer_id, companyName: r.company_name, before: r.before, lists: r.lists, note: r.note, byUserId: r.by_user_id, by: r.by, at: new Date(r.at).toISOString() })),
    };
  }

  /**
   * The company's customers whose last screening found a match or a possible match (Review money M2), with the names
   * they had before: few, read in one go. The deleted ones too: deleting a company clears nobody.
   */
  async matchedOf(companyId: string): Promise<{ id: string; companyName: string; formerNames: string[]; screeningResult: string; screenedAt: Date | null }[]> {
    const hits: ScreeningResult[] = ["match", "possible_match"];
    return this.db
      .select({ id: customerTable.id, companyName: customerTable.companyName, formerNames: customerTable.formerNames, screeningResult: customerTable.screeningResult, screenedAt: customerTable.screenedAt })
      .from(customerTable)
      .where(and(eq(customerTable.companyId, companyId), inArray(customerTable.screeningResult, hits)));
  }
}

export const customerScreeningRepository = new CustomerScreeningRepository();
