import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { shipmentPushOutboxTable, type NewShipmentPushOutboxRecord, type ShipmentPushOutboxRecord } from "../schemas/shipmentPushOutbox.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { OutboxRepository } from "../../../lib/outbox/outboxRepository";

const o = shipmentPushOutboxTable;

// The shipment changes owed to Trucking, the gate and Invoicing (schemas/shipmentPushOutbox). Claiming
// and settling come from the shared OutboxRepository; one shipment's changes to each target go out in
// the order made, so a later change never overtakes an earlier one - and Trucking or the gate down
// does not hold up a new customer's billing currency.
class ShipmentPushOutboxRepository extends OutboxRepository<typeof shipmentPushOutboxTable> {
  constructor() {
    super(db, shipmentPushOutboxTable, "shipment_push_outbox", { orderKey: ["shipment_id", "target"], sentAfterCancelNote: "sent just before it was cancelled" });
  }

  /** Writes the rows in the shipment write's transaction. */
  async enqueue(tx: Tx, rows: NewShipmentPushOutboxRecord[]): Promise<void> {
    if (rows.length) await tx.insert(o).values(rows);
  }

  /** The changes that failed for good, of the company or of one shipment, oldest first; a deleted shipment's are moot. */
  async failedOf(companyId: string, shipmentId?: string): Promise<ShipmentPushOutboxRecord[]> {
    const live = sql`EXISTS (SELECT 1 FROM ${shipmentTable} s WHERE s.id = ${o.shipmentId} AND s.company_id = ${companyId} AND s.deleted_at IS NULL)`;
    return this.failedWhere(companyId, and(live, shipmentId ? eq(o.shipmentId, shipmentId) : undefined));
  }

  // Takes up to `limit` due rows; with `shipmentId`, only that shipment's (the send straight after its write).
  async claimDue(limit: number, shipmentId?: string): Promise<ShipmentPushOutboxRecord[]> {
    const ids = await this.claimDueRows(limit, shipmentId ? sql`AND x.shipment_id = ${shipmentId}` : sql``);
    if (!ids.length) return [];
    return db.select().from(o).where(inArray(o.id, ids)).orderBy(asc(o.createdAt), asc(o.id));
  }
}

export const shipmentPushOutboxRepository = new ShipmentPushOutboxRepository();
