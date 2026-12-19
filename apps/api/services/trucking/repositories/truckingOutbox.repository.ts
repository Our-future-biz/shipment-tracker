import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { truckingOutboxTable, type NewTruckingOutboxRecord, type TruckingOutboxRecord } from "../schemas/truckingOutbox.schema";
import { truckingConsignmentTable } from "../schemas/truckingConsignment.schema";
import { OutboxRepository } from "../../../lib/outbox/outboxRepository";

const o = truckingOutboxTable;
const c = truckingConsignmentTable;

/** A row to enqueue, without the company (added here). */
export type TruckingOutboxInput = Omit<NewTruckingOutboxRecord, "companyId" | "id">;

// Claiming and settling (claimDueRows, markSent, markRetry, markFailed, stalePending) come from
// the shared OutboxRepository; what is particular to Trucking is here.
class TruckingOutboxRepository extends OutboxRepository<typeof truckingOutboxTable> {
  constructor() {
    // Updates of one job go out in the order they were made; a row cancelled while on its way
    // (the job was deleted) is recorded as sent with this note.
    // Dates and the plate are whole values of the job: a newer one sent makes an older failed one obsolete.
    // So are, per source, a job's Trucking lines of one consignment or trip and their real cost (Invoicing
    // replaces them by sourceRef), and a trip's announcement to our warehouse, made, changed or withdrawn
    // (by tripRef): "Send again" never sends an old price or an old announcement over a newer one (Owl Council 3, T3).
    super(db, truckingOutboxTable, "trucking_outbox", {
      orderKey: "shipment_id",
      sentAfterCancelNote: "sent just before the job was deleted",
      wholeValueKinds: ["planned", "plate", "delivered"],
      wholeValueBySource: [
        { kinds: ["costs"], key: "sourceRef" },
        { kinds: ["real_costs"], key: "sourceRef" },
        { kinds: ["expect_arrival", "expect_departure", "cancel_expected"], key: "tripRef" },
      ],
    });
  }

  /** Written in the transaction of the change that owes it. */
  async enqueue(tx: Tx, companyId: string, rows: TruckingOutboxInput[]): Promise<void> {
    if (!rows.length) return;
    // Each row stamped with the clock as it is written (not the transaction's start, as now() would):
    // rows written together go out in the order they were made (the outbox orders by created_at).
    await tx.insert(o).values(rows.map((r) => ({ ...r, companyId, createdAt: sql`clock_timestamp()` })));
  }

  /** Due rows (see OutboxRepository.claimDueRows); with a consignment, only its rows (the delivery right after a change). */
  async claimDue(limit: number, consignmentId?: string): Promise<TruckingOutboxRecord[]> {
    const ids = await this.claimDueRows(limit, consignmentId ? sql`AND x.consignment_id = ${consignmentId}` : sql``);
    if (!ids.length) return [];
    return db.select().from(o).where(inArray(o.id, ids)).orderBy(asc(o.createdAt), asc(o.id));
  }

  /** Rows of the consignments that failed for good (all of the company's without consignments), oldest first. */
  async failedFor(companyId: string, consignmentIds?: string[]): Promise<TruckingOutboxRecord[]> {
    if (consignmentIds && !consignmentIds.length) return [];
    return this.failedWhere(companyId, consignmentIds ? inArray(o.consignmentId, consignmentIds) : undefined);
  }

  /** Rows of the consignments not delivered in time: failed for good, or pending longer than `minutes`. */
  async unsentFor(companyId: string, consignmentIds: string[], minutes: number): Promise<TruckingOutboxRecord[]> {
    if (!consignmentIds.length) return [];
    return db
      .select()
      .from(o)
      .where(
        and(
          eq(o.companyId, companyId),
          inArray(o.consignmentId, consignmentIds),
          isNull(o.deletedAt),
          or(eq(o.status, "failed"), and(eq(o.status, "pending"), sql`${o.createdAt} < now() - make_interval(mins => ${minutes})`)),
        ),
      )
      .orderBy(asc(o.createdAt), asc(o.id));
  }

  /**
   * The company's updates to jobs not delivered in time, by consignment (the worst first): how many failed for good and
   * how many are pending longer than `minutes`. The health line of Trucking → Managers.
   */
  async unsentByConsignment(companyId: string, minutes: number): Promise<{ consignmentId: string; ref: string; failed: number; waiting: number }[]> {
    const failed = sql<number>`(count(*) FILTER (WHERE ${o.status} = 'failed'))::int`;
    return db
      .select({ consignmentId: o.consignmentId, ref: c.ref, failed, waiting: sql<number>`(count(*) FILTER (WHERE ${o.status} = 'pending'))::int` })
      .from(o)
      .innerJoin(c, and(eq(c.id, o.consignmentId), eq(c.companyId, o.companyId)))
      .where(
        and(
          eq(o.companyId, companyId),
          isNull(o.deletedAt),
          or(eq(o.status, "failed"), and(eq(o.status, "pending"), sql`${o.createdAt} < now() - make_interval(mins => ${minutes})`)),
        ),
      )
      .groupBy(o.consignmentId, c.ref)
      .orderBy(desc(failed), asc(c.ref));
  }

  /**
   * Removes at most `limit` of the company's updates sent before `before`; answers how many. One of a job that still has
   * an update failed or waiting stays: it tells "Send again" that a newer value went out (OutboxRepository cancelSuperseded).
   */
  async removeSent(companyId: string, before: Date, limit: number): Promise<number> {
    const { rowCount } = await db.execute(sql`
      DELETE FROM trucking_outbox WHERE id IN (
        SELECT s.id FROM trucking_outbox s
        WHERE s.company_id = ${companyId} AND s.status = 'sent' AND s.sent_at < ${before.toISOString()}
          AND NOT EXISTS (
            SELECT 1 FROM trucking_outbox u
            WHERE u.company_id = s.company_id AND u.shipment_id = s.shipment_id AND u.status IN ('pending', 'failed') AND u.deleted_at IS NULL)
        LIMIT ${limit})`);
    return rowCount ?? 0;
  }

  /** A deleted job: everything still owed to it (pending or failed) is cancelled. */
  async cancelForShipment(tx: Tx, companyId: string, shipmentId: string, why: string): Promise<number> {
    const rows = await tx
      .update(o)
      .set({ status: "cancelled", lockedUntil: null, lastError: why, updatedAt: new Date() })
      .where(and(eq(o.companyId, companyId), eq(o.shipmentId, shipmentId), inArray(o.status, ["pending", "failed"]), isNull(o.deletedAt)))
      .returning({ id: o.id });
    return rows.length;
  }
}

export const truckingOutboxRepository = new TruckingOutboxRepository();
