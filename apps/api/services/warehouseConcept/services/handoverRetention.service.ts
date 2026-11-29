import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import { db } from "../db/db";
import { gateMovementTable } from "../schemas/gateMovement.schema";
import { warehouseExceptionTable } from "../schemas/warehouseException.schema";
import { warehouseTaskTable } from "../schemas/warehouseTask.schema";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { isUuid } from "../../../lib/uuid";
import { erasedHandover, eventsWithoutDriver, eventsWithoutOldDrivers, HANDOVER_KEPT_MONTHS, keepEvent, keepRefusal, mayErase, monthsBefore, withKeep } from "./handoverRetention";
import { userName } from "./users";

const t = gateMovementTable;
const ex = warehouseExceptionTable;
const wt = warehouseTaskTable;
/** Hand-overs one run erases at most; the rest wait for the next day's run. */
const BATCH = 200;
/** Hand-overs one read takes, the oldest release first; a run reads on past the ones it must keep. */
const PAGE = 200;
const MAX_PAGES = 10;

/**
 * Of these shipments of one company, those with a claim open in Shipments; null when Shipments could
 * not be asked (the hand-overs are then kept: not knowing never erases). Asked as the company's
 * service identity - the cron has no user - and outside any lock or transaction.
 */
async function openClaimsOf(companyId: string, shipmentIds: string[]): Promise<Set<string> | null> {
  if (!shipmentIds.length) return new Set();
  try {
    const { shipmentIds: open } = await shipments._internalOpenClaims({ shipmentIds }, { authData: await serviceActor(companyId) });
    return new Set(open);
  } catch (err) {
    log.warn(err, "warehouse retention: the shipments' open claims could not be read - their hand-overs are kept", { companyId });
    return null;
  }
}

/**
 * Takes the drivers' names, ID characters and signatures off the hand-overs older than 12 months
 * (Test Council S5-Q3 (b)), for every company, archived records too, the oldest release first. The
 * plate and the day stay. Kept (Review 5, M3 - the signature is the proof a claim may need):
 *  - a hand-over a manager marked "keep for a claim";
 *  - a record with an exception open, or resolved in the last 12 months;
 *  - a record whose shipment has a claim open in Shipments - and one whose shipment could not be asked.
 * Then the History lines of older WH releases that still name their driver (eraseOldReleaseLines). Safe to run
 * again: an erased hand-over is not picked twice. Returns how many records were erased.
 */
export async function eraseOldHandovers(now = new Date()): Promise<number> {
  const before = monthsBefore(now, HANDOVER_KEPT_MONTHS);
  let erased = 0;
  // Keyset by the release's time (ISO text sorts as time) then the id: a page full of hand-overs that must be
  // kept does not stop the run from reaching the ones behind it.
  let after: { at: string; id: string } | null = null;
  for (let page = 0; page < MAX_PAGES && erased < BATCH; page += 1) {
    const at = sql<string>`${t.handover}->>'at'`;
    const rows: { id: string; companyId: string; handover: (typeof t.$inferSelect)["handover"]; events: (typeof t.$inferSelect)["events"]; shipmentId: string | null }[] = await db
      .select({ id: t.id, companyId: t.companyId, handover: t.handover, events: t.events, shipmentId: wt.shipmentId })
      .from(t)
      // The task also where it was removed with an archived record: its shipment's claim still counts.
      .leftJoin(wt, eq(wt.id, t.warehouseTaskId))
      .where(
        and(
          isNotNull(t.handover),
          sql`${at} < ${before.toISOString()}`,
          sql`COALESCE(${t.handover}->>'erasedAt', '') = ''`,
          sql`COALESCE(${t.handover}->>'keptForClaim', '') = ''`,
          sql`NOT EXISTS (SELECT 1 FROM ${ex} e WHERE e.movement_id = ${t.id} AND e.deleted_at IS NULL AND (e.status = 'open' OR e.resolved_at > ${before}))`,
          after ? sql`(${at}, ${t.id}::text) > (${after.at}, ${after.id})` : undefined,
        ),
      )
      .orderBy(asc(at), asc(sql`${t.id}::text`))
      .limit(PAGE);
    if (!rows.length) break;
    const last = rows.at(-1)!;
    after = { at: last.handover?.at ?? "", id: last.id };
    // The shipments' open claims, asked once per company for the page.
    const byCompany = new Map<string, string[]>();
    for (const r of rows) if (r.shipmentId) byCompany.set(r.companyId, [...(byCompany.get(r.companyId) ?? []), r.shipmentId]);
    const claims = new Map<string, Set<string> | null>();
    for (const [companyId, ids] of byCompany) claims.set(companyId, await openClaimsOf(companyId, [...new Set(ids)]));
    for (const r of rows) {
      if (erased >= BATCH) break;
      const open = claims.get(r.companyId);
      const claimOpen = !r.shipmentId ? false : open ? open.has(r.shipmentId) : null;
      // Judged again in code (the dates are compared as text above): only a hand-over really past its period and held by nothing.
      if (!r.handover || !mayErase(r.handover, now, r.shipmentId, claimOpen)) continue;
      const done = await db
        .update(t)
        // `updatedAt` is left as it is: nobody changed the record, and the Gate Log lists by it.
        .set({ handover: erasedHandover(r.handover, now), events: eventsWithoutDriver(r.events ?? [], r.handover) })
        // Still as read: a "keep for a claim" set meanwhile holds it.
        .where(and(eq(t.id, r.id), eq(t.companyId, r.companyId), sql`COALESCE(${t.handover}->>'erasedAt', '') = ''`, sql`COALESCE(${t.handover}->>'keptForClaim', '') = ''`))
        .returning({ id: t.id });
      erased += done.length;
    }
    if (rows.length < PAGE) break;
  }
  if (erased) log.info("warehouse retention: drivers' details removed from old hand-overs", { erased });
  return erased + (erased < BATCH ? await eraseOldReleaseLines(before, BATCH - erased) : 0);
}

// The holds of a record's driver's details (Review 5, M3), in SQL: a "keep for a claim" on its hand-over, an
// exception open or resolved since `before`.
const notHeld = (before: Date) =>
  sql`COALESCE(${t.handover}->>'keptForClaim', '') = '' AND NOT EXISTS (SELECT 1 FROM ${ex} e WHERE e.movement_id = ${t.id} AND e.deleted_at IS NULL AND (e.status = 'open' OR e.resolved_at > ${before}))`;

/**
 * The WH release lines of History older than `before` that still name their driver (review of Test Council
 * system-26): a voided release takes its hand-over off the record, and a release made again later puts another
 * there - the erasing above, which reads the names from the record's hand-over, never reached those lines, and
 * the driver's name and ID characters stayed for good. Held as a hand-over is: a "keep for a claim" on the
 * record's hand-over, an exception open or resolved in the period, a claim open on the shipment (or Shipments not
 * answering). At most `limit` records; returns how many were changed.
 */
async function eraseOldReleaseLines(before: Date, limit: number): Promise<number> {
  const oldLine = sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${t.events}) x WHERE x->>'kind' = 'impRelease' AND x->>'at' < ${before.toISOString()}
    AND position('taken by ' in COALESCE(x->>'detail', '')) > 0 AND position('taken by (removed)' in COALESCE(x->>'detail', '')) = 0)`;
  let erased = 0;
  let after = "";
  for (let page = 0; page < MAX_PAGES && erased < limit; page += 1) {
    const rows = await db
      .select({ id: t.id, companyId: t.companyId, events: t.events, shipmentId: wt.shipmentId })
      .from(t)
      .leftJoin(wt, eq(wt.id, t.warehouseTaskId))
      .where(and(oldLine, notHeld(before), after ? sql`${t.id}::text > ${after}` : undefined))
      .orderBy(asc(sql`${t.id}::text`))
      .limit(PAGE);
    if (!rows.length) break;
    after = rows.at(-1)!.id;
    const byCompany = new Map<string, string[]>();
    for (const r of rows) if (r.shipmentId) byCompany.set(r.companyId, [...(byCompany.get(r.companyId) ?? []), r.shipmentId]);
    const claims = new Map<string, Set<string> | null>();
    for (const [companyId, ids] of byCompany) claims.set(companyId, await openClaimsOf(companyId, [...new Set(ids)]));
    for (const r of rows) {
      if (erased >= limit) break;
      const open = claims.get(r.companyId);
      // A claim open on the shipment, or Shipments not answering, keeps the driver's details (not knowing never erases).
      if (r.shipmentId && (!open || open.has(r.shipmentId))) continue;
      const events = eventsWithoutOldDrivers(r.events ?? [], before);
      const done = await db
        .update(t)
        // `updatedAt` stays: nobody changed the record. Only while nothing was added to its History meanwhile, and still not held.
        .set({ events })
        .where(and(eq(t.id, r.id), eq(t.companyId, r.companyId), sql`jsonb_array_length(${t.events}) = ${(r.events ?? []).length}`, notHeld(before)))
        .returning({ id: t.id });
      erased += done.length;
    }
    if (rows.length < PAGE) break;
  }
  if (erased) log.info("warehouse retention: drivers' details removed from old WH release lines", { erased });
  return erased;
}

/**
 * A manager's "keep for a claim" on a record's hand-over, or its end (Review 5, M3): who, when and why
 * are kept on the hand-over and in the record's History; the retention leaves the driver's name, ID
 * characters and signature while the mark stands. Live and archived records alike.
 */
export async function keepHandover(id: string, companyId: string, userId: string, role: string, keep: boolean, reason: string | undefined): Promise<void> {
  if (!isUuid(id)) throw APIError.notFound("Gate movement not found");
  const by = await userName(userId);
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ handover: t.handover }).from(t).where(and(eq(t.id, id), eq(t.companyId, companyId))).for("update");
    if (!row) throw APIError.notFound("Gate movement not found");
    const refusal = keepRefusal(row.handover, keep, role === "manager" || role === "admin" || role === "superadmin", reason);
    if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
    if (refusal) throw APIError.failedPrecondition(refusal.refused);
    const at = new Date();
    await tx
      .update(t)
      .set({ handover: withKeep(row.handover!, keep, by, reason ?? "", at), events: sql`${t.events} || ${JSON.stringify([keepEvent(keep, by, reason ?? "", at)])}::jsonb`, updatedAt: at })
      .where(and(eq(t.id, id), eq(t.companyId, companyId)));
  });
}
