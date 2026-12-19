import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import {
  truckingHaulierLinkTable,
  truckingTripTable,
  type NewTruckingTripRecord,
  type TruckingHaulierLinkRecord,
  type TruckingTripRecord,
} from "../schemas/truckingConsignment.schema";
import type { TripKind, TripStatus } from "../interfaces/interfaces";
import type { TripStatusCount } from "../lib/tripQueues";

const t = truckingTripTable;
const l = truckingHaulierLinkTable;
const MAX_LIST = 1000;

export type TripValues = Partial<Omit<NewTruckingTripRecord, "id" | "companyId" | "version" | "createdAt">>;

/** What must still hold for a guarded trip write to go through. */
export interface TripGuard {
  version?: number;
  /** Not cancelled */
  live?: boolean;
  /** The transport order was sent */
  sent?: boolean;
  /** The haulier has not answered (confirmed or rejected) yet */
  unanswered?: boolean;
  /** Not confirmed yet (a rejection may be overruled by a recorded confirmation) */
  unconfirmed?: boolean;
  /** Not changed since it was last sent (Test Council S10-01: a changed order is sent again before it is confirmed) */
  orderUnchanged?: boolean;
}

function guardSql(g: TripGuard): SQL[] {
  const out: SQL[] = [];
  if (g.version !== undefined) out.push(eq(t.version, g.version));
  if (g.live) out.push(isNull(t.cancelledAt));
  if (g.sent) out.push(isNotNull(t.orderSentAt));
  if (g.unanswered) out.push(isNull(t.confirmedAt), isNull(t.rejectedAt));
  if (g.unconfirmed) out.push(isNull(t.confirmedAt));
  if (g.orderUnchanged) out.push(isNull(t.orderChangedAt));
  return out;
}

/** What the trips list is narrowed by. */
export interface TripListFilter {
  status?: TripStatus;
  /** Only this haulier's trips */
  haulierCustomerId?: string;
}

/** The company's live trips the filter matches: one rule for the list and for its count. */
function listClause(companyId: string, filter: TripListFilter): SQL {
  const clauses: SQL[] = [eq(t.companyId, companyId), isNull(t.deletedAt)];
  if (filter.status) clauses.push(eq(t.status, filter.status));
  if (filter.haulierCustomerId) clauses.push(eq(t.haulierCustomerId, filter.haulierCustomerId));
  return and(...clauses)!;
}

class TripRepository {
  async insert(tx: Tx, values: NewTruckingTripRecord): Promise<TruckingTripRecord> {
    const [row] = await tx.insert(t).values(values).returning();
    return row!;
  }

  async find(companyId: string, id: string, reader: Tx | typeof db = db): Promise<TruckingTripRecord | null> {
    const [row] = await reader.select().from(t).where(and(eq(t.companyId, companyId), eq(t.id, id), isNull(t.deletedAt)));
    return row ?? null;
  }

  async findMany(companyId: string, ids: string[], reader: Tx | typeof db = db): Promise<TruckingTripRecord[]> {
    if (!ids.length) return [];
    return reader.select().from(t).where(and(eq(t.companyId, companyId), inArray(t.id, ids), isNull(t.deletedAt)));
  }

  /** The trips list: by status and, when given, haulier, newest pick-up first (at most 1000; statusCounts, or count for one haulier, says how many there are). */
  async list(companyId: string, filter: TripListFilter): Promise<TruckingTripRecord[]> {
    return db.select().from(t).where(listClause(companyId, filter)).orderBy(desc(t.plannedPickupDate), desc(t.createdAt)).limit(MAX_LIST);
  }

  /** How many live trips `list` would hold without its limit. */
  async count(companyId: string, filter: TripListFilter): Promise<number> {
    const [row] = await db.select({ n: count() }).from(t).where(listClause(companyId, filter));
    return Number(row?.n ?? 0);
  }

  /**
   * The trips the Trucking bell may speak of (M7): live ones rejected by the haulier since `since`
   * and not confirmed after, or ordered and not confirmed with the pick-up on or before `until`.
   */
  async bellTrips(companyId: string, until: string, since: Date): Promise<TruckingTripRecord[]> {
    return db
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          isNull(t.deletedAt),
          isNull(t.cancelledAt),
          isNull(t.confirmedAt),
          isNotNull(t.orderSentAt),
          sql`((${t.rejectedAt} IS NOT NULL AND ${t.rejectedAt} >= ${since}) OR (${t.rejectedAt} IS NULL AND ${t.status} = 'ORDERED' AND ${t.plannedPickupDate} <= ${until}))`,
        ),
      )
      .orderBy(asc(t.plannedPickupDate))
      .limit(MAX_LIST);
  }

  /** Every trip counted by status, with how many of each are planned for pick-up on `day` (YYYY-MM-DD). */
  async statusCounts(companyId: string, day: string): Promise<TripStatusCount[]> {
    const rows = await db
      .select({ status: t.status, n: sql<number>`count(*)::int`, pickupToday: sql<number>`(count(*) filter (where ${t.plannedPickupDate} = ${day}))::int` })
      .from(t)
      .where(and(eq(t.companyId, companyId), isNull(t.deletedAt)))
      .groupBy(t.status);
    return rows.map((r) => ({ status: r.status, n: Number(r.n), pickupToday: Number(r.pickupToday) }));
  }

  /**
   * A haulier's trips whose transport order was sent and that are not cancelled (the haulier portal), newest first.
   * `view` narrows them in SQL before the limit, so open orders are never cut off by many done ones
   * (and the other way round). The test is loose on purpose - it keeps every trip that may be in the
   * view; the portal decides exactly (portalOrder.service isDone).
   */
  async forHaulier(companyId: string, haulierCustomerId: string, view: "open" | "done"): Promise<TruckingTripRecord[]> {
    const rejected = sql`(${t.rejectedAt} IS NOT NULL AND ${t.confirmedAt} IS NULL)`;
    // A live consignment of the trip (an FTL's own, a run's through its legs) still without a POD;
    // cancelled ones are no stop of the order.
    const podMissing = sql`EXISTS (
      SELECT 1 FROM trucking_consignment c
      WHERE c.deleted_at IS NULL AND c.cancelled_at IS NULL AND c.pod_received_at IS NULL
        AND (c.trip_id = ${t.id} OR c.id IN (SELECT g.consignment_id FROM trucking_leg g WHERE g.trip_id = ${t.id} AND g.deleted_at IS NULL)))`;
    const mayBeOpen = sql`NOT ${rejected} AND (${t.arrivedAt} IS NULL OR ${podMissing})`;
    const mayBeDone = sql`(${rejected} OR ${t.arrivedAt} IS NOT NULL OR NOT ${podMissing})`;
    return db
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          eq(t.haulierCustomerId, haulierCustomerId),
          isNull(t.deletedAt),
          isNull(t.cancelledAt),
          isNotNull(t.orderSentAt),
          view === "open" ? mayBeOpen : mayBeDone,
        ),
      )
      .orderBy(desc(t.plannedPickupDate), desc(t.createdAt))
      .limit(MAX_LIST);
  }

  /**
   * The full-truck trips a consignment was taken off (cancelled or swapped), newest first, whose order had been
   * sent: a haulier that was ordered to come and then replaced (Test Council S9-04).
   */
  async takenOffFor(companyId: string, consignmentId: string): Promise<TruckingTripRecord[]> {
    return db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.cancelledConsignmentId, consignmentId), isNotNull(t.cancelledAt), isNotNull(t.orderSentAt), isNull(t.deletedAt)))
      .orderBy(desc(t.cancelledAt));
  }

  /**
   * The cancelled full trucks with charges recorded for one of these bookings (lib/tripCharges): what the haulier is paid
   * for the cancellation and what the customer is charged count in the booking's margin, as in the Reports.
   */
  async chargedCancelledFor(companyId: string, consignmentIds: string[]): Promise<TruckingTripRecord[]> {
    if (!consignmentIds.length) return [];
    return db
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          eq(t.kind, "FTL"),
          isNotNull(t.cancelledAt),
          isNull(t.deletedAt),
          inArray(sql`${t.charges}->>'consignmentId'`, consignmentIds),
        ),
      );
  }

  /** The trip row locked FOR UPDATE until the caller's transaction ends (its legs are about to change). */
  async lock(tx: Tx, companyId: string, id: string): Promise<TruckingTripRecord | null> {
    const [row] = await tx.select().from(t).where(and(eq(t.companyId, companyId), eq(t.id, id), isNull(t.deletedAt))).for("update");
    return row ?? null;
  }

  /** The live LTL trips of a kind on a day (the planning board). */
  async listLtl(companyId: string, kind: TripKind, date: string): Promise<TruckingTripRecord[]> {
    return db
      .select()
      .from(t)
      .where(and(eq(t.companyId, companyId), isNull(t.deletedAt), isNull(t.cancelledAt), eq(t.kind, kind), eq(t.plannedPickupDate, date)))
      .orderBy(asc(t.createdAt));
  }

  /** Writes `values` when the guard still holds; bumps the version. Null when it no longer does. */
  async update(tx: Tx, companyId: string, id: string, values: TripValues, guard: TripGuard = {}): Promise<TruckingTripRecord | null> {
    const [row] = await tx
      .update(t)
      .set({ ...values, version: sql`${t.version} + 1`, updatedAt: new Date() })
      .where(and(eq(t.companyId, companyId), eq(t.id, id), isNull(t.deletedAt), ...guardSql(guard)))
      .returning();
    return row ?? null;
  }

  // ---- the haulier's link ----------------------------------------------------------------------

  /** A new link for the trip; the old live one is revoked first (one live link per trip). */
  /**
   * A new link for the order sent (again). The links already out stay live - the driver holds one
   * (Owl Council 3, T9) - and are carried as far as the new one; the haulier cannot change on a trip
   * (a swap cancels it, which revokes them).
   */
  async renewLink(tx: Tx, companyId: string, tripId: string, tokenHash: string, expiresAt: Date): Promise<TruckingHaulierLinkRecord> {
    await this.extendLink(tx, companyId, tripId, expiresAt);
    const [row] = await tx.insert(l).values({ companyId, tripId, tokenHash, expiresAt }).returning();
    return row!;
  }

  /**
   * The live link of the trip valid until `expiresAt` when it ran out sooner (a later pick-up
   * carries it further; it is never shortened). The link itself - its token - stays the same, so
   * the haulier's copy of the order keeps working. Null when there is no live link or it already
   * runs that long.
   */
  async extendLink(tx: Tx, companyId: string, tripId: string, expiresAt: Date): Promise<TruckingHaulierLinkRecord | null> {
    const [row] = await tx
      .update(l)
      .set({ expiresAt, updatedAt: new Date() })
      .where(and(eq(l.companyId, companyId), eq(l.tripId, tripId), isNull(l.revokedAt), isNull(l.deletedAt), lt(l.expiresAt, expiresAt)))
      .returning();
    return row ?? null;
  }

  async revokeLinks(tx: Tx, companyId: string, tripId: string): Promise<void> {
    const now = new Date();
    await tx
      .update(l)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(l.companyId, companyId), eq(l.tripId, tripId), isNull(l.revokedAt), isNull(l.deletedAt)));
  }

  /** The live link of a trip (for its expiry), if any. */
  /** The newest live link of the trip (an older one sent before stays live too, T9). */
  async liveLink(companyId: string, tripId: string): Promise<TruckingHaulierLinkRecord | null> {
    const [row] = await db
      .select()
      .from(l)
      .where(and(eq(l.companyId, companyId), eq(l.tripId, tripId), isNull(l.revokedAt), isNull(l.deletedAt)))
      .orderBy(desc(l.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** The link with this token hash, whatever its company (the public page knows no company). */
  async linkByHash(tokenHash: string): Promise<TruckingHaulierLinkRecord | null> {
    const [row] = await db.select().from(l).where(and(eq(l.tokenHash, tokenHash), isNull(l.deletedAt)));
    return row ?? null;
  }
}

export const tripRepository = new TripRepository();
