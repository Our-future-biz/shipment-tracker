import { and, eq, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { truckingConsignmentTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingEventTable, type TruckingEventPayload } from "../schemas/truckingEvent.schema";
import { truckingOutboxTable } from "../schemas/truckingOutbox.schema";
import { truckingPortalSessionTable } from "../schemas/portal.schema";
import { truckingRetentionRunTable } from "../schemas/truckingRetentionRun.schema";
import type { RetentionRun } from "../interfaces/interfaces";
import type { AvizaceRecord } from "../interfaces/avizace.interfaces";
import type { ReturnRecord, Stop } from "../interfaces/interfaces";

const c = truckingConsignmentTable;
const t = truckingTripTable;
const e = truckingEventTable;
const o = truckingOutboxTable;
const ps = truckingPortalSessionTable;
const rr = truckingRetentionRunTable;

export interface ContactRow {
  id: string;
  pickup: Stop;
  delivery: Stop;
  avizace: AvizaceRecord | null;
  /** Goods sent back to the sender after loading: it keeps the consignee's stop as it was, contact and all */
  returned: ReturnRecord | null;
}

/** What is past its period, and what is kept all the same. */
export interface RetentionRule {
  /** Finished before this */
  cut: Date;
  /** An exception closed since then still keeps its booking */
  keepSince: Date;
  /** Jobs with a claim open, or closed since then */
  heldJobs: readonly string[];
}

const contactColumns = { id: c.id, pickup: c.pickup, delivery: c.delivery, avizace: c.avizace, returned: c.returned };

// The retention job's reads and writes (Owl Council 3, D29): what is past its period and still holds
// personal data, and the clearing itself - one company at a time, every read and write scoped to it.
// Written as the job, never through the version-checked paths a user's save takes - the clearing bumps
// the version, so a screen opened before it cannot write the old contacts back.
class RetentionRepository {
  /**
   * Every company with Trucking data the job may have to clear: bookings, trips, portal logins or Trucking settings.
   * The one read across companies, so the job can go company by company.
   */
  async companiesWithData(): Promise<string[]> {
    const { rows } = await db.execute<{ company_id: string }>(sql`
      SELECT company_id FROM trucking_consignment
      UNION SELECT company_id FROM trucking_trip
      UNION SELECT company_id FROM trucking_portal_session
      UNION SELECT company_id FROM trucking_settings WHERE deleted_at IS NULL
      ORDER BY 1`);
    return rows.map((r) => String(r.company_id));
  }

  /**
   * The company's bookings finished (delivered, cancelled or deleted) before `cut` that the job has not cleared yet, or
   * that hold a stop, delivery notice or returned consignee contact again since: a booking whose stops hold none may still
   * have them in its history, and a returned one in the consignee's stop it keeps. Not those with a delivery exception
   * open or closed since `keepSince`, nor of the jobs in `heldJobs` (a claim in their claims file; Owl Council 4, K24).
   */
  async consignmentsToClear(companyId: string, { cut, keepSince, heldJobs }: RetentionRule, limit: number): Promise<{ id: string }[]> {
    return db
      .select({ id: c.id })
      .from(c)
      .where(and(this.pastPeriod(companyId, cut, keepSince), heldJobs.length ? notInArray(c.shipmentId, [...heldJobs]) : undefined))
      .orderBy(c.id)
      .limit(limit);
  }

  /** The jobs of those bookings: their claims files are asked before anything is cleared. */
  async jobsToClear(companyId: string, cut: Date, keepSince: Date): Promise<string[]> {
    const rows = await db.selectDistinct({ shipmentId: c.shipmentId }).from(c).where(this.pastPeriod(companyId, cut, keepSince));
    return rows.map((r) => r.shipmentId);
  }

  private pastPeriod(companyId: string, cut: Date, keepSince: Date) {
    const finished = sql`coalesce(${c.deliveredAt}, ${c.cancelledAt}, ${c.deletedAt})`;
    const holds = sql`(coalesce(${c.pickup}->>'contactName', '') <> '' OR coalesce(${c.pickup}->>'contactPhone', '') <> ''
      OR coalesce(${c.delivery}->>'contactName', '') <> '' OR coalesce(${c.delivery}->>'contactPhone', '') <> ''
      OR coalesce(${c.avizace}->>'contact', '') <> ''
      OR coalesce(${c.returned}->'delivery'->>'contactName', '') <> '' OR coalesce(${c.returned}->'delivery'->>'contactPhone', '') <> '')`;
    // An exception not closed, or closed since `keepSince`, keeps them: whoever asks about the damage asks who was there (Owl Council 4, K24).
    const held = sql`(${c.deletedAt} IS NULL AND EXISTS (SELECT 1 FROM trucking_exception ex WHERE ex.company_id = ${c.companyId} AND ex.consignment_id = ${c.id}
      AND ex.deleted_at IS NULL AND (ex.closed_at IS NULL OR ex.closed_at >= ${keepSince.toISOString()})))`;
    return and(eq(c.companyId, companyId), sql`${finished} < ${cut.toISOString()}`, or(isNull(c.personalDataClearedAt), holds), sql`NOT ${held}`);
  }

  /**
   * These bookings' contacts as they are now, their rows locked until the transaction ends (Test
   * Council S10-10: the job wrote back whole stops it had read before its transaction, so a note or
   * a reference a colleague saved in between was lost without a word).
   */
  async lockContacts(tx: Tx, companyId: string, ids: string[]): Promise<ContactRow[]> {
    if (!ids.length) return [];
    return tx
      .select(contactColumns)
      .from(c)
      .where(and(eq(c.companyId, companyId), inArray(c.id, ids)))
      .orderBy(c.id)
      .for("update");
  }

  async clearConsignment(tx: Tx, companyId: string, row: ContactRow, now: Date): Promise<void> {
    await tx
      .update(c)
      .set({ pickup: row.pickup, delivery: row.delivery, avizace: row.avizace, returned: row.returned, personalDataClearedAt: now, updatedAt: now, version: sql`${c.version} + 1` })
      .where(and(eq(c.companyId, companyId), eq(c.id, row.id)));
  }

  /**
   * Trips made before `cut` that still hold a driver's name or phone, and are done with: cancelled
   * or deleted before `cut`, or every booking on them (FTL or by its legs) finished before `cut` and cleared itself: one
   * held by a claim or an exception holds its driver too. So does an exception of the trip itself (a no-show of one cancelled).
   */
  async tripsWithDriver(companyId: string, cut: Date, keepSince: Date, limit: number): Promise<{ id: string }[]> {
    const at = cut.toISOString();
    // A booking on the trip not finished, or finished on or after `cut`, keeps the trip's driver.
    const stillLive = sql`EXISTS (SELECT 1 FROM trucking_consignment x WHERE x.company_id = ${t.companyId} AND x.trip_id = ${t.id}
        AND (x.personal_data_cleared_at IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) >= ${at}))
      OR EXISTS (SELECT 1 FROM trucking_leg lg JOIN trucking_consignment x ON x.id = lg.consignment_id AND x.company_id = lg.company_id
        WHERE lg.company_id = ${t.companyId} AND lg.trip_id = ${t.id} AND lg.deleted_at IS NULL
        AND (x.personal_data_cleared_at IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) >= ${at}))`;
    const inDispute = sql`EXISTS (SELECT 1 FROM trucking_exception ex WHERE ex.company_id = ${t.companyId} AND (ex.trip_id = ${t.id} OR ex.claim_target_id = ${t.id})
      AND ex.deleted_at IS NULL AND (ex.closed_at IS NULL OR ex.closed_at >= ${keepSince.toISOString()}))`;
    return db
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          or(sql`${t.driverName} <> ''`, sql`${t.driverPhone} <> ''`),
          lt(t.createdAt, cut),
          sql`NOT ${inDispute}`,
          or(lt(t.cancelledAt, cut), lt(t.deletedAt, cut), and(isNull(t.cancelledAt), isNull(t.deletedAt), sql`NOT (${stillLive})`)),
        ),
      )
      .orderBy(t.id)
      .limit(limit);
  }

  async clearTrip(tx: Tx, companyId: string, id: string, now: Date): Promise<void> {
    await tx
      .update(t)
      .set({ driverName: "", driverPhone: "", personalDataClearedAt: now, updatedAt: now, version: sql`${t.version} + 1` })
      .where(and(eq(t.companyId, companyId), eq(t.id, id)));
  }

  /** The company's history of these bookings and trips. */
  async eventsOf(tx: Tx, companyId: string, consignmentIds: string[], tripIds: string[]): Promise<{ id: string; kind: string; payload: TruckingEventPayload }[]> {
    const conds = [...(consignmentIds.length ? [inArray(e.consignmentId, consignmentIds)] : []), ...(tripIds.length ? [inArray(e.tripId, tripIds)] : [])];
    if (!conds.length) return [];
    return tx
      .select({ id: e.id, kind: e.kind, payload: e.payload })
      .from(e)
      .where(and(eq(e.companyId, companyId), or(...conds)));
  }

  /**
   * The append-only history lets the retention job - and only it - rewrite an entry's payload
   * (migration 0030): the transaction says so, and the guard checks nothing else changes.
   */
  async allowHistoryScrub(tx: Tx): Promise<void> {
    await tx.execute(sql`SELECT set_config('trucking.retention', 'on', true)`);
  }

  async rewriteEvent(tx: Tx, companyId: string, id: string, payload: TruckingEventPayload): Promise<void> {
    await tx
      .update(e)
      .set({ payload })
      .where(and(eq(e.companyId, companyId), eq(e.id, id)));
  }

  /** Delivery notices already sent to these bookings' jobs. */
  async sentAdvice(tx: Tx, companyId: string, consignmentIds: string[]): Promise<{ id: string; payload: { at: string; text: string } }[]> {
    if (!consignmentIds.length) return [];
    const rows = await tx
      .select({ id: o.id, payload: o.payload })
      .from(o)
      .where(and(eq(o.companyId, companyId), inArray(o.consignmentId, consignmentIds), eq(o.kind, "delivery_advice"), sql`${o.status} <> 'pending'`));
    return rows as { id: string; payload: { at: string; text: string } }[];
  }

  async rewriteAdvice(tx: Tx, companyId: string, id: string, payload: { at: string; text: string }, now: Date): Promise<void> {
    await tx
      .update(o)
      .set({ payload, updatedAt: now })
      .where(and(eq(o.companyId, companyId), eq(o.id, id)));
  }

  /** The company's portal logins made before `cut` that still keep an IP address or browser: cleared; how many. */
  async clearSessions(companyId: string, cut: Date): Promise<number> {
    const rows = await db
      .update(ps)
      .set({ ip: "", userAgent: "" })
      .where(and(eq(ps.companyId, companyId), lt(ps.createdAt, cut), or(sql`${ps.ip} <> ''`, sql`${ps.userAgent} <> ''`)))
      .returning({ id: ps.id });
    return rows.length;
  }

  /** The company's run, in its own table: never on the settings row, whose updatedAt and version mean a manager's save. */
  async recordRun(companyId: string, run: RetentionRun): Promise<void> {
    const lastRunAt = new Date(run.at);
    await db.insert(rr).values({ companyId, lastRunAt, run }).onConflictDoUpdate({ target: rr.companyId, set: { lastRunAt, run } });
  }

  /** The company's last run as recorded in its own table (runs before it are on the settings row). */
  async lastRun(companyId: string): Promise<RetentionRun | null> {
    const [row] = await db.select({ run: rr.run }).from(rr).where(eq(rr.companyId, companyId));
    return row?.run ?? null;
  }
}

export const retentionRepository = new RetentionRepository();
