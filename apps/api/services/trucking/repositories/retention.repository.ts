import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { truckingConsignmentTable, truckingTripTable } from "../schemas/truckingConsignment.schema";
import { truckingEventTable, type TruckingEventPayload } from "../schemas/truckingEvent.schema";
import { truckingOutboxTable } from "../schemas/truckingOutbox.schema";
import { truckingPortalSessionTable } from "../schemas/portal.schema";
import { truckingSettingsTable } from "../schemas/truckingSettings.schema";
import type { RetentionRun } from "../interfaces/interfaces";
import type { AvizaceRecord } from "../interfaces/avizace.interfaces";
import type { Stop } from "../interfaces/interfaces";

const c = truckingConsignmentTable;
const t = truckingTripTable;
const e = truckingEventTable;
const o = truckingOutboxTable;
const ps = truckingPortalSessionTable;
const st = truckingSettingsTable;

export interface ContactRow {
  id: string;
  companyId: string;
  pickup: Stop;
  delivery: Stop;
  avizace: AvizaceRecord | null;
}

const companyIs = (col: typeof c.companyId | typeof t.companyId, companyId: string | null) => (companyId ? eq(col, companyId) : undefined);

// The retention job's reads and writes (Owl Council 3, D29): what is past its period and still holds
// personal data, and the clearing itself. Written as the job, never through the version-checked
// paths a user's save takes - the clearing bumps the version, so a screen opened before it cannot
// write the old contacts back.
class RetentionRepository {
  /** Bookings finished (delivered, cancelled or deleted) before `cut` that still hold a stop or delivery notice contact. */
  async consignmentsWithContacts(cut: Date, companyId: string | null, limit: number): Promise<ContactRow[]> {
    const finished = sql`coalesce(${c.deliveredAt}, ${c.cancelledAt}, ${c.deletedAt})`;
    const holds = sql`(coalesce(${c.pickup}->>'contactName', '') <> '' OR coalesce(${c.pickup}->>'contactPhone', '') <> ''
      OR coalesce(${c.delivery}->>'contactName', '') <> '' OR coalesce(${c.delivery}->>'contactPhone', '') <> ''
      OR coalesce(${c.avizace}->>'contact', '') <> '')`;
    return db
      .select({ id: c.id, companyId: c.companyId, pickup: c.pickup, delivery: c.delivery, avizace: c.avizace })
      .from(c)
      .where(and(sql`${finished} < ${cut.toISOString()}`, holds, companyIs(c.companyId, companyId)))
      .orderBy(c.id)
      .limit(limit);
  }

  /**
   * These bookings' contacts as they are now, their rows locked until the transaction ends (Test
   * Council S10-10: the job wrote back whole stops it had read before its transaction, so a note or
   * a reference a colleague saved in between was lost without a word).
   */
  async lockContacts(tx: Tx, ids: string[]): Promise<ContactRow[]> {
    if (!ids.length) return [];
    return tx
      .select({ id: c.id, companyId: c.companyId, pickup: c.pickup, delivery: c.delivery, avizace: c.avizace })
      .from(c)
      .where(inArray(c.id, ids))
      .orderBy(c.id)
      .for("update");
  }

  async clearConsignment(tx: Tx, row: Pick<ContactRow, "id" | "pickup" | "delivery" | "avizace">, now: Date): Promise<void> {
    await tx
      .update(c)
      .set({ pickup: row.pickup, delivery: row.delivery, avizace: row.avizace, personalDataClearedAt: now, updatedAt: now, version: sql`${c.version} + 1` })
      .where(eq(c.id, row.id));
  }

  /**
   * Trips made before `cut` that still hold a driver's name or phone, and are done with: cancelled
   * or deleted before `cut`, or every booking on them (FTL or by its legs) finished before `cut`.
   */
  async tripsWithDriver(cut: Date, companyId: string | null, limit: number): Promise<{ id: string; companyId: string }[]> {
    const at = cut.toISOString();
    // A booking on the trip not finished, or finished on or after `cut`, keeps the trip's driver.
    const stillLive = sql`EXISTS (SELECT 1 FROM trucking_consignment x WHERE x.trip_id = ${t.id}
        AND (coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) >= ${at}))
      OR EXISTS (SELECT 1 FROM trucking_leg lg JOIN trucking_consignment x ON x.id = lg.consignment_id WHERE lg.trip_id = ${t.id} AND lg.deleted_at IS NULL
        AND (coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) IS NULL OR coalesce(x.delivered_at, x.cancelled_at, x.deleted_at) >= ${at}))`;
    return db
      .select({ id: t.id, companyId: t.companyId })
      .from(t)
      .where(
        and(
          or(sql`${t.driverName} <> ''`, sql`${t.driverPhone} <> ''`),
          lt(t.createdAt, cut),
          or(lt(t.cancelledAt, cut), lt(t.deletedAt, cut), and(isNull(t.cancelledAt), isNull(t.deletedAt), sql`NOT (${stillLive})`)),
          companyIs(t.companyId, companyId),
        ),
      )
      .orderBy(t.id)
      .limit(limit);
  }

  async clearTrip(tx: Tx, id: string, now: Date): Promise<void> {
    await tx.update(t).set({ driverName: "", driverPhone: "", personalDataClearedAt: now, updatedAt: now, version: sql`${t.version} + 1` }).where(eq(t.id, id));
  }

  /** The history of these bookings and trips. */
  async eventsOf(tx: Tx, consignmentIds: string[], tripIds: string[]): Promise<{ id: string; companyId: string; kind: string; payload: TruckingEventPayload }[]> {
    const conds = [...(consignmentIds.length ? [inArray(e.consignmentId, consignmentIds)] : []), ...(tripIds.length ? [inArray(e.tripId, tripIds)] : [])];
    if (!conds.length) return [];
    return tx.select({ id: e.id, companyId: e.companyId, kind: e.kind, payload: e.payload }).from(e).where(or(...conds));
  }

  /**
   * The append-only history lets the retention job - and only it - rewrite an entry's payload
   * (migration 0030): the transaction says so, and the guard checks nothing else changes.
   */
  async allowHistoryScrub(tx: Tx): Promise<void> {
    await tx.execute(sql`SELECT set_config('trucking.retention', 'on', true)`);
  }

  async rewriteEvent(tx: Tx, id: string, payload: TruckingEventPayload): Promise<void> {
    await tx.update(e).set({ payload }).where(eq(e.id, id));
  }

  /** Delivery notices already sent to these bookings' jobs. */
  async sentAdvice(tx: Tx, consignmentIds: string[]): Promise<{ id: string; payload: { at: string; text: string } }[]> {
    if (!consignmentIds.length) return [];
    const rows = await tx
      .select({ id: o.id, payload: o.payload })
      .from(o)
      .where(and(inArray(o.consignmentId, consignmentIds), eq(o.kind, "delivery_advice"), sql`${o.status} <> 'pending'`));
    return rows as { id: string; payload: { at: string; text: string } }[];
  }

  async rewriteAdvice(tx: Tx, id: string, payload: { at: string; text: string }, now: Date): Promise<void> {
    await tx.update(o).set({ payload, updatedAt: now }).where(eq(o.id, id));
  }

  /** Portal logins made before `cut` that still keep an IP address or browser: cleared, per company. */
  async clearSessions(cut: Date, companyId: string | null): Promise<Map<string, number>> {
    const rows = await db
      .update(ps)
      .set({ ip: "", userAgent: "" })
      .where(and(lt(ps.createdAt, cut), or(sql`${ps.ip} <> ''`, sql`${ps.userAgent} <> ''`), companyId ? eq(ps.companyId, companyId) : undefined))
      .returning({ companyId: ps.companyId });
    const out = new Map<string, number>();
    for (const r of rows) out.set(r.companyId, (out.get(r.companyId) ?? 0) + 1);
    return out;
  }

  /** The companies with Trucking settings (where a run is recorded). */
  async companies(companyId: string | null): Promise<string[]> {
    const rows = await db
      .select({ companyId: st.companyId })
      .from(st)
      .where(and(isNull(st.deletedAt), companyId ? eq(st.companyId, companyId) : undefined));
    return rows.map((r) => r.companyId);
  }

  /** The run recorded on the company's settings (not a settings save: the version stays). */
  async recordRun(companyId: string, run: RetentionRun): Promise<void> {
    await db
      .update(st)
      .set({ retentionRun: run })
      .where(and(eq(st.companyId, companyId), isNull(st.deletedAt)));
  }
}

export const retentionRepository = new RetentionRepository();
