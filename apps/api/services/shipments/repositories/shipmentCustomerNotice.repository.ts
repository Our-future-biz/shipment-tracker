import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { datesToTell } from "../lib/customerNotice";
import { shipmentTable } from "../schemas/shipment.schema";
import { shipmentCustomerNoticeTable as t, type NewShipmentCustomerNoticeRecord, type ShipmentCustomerNoticeRecord } from "../schemas/shipmentCustomerNotice.schema";

/** A notice to write on a shipment, all but the dates it keeps a copy of (they are its shipment's). */
export type NoticeToWrite = Pick<NewShipmentCustomerNoticeRecord, "shipmentId" | "kind" | "channel" | "toldTo" | "subject" | "note" | "toldById"> & {
  /** The ETA the message gave, where it is not the shipment's own. Left out: the shipment's. */
  etaPod?: string | null;
};

class ShipmentCustomerNoticeRepository extends TenantRepository<typeof t> {
  constructor() {
    super(db, t, "shipment_customer_notice");
  }

  /** What the customer was told about a shipment, the latest first. */
  async listByShipmentId(shipmentId: string, companyId: string, limit: number): Promise<ShipmentCustomerNoticeRecord[]> {
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.shipmentId, shipmentId), isNull(t.deletedAt)))
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(limit);
  }

  /** These shipments' notices of one kind, all of them, the latest first: who told the customer what, and when. One left out would read as "not told". */
  async ofKind(shipmentIds: readonly string[], kind: string, companyId: string): Promise<ShipmentCustomerNoticeRecord[]> {
    return this.ofKinds(shipmentIds, [kind], companyId);
  }

  /** The same of several kinds, in one read. */
  async ofKinds(shipmentIds: readonly string[], kinds: readonly string[], companyId: string): Promise<ShipmentCustomerNoticeRecord[]> {
    if (shipmentIds.length === 0) return [];
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, [...shipmentIds]), inArray(t.kind, [...kinds]), isNull(t.deletedAt)))
      .orderBy(desc(t.createdAt), desc(t.id));
  }

  /**
   * Writes these notices together, all or none (a sailing's customers told at once, Council Outlay
   * 14, C6): one insert in one transaction, so a failure leaves none of them written and a second
   * try writes no copy. Each keeps the dates of its shipment as they stand (lib/customerNotice
   * datesToTell). Only the company's live shipments take one: null, with nothing written, when one
   * of them is not found. The shipments' rows are locked first, so two recordings of the same
   * shipments take turns. With `seenLatest` - the id of each shipment's latest notice of that kind
   * as the caller read it, none for none - a shipment whose latest notice is another one by then was
   * told meanwhile (a double click, a colleague): it gets no second one. Answers the notices written.
   */
  async createForShipments(companyId: string, notices: readonly NoticeToWrite[], seenLatest?: ReadonlyMap<string, string>): Promise<NoticeToWrite[] | null> {
    if (notices.length === 0) return [];
    return this.db.transaction(async (tx) => {
      const ids = [...new Set(notices.map((n) => n.shipmentId))];
      const shipments = await tx
        .select({ id: shipmentTable.id, estimatedArrival: shipmentTable.estimatedArrival, etaWarehouse: shipmentTable.etaWarehouse, plannedDeliveryDate: shipmentTable.plannedDeliveryDate })
        .from(shipmentTable)
        .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, ids), isNull(shipmentTable.deletedAt)))
        // Always in the same order, so two recordings of overlapping shipments never wait on each other in a circle.
        .orderBy(shipmentTable.id)
        .for("update");
      if (shipments.length !== ids.length) return null;
      let toWrite = [...notices];
      if (seenLatest) {
        const latest = await tx
          .selectDistinctOn([t.shipmentId, t.kind], { shipmentId: t.shipmentId, kind: t.kind, id: t.id })
          .from(t)
          .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, ids), inArray(t.kind, [...new Set(notices.map((n) => n.kind))]), isNull(t.deletedAt)))
          .orderBy(t.shipmentId, t.kind, desc(t.createdAt), desc(t.id));
        const now = new Map(latest.map((r) => [`${r.shipmentId}|${r.kind}`, r.id]));
        toWrite = toWrite.filter((n) => (now.get(`${n.shipmentId}|${n.kind}`) ?? null) === (seenLatest.get(n.shipmentId) ?? null));
      }
      if (toWrite.length === 0) return [];
      const byId = new Map(shipments.map((s) => [s.id, s]));
      await tx.insert(t).values(toWrite.map(({ etaPod, ...n }) => ({ ...n, companyId, ...datesToTell(byId.get(n.shipmentId)!), ...(etaPod === undefined ? {} : { etaPod }) })));
      return toWrite;
    });
  }

  /**
   * Writes one notice unless its customer was told the same already: a notice of its kind made since `since` (null: ever)
   * whose latest is not the one the person was shown (`seenId`, "" for none). The shipment's row is locked first, as in
   * createForShipments, so of two recordings at one moment the second sees the first. The notice written, or the one
   * found (`told`) with nothing written; null when the shipment is not found. With `byDates`, a latest one that told other
   * dates is not the same: a new ETA is news again.
   */
  async createUnlessTold(companyId: string, notice: Omit<NewShipmentCustomerNoticeRecord, "companyId">, since: Date | null, seenId: string, byDates = false): Promise<{ row: ShipmentCustomerNoticeRecord } | { told: ShipmentCustomerNoticeRecord } | null> {
    return this.db.transaction(async (tx) => {
      const [shipment] = await tx
        .select({ id: shipmentTable.id })
        .from(shipmentTable)
        .where(and(eq(shipmentTable.companyId, companyId), eq(shipmentTable.id, notice.shipmentId), isNull(shipmentTable.deletedAt)))
        .for("update");
      if (!shipment) return null;
      const [told] = await tx
        .select()
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.shipmentId, notice.shipmentId), eq(t.kind, notice.kind), isNull(t.deletedAt), since ? gte(t.createdAt, since) : undefined))
        .orderBy(desc(t.createdAt), desc(t.id))
        .limit(1);
      const news = byDates && told && (["etaPod", "etaWarehouse", "plannedDelivery"] as const).some((key) => told[key] !== (notice[key] ?? null));
      if (told && !news && told.id !== seenId) return { told };
      const [row] = await tx.insert(t).values({ ...notice, companyId }).returning();
      return { row: row! };
    });
  }

  /** Each of these shipments' latest notice. */
  async latestPerShipment(shipmentIds: readonly string[], companyId: string): Promise<Map<string, ShipmentCustomerNoticeRecord>> {
    if (shipmentIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([t.shipmentId])
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.shipmentId, [...shipmentIds]), isNull(t.deletedAt)))
      .orderBy(t.shipmentId, desc(t.createdAt));
    return new Map(rows.map((r) => [r.shipmentId, r]));
  }
}

export const shipmentCustomerNoticeRepository = new ShipmentCustomerNoticeRepository();
