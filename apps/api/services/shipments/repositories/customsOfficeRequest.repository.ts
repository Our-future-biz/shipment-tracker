import { and, desc, eq, gte, inArray, isNull, ne, notLike, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { overtakenAnswer } from "../lib/customsOffice";
import { SELF_CLOSED_MARK } from "../lib/selfClosed";
import {
  customsOfficeRequestTable as requests,
  type CustomsOfficeRequestRecord,
  type CustomsOfficeRequestStatus,
  type NewCustomsOfficeRequestRecord,
} from "../schemas/customsOfficeRequest.schema";
import { shipmentTable } from "../schemas/shipment.schema";

/** A request with what the lists say about its shipment (as the shipment is now). */
export type CustomsOfficeRequestRow = CustomsOfficeRequestRecord & { jobNumber: string | null; customer: string };

// Only requests of live shipments are listed: a deleted shipment's request has nothing left to answer.
const live = (companyId: string) =>
  and(eq(requests.companyId, companyId), isNull(requests.deletedAt), isNull(shipmentTable.deletedAt));

const withShipment = () =>
  db
    .select({ request: requests, jobNumber: shipmentTable.jobNumber, customer: shipmentTable.customer })
    .from(requests)
    .innerJoin(shipmentTable, and(eq(shipmentTable.id, requests.shipmentId), eq(shipmentTable.companyId, requests.companyId)));

type Joined = { request: CustomsOfficeRequestRecord; jobNumber: string | null; customer: string };
const flat = (r: Joined): CustomsOfficeRequestRow => ({ ...r.request, jobNumber: r.jobNumber, customer: r.customer });

class CustomsOfficeRequestRepository {
  /** The new request; null when one is already waiting for the shipment. */
  async create(values: NewCustomsOfficeRequestRecord): Promise<CustomsOfficeRequestRecord | null> {
    const [row] = await db
      .insert(requests)
      .values(values)
      .onConflictDoNothing({
        target: [requests.companyId, requests.shipmentId],
        where: sql`status = 'pending' AND deleted_at IS NULL`,
      })
      .returning();
    return row ?? null;
  }

  async get(id: string, companyId: string): Promise<CustomsOfficeRequestRow | null> {
    const [row] = await withShipment().where(and(live(companyId), eq(requests.id, id))).limit(1);
    return row ? flat(row) : null;
  }

  /** The shipment's newest request, whatever became of it. */
  async latestForShipment(shipmentId: string, companyId: string): Promise<CustomsOfficeRequestRow | null> {
    const [row] = await withShipment()
      .where(and(live(companyId), eq(requests.shipmentId, shipmentId)))
      .orderBy(desc(requests.requestedAt))
      .limit(1);
    return row ? flat(row) : null;
  }

  /** The Approvals tab: everything waiting, and the newest `limit` answered since `since` (they never push out one that waits). */
  async listForManagers(companyId: string, since: Date, limit: number): Promise<CustomsOfficeRequestRow[]> {
    const waiting = await withShipment().where(and(live(companyId), eq(requests.status, "pending"))).orderBy(desc(requests.requestedAt));
    const answered = await withShipment()
      .where(and(live(companyId), ne(requests.status, "pending"), gte(requests.decidedAt, since)))
      .orderBy(desc(requests.requestedAt))
      .limit(limit);
    return [...waiting, ...answered].map(flat);
  }

  /**
   * A request still waiting for a shipment whose office or procedure is no longer the one asked about ends by itself,
   * with a true answer to whoever asked (lib/customsOffice overtakenAnswer). `by`: who changed the shipment - nobody
   * when it is only found now. In the change's write turn when `tx` is given. Whether one ended.
   */
  async closeOvertaken(
    shipment: { id: string; companyId: string; customsProcedure: string; customsOffice: string },
    by: { id: string; name: string } | null,
    tx?: Tx,
  ): Promise<boolean> {
    let ended = false;
    const waiting = and(eq(requests.companyId, shipment.companyId), eq(requests.shipmentId, shipment.id), eq(requests.status, "pending"), isNull(requests.deletedAt));
    for (const request of await (tx ?? db).select().from(requests).where(waiting)) {
      const answer = overtakenAnswer(request, shipment, by?.name ?? "");
      if (!answer) continue;
      const now = new Date();
      await (tx ?? db)
        .update(requests)
        .set({ ...answer, decidedById: by?.id ?? null, decidedByName: by?.name ?? "", decidedAt: now, updatedAt: now })
        .where(and(waiting, eq(requests.id, request.id)));
      ended = true;
    }
    return ended;
  }

  /** The bell: answers to this user's own requests, not opened yet or opened since `seenSince`. */
  async answersFor(companyId: string, userId: string, seenSince: Date, limit: number): Promise<CustomsOfficeRequestRow[]> {
    const rows = await withShipment()
      .where(
        and(
          live(companyId),
          eq(requests.requestedById, userId),
          ne(requests.status, "pending"),
          or(isNull(requests.answerSeenAt), gte(requests.answerSeenAt, seenSince)),
        ),
      )
      .orderBy(desc(requests.decidedAt))
      .limit(limit);
    return rows.map(flat);
  }

  /** Answers a request still waiting; null when someone else answered it first. */
  async answer(
    id: string,
    companyId: string,
    answer: { status: Exclude<CustomsOfficeRequestStatus, "pending">; decidedById: string; decidedByName: string; decidedAt: Date; comment: string },
  ): Promise<CustomsOfficeRequestRecord | null> {
    const [row] = await db
      .update(requests)
      .set({ ...answer, updatedAt: new Date() })
      .where(and(eq(requests.id, id), eq(requests.companyId, companyId), eq(requests.status, "pending"), isNull(requests.deletedAt)))
      .returning();
    return row ?? null;
  }

  /** Takes an answer back, when what it was to do could not be done. */
  async reopen(id: string, companyId: string): Promise<void> {
    await db
      .update(requests)
      .set({ status: "pending", decidedById: null, decidedByName: "", decidedAt: null, comment: "", updatedAt: new Date() })
      .where(and(eq(requests.id, id), eq(requests.companyId, companyId)));
  }

  /** The one who asked opened the answer. Only theirs, only once. */
  async markSeen(id: string, companyId: string, userId: string, at: Date): Promise<void> {
    await db
      .update(requests)
      .set({ answerSeenAt: at, updatedAt: at })
      .where(
        and(
          eq(requests.id, id),
          eq(requests.companyId, companyId),
          eq(requests.requestedById, userId),
          ne(requests.status, "pending"),
          isNull(requests.answerSeenAt),
        ),
      );
  }

  /**
   * The company's Customs Office requests a manager answered since `since`, the newest answer first, each
   * with its job's number: for the audit line of Shipments → Managers. A deleted job's are among
   * them - what was decided was decided. One that ended by itself is not: no manager answered it (lib/selfClosed).
   */
  async decidedSince(companyId: string, since: Date, limit: number) {
    const rows = await withShipment()
      .where(and(eq(requests.companyId, companyId), isNull(requests.deletedAt), ne(requests.status, "pending"), gte(requests.decidedAt, since), notLike(requests.comment, `${SELF_CLOSED_MARK}%`)))
      .orderBy(desc(requests.decidedAt))
      .limit(limit);
    return rows.map(flat);
  }

  /** The requests still waiting on these shipments and since when: one query for Shipments → Managers' cards. */
  async waitingByShipmentIds(shipmentIds: readonly string[], companyId: string): Promise<{ shipmentId: string; requestedAt: Date }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ shipmentId: requests.shipmentId, requestedAt: requests.requestedAt })
      .from(requests)
      .where(and(eq(requests.companyId, companyId), inArray(requests.shipmentId, [...shipmentIds]), eq(requests.status, "pending"), isNull(requests.deletedAt)));
  }
}

export const customsOfficeRequestRepository = new CustomsOfficeRequestRepository();
