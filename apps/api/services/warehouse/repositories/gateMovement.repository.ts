import { and, desc, eq, gte, inArray, isNull, isNotNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { gateMovementTable, type GateEvent, type GateMovementRecord, type NewGateMovementRecord } from "../schemas/gateMovement.schema";
import { warehouseTaskTable } from "../schemas/warehouseTask.schema";
import { CANCELLED_GATE, CANCELLED_LINE, dropCancelledLineSql, hasCancelledLineSql } from "../services/cancelledJob";
import { dropPickupLineSql, hasPickupLineSql, linkedOutboundCond, linkedToShipmentCond, PICKUP_PIN_GATE, pickupPinLine, setPickupLineSql } from "../services/pickupPin";
import { DOMESTIC } from "../services/direction";
import { STORAGE_REOPENED_EVENT, STORAGE_SETTLED_GATE } from "../services/storageSettled";
import { overrideClearedByLine } from "../services/releaseProof";
import type { Tx } from "./warehouseSection.repository";
import { isUuid } from "../../../lib/uuid";

// Gate rows come back with the linked warehouse reference (WCZ…) of their task.
export type GateMovementRow = GateMovementRecord & { positionRef: string | null; shipmentId: string | null };

/** A live gate record linked to a shipment (liveShipmentLinks). */
export interface ShipmentLink {
  id: string;
  shipmentId: string;
  jobNumber: string;
  positionRef: string;
  gateRef: string;
}

const liveRow = (companyId: string) =>
  and(eq(gateMovementTable.companyId, companyId), isNull(gateMovementTable.deletedAt));
// The record with this id. An id out of a request that is not a uuid matches nothing (the
// endpoint answers "not found"): Postgres would answer it in the uuid column with an error.
const byId = (id: string) => (isUuid(id) ? eq(gateMovementTable.id, id) : sql`false`);
const archivedRow = (companyId: string) =>
  and(eq(gateMovementTable.companyId, companyId), isNotNull(gateMovementTable.deletedAt));

/**
 * The record has at least one gate stamp (gate-in, gate-out, WH release, draft receipt or receipt),
 * or was received at a stripping tally, or left in a container — evidence a manager archives.
 */
export const hasStampSql = sql`(${gateMovementTable.gateIn} IS NOT NULL OR ${gateMovementTable.gateOut} IS NOT NULL
  OR ${gateMovementTable.impRelease} IS NOT NULL OR ${gateMovementTable.expDraft} IS NOT NULL OR ${gateMovementTable.expReceipt} IS NOT NULL
  OR ${gateMovementTable.receivedAt} IS NOT NULL OR ${gateMovementTable.leftAt} IS NOT NULL)`;
export const hasStamp = (
  m: Pick<GateMovementRecord, "gateIn" | "gateOut" | "impRelease" | "expDraft" | "expReceipt"> & Partial<Pick<GateMovementRecord, "receivedAt" | "leftAt">>,
) => !!(m.gateIn || m.gateOut || m.impRelease || m.expDraft || m.expReceipt || m.receivedAt || m.leftAt);

/** The stored release line `gate` is OK - in an UPDATE, as the row was before it (SET reads the old row). */
const lineOkSql = (gate: string) => sql`${gateMovementTable.releaseGates} @> ${JSON.stringify([{ g: gate, s: "OK" }])}::jsonb`;

/**
 * What a write that sets two-person line `gate` (releaseProof TWO_PERSON_LINES) back to Pending sets beside it
 * (review of Test Council system-26): while the line stood OK, a supervisor override in force was one manager's,
 * given for what was known then - it would let the cargo out past a B/L set back or a new pick-up PIN, which
 * need a second person. So it is cleared, and `cleared` is logged after `events`. A line Pending already leaves
 * the override as it is: a second person may have confirmed it for that very line.
 */
export function overrideClearedWithLine(gate: string, events: GateEvent[], cleared: GateEvent): { overridden: SQL; events: SQL } {
  const clears = sql`(${gateMovementTable.overridden} AND ${lineOkSql(gate)})`;
  return {
    overridden: sql`CASE WHEN ${clears} THEN false ELSE ${gateMovementTable.overridden} END`,
    events: sql`CASE WHEN ${clears} THEN ${JSON.stringify([...events, cleared])}::jsonb ELSE ${JSON.stringify(events)}::jsonb END`,
  };
}

const toRow = (r: { movement: GateMovementRecord; positionRef: string | null; shipmentId: string | null }): GateMovementRow => ({
  ...r.movement,
  positionRef: r.positionRef,
  shipmentId: r.shipmentId,
});

class GateMovementRepository {
  private select() {
    return db
      .select({ movement: gateMovementTable, positionRef: warehouseTaskTable.taskId, shipmentId: warehouseTaskTable.shipmentId })
      .from(gateMovementTable)
      .leftJoin(
        warehouseTaskTable,
        and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), isNull(warehouseTaskTable.deletedAt)),
      );
  }

  // Archived rows keep showing the reference and shipment of their task, even when the task
  // was removed with them.
  private selectAny() {
    return db
      .select({ movement: gateMovementTable, positionRef: warehouseTaskTable.taskId, shipmentId: warehouseTaskTable.shipmentId })
      .from(gateMovementTable)
      .leftJoin(warehouseTaskTable, eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId));
  }

  // Companies with live gate records linked to a shipment and not released or left yet — the
  // records whose customs status the customs follow keeps up to date.
  async companiesFollowingShipments(): Promise<string[]> {
    const rows = await db
      .selectDistinct({ companyId: gateMovementTable.companyId })
      .from(gateMovementTable)
      .innerJoin(warehouseTaskTable, and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), isNull(warehouseTaskTable.deletedAt)))
      .where(and(isNull(gateMovementTable.deletedAt), isNotNull(warehouseTaskTable.shipmentId), isNull(gateMovementTable.impRelease), isNull(gateMovementTable.leftAt)));
    return rows.map((r) => r.companyId);
  }

  // Companies with live gate records not released or left yet.
  async companiesWithOpenRecords(): Promise<string[]> {
    const rows = await db
      .selectDistinct({ companyId: gateMovementTable.companyId })
      .from(gateMovementTable)
      .where(and(isNull(gateMovementTable.deletedAt), isNull(gateMovementTable.impRelease), isNull(gateMovementTable.leftAt)));
    return rows.map((r) => r.companyId);
  }

  /**
   * Every live record of the company, newest first - a full read, kept only where the whole set
   * is what is shown or counted: the Gate Log list (the client filters and searches it), the
   * reports' throughput and storage, the KPIs and the managers' cockpit (each judges every open
   * record by rules too rich for SQL). Work that needs a few records reads them by their own
   * query: the customs follow (dueForShipmentFollow), the storage clock
   * (storageReopenCandidates), the dock slots' labels (findByIds).
   */
  async listAll(companyId: string): Promise<GateMovementRow[]> {
    const rows = await this.select().where(liveRow(companyId)).orderBy(desc(gateMovementTable.createdAt));
    return rows.map(toRow);
  }

  /**
   * The company's records, archived ones too, whose history holds an event of `kind` (the month's waiver
   * list reads them). `since`: only records changed since then - every event is appended with the row's
   * updated_at set, so a record with an event made since was changed since; the history of the others is
   * not read.
   */
  async withEventKind(companyId: string, kind: string, since?: Date): Promise<GateMovementRow[]> {
    const t = gateMovementTable;
    const rows = await this.select()
      .where(and(eq(t.companyId, companyId), since ? gte(t.updatedAt, since) : undefined, sql`${t.events} @> ${JSON.stringify([{ kind }])}::jsonb`))
      .orderBy(desc(t.createdAt));
    return rows.map(toRow);
  }

  /**
   * The records the day's work is about (Owl Council 2, T4: the Gate Log read every record ever made,
   * also for the phone's check every few seconds): those whose cargo has not left - not released, not
   * gone in a container - and those changed since `since`. Newest first, as listAll.
   */
  /*
   * Two kinds of record whose cargo "has not left" never would (Test Council S3-14), so they stayed in the list -
   * and in every phone and dock read - until a manager archived them:
   *   - a refused truck's record, not changed since `since`;
   *   - a record still Expected with no stamp or receipt at all, not changed since `neverCameBefore`, whose ETA
   *     and closing day are not still to come (cargo that never came).
   * They are left out of the live list; "Show older", the positions list, the top search and the record's own
   * page still have them, and any change (a stamp, an edit, the shipment's status) brings one back.
   */
  async listLive(companyId: string, since: Date, letGo?: { neverCameBefore: Date; today: string }): Promise<GateMovementRow[]> {
    const t = gateMovementTable;
    // Without `letGo` every record whose cargo has not left is read, as before (the catch-up's held list).
    const gone = letGo
      ? sql`((${t.status} = 'Refused') OR (${t.status} = 'Expected' AND NOT ${hasStampSql} AND ${t.loadInDate} = '' AND ${t.updatedAt} < ${letGo.neverCameBefore.toISOString()}::timestamptz
          AND NOT (${t.eta} >= ${letGo.today} OR ${t.etaWarehouse} >= ${letGo.today} OR ${t.closingDate} >= ${letGo.today})))`
      : sql`false`;
    const rows = await this.select()
      .where(and(liveRow(companyId), or(and(isNull(t.impRelease), isNull(t.leftAt), sql`NOT ${gone}`), gte(t.updatedAt, since))))
      .orderBy(desc(t.createdAt));
    return rows.map(toRow);
  }

  /**
   * The live records whose live task is linked to one of these shipments, newest first (as listAll):
   * the operations facts Shipments → Managers asks for its jobs. Ids that are not uuids match nothing.
   */
  async listForShipments(shipmentIds: string[], companyId: string): Promise<GateMovementRow[]> {
    const ids = shipmentIds.filter(isUuid);
    if (!ids.length) return [];
    const rows = await this.select()
      .where(and(liveRow(companyId), inArray(warehouseTaskTable.shipmentId, ids)))
      .orderBy(desc(gateMovementTable.createdAt));
    return rows.map(toRow);
  }

  /**
   * The records the customs follow reads next, picked in SQL: live, linked to a shipment, not
   * released or left, whose shipment was not deleted (`goneEvent` in their log), and not read
   * since `checkedBefore` - never read first, then the longest ago (ties newest first), at most `limit`.
   */
  async dueForShipmentFollow(companyId: string, opts: { checkedBefore: Date; limit: number; goneEvent: string }): Promise<GateMovementRow[]> {
    const t = gateMovementTable;
    const rows = await this.select()
      .where(
        and(
          liveRow(companyId),
          isNotNull(warehouseTaskTable.shipmentId),
          isNull(t.impRelease),
          isNull(t.leftAt),
          sql`NOT (${t.events} @> ${JSON.stringify([{ kind: opts.goneEvent }])}::jsonb)`,
          sql`(${t.shipmentCheckedAt} IS NULL OR ${t.shipmentCheckedAt} <= ${opts.checkedBefore})`,
        ),
      )
      .orderBy(sql`${t.shipmentCheckedAt} ASC NULLS FIRST`, desc(t.createdAt))
      .limit(opts.limit);
    return rows.map(toRow);
  }

  /**
   * The records whose "Storage settled" line may still go back to Pending (storageSettled.ts):
   * live outbound or Domestic cargo not released or left, the line OK, and either never set back
   * before or ticked by a person since - such a line goes back again when its days grow beyond what
   * was settled (Test Council S4-Q2). The storage clock and the tick are judged on these by the caller.
   */
  async storageReopenCandidates(companyId: string): Promise<GateMovementRow[]> {
    const t = gateMovementTable;
    const rows = await this.select().where(
      and(
        liveRow(companyId),
        isNull(t.impRelease),
        isNull(t.leftAt),
        sql`(${t.visit} = ${"výdej"} OR ${t.handling} = ${DOMESTIC})`,
        sql`${t.releaseGates} @> ${JSON.stringify([{ g: STORAGE_SETTLED_GATE, s: "OK" }])}::jsonb`,
        sql`(NOT (${t.events} @> ${JSON.stringify([{ kind: STORAGE_REOPENED_EVENT }])}::jsonb) OR ${t.events} @> ${JSON.stringify([{ kind: "releaseGate" }])}::jsonb)`,
      ),
    );
    return rows.map(toRow);
  }

  // Live records by id (those a list names, e.g. the dock slots); archived ones are left out.
  async findByIds(ids: string[], companyId: string): Promise<GateMovementRow[]> {
    if (!ids.length) return [];
    const rows = await this.select().where(and(inArray(gateMovementTable.id, ids), liveRow(companyId)));
    return rows.map(toRow);
  }

  // Archived (soft-deleted) records, newest archive first.
  async listArchived(companyId: string): Promise<GateMovementRow[]> {
    const rows = await this.selectAny().where(archivedRow(companyId)).orderBy(desc(gateMovementTable.deletedAt));
    return rows.map(toRow);
  }

  async findById(id: string, companyId: string): Promise<GateMovementRow | null> {
    const [row] = await this.select().where(and(byId(id), liveRow(companyId)));
    return row ? toRow(row) : null;
  }

  // Live or archived.
  async findByIdAny(id: string, companyId: string): Promise<GateMovementRow | null> {
    const [row] = await this.selectAny().where(and(byId(id), eq(gateMovementTable.companyId, companyId)));
    return row ? toRow(row) : null;
  }

  // Live or archived records by id (the houses of a container).
  async findByIdsAny(ids: string[], companyId: string): Promise<GateMovementRow[]> {
    if (!ids.length) return [];
    const rows = await this.selectAny().where(and(inArray(gateMovementTable.id, ids), eq(gateMovementTable.companyId, companyId)));
    return rows.map(toRow);
  }

  // Live records locked until the transaction ends, in id order (after their container's lock,
  // so a container action and a gate stamp never deadlock). An id that is not a uuid names no record (byId).
  async lockLive(tx: Tx, ids: string[], companyId: string): Promise<GateMovementRow[]> {
    ids = ids.filter(isUuid);
    if (!ids.length) return [];
    const rows = await tx
      .select({ movement: gateMovementTable, positionRef: warehouseTaskTable.taskId, shipmentId: warehouseTaskTable.shipmentId })
      .from(gateMovementTable)
      .leftJoin(warehouseTaskTable, and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), isNull(warehouseTaskTable.deletedAt)))
      .where(and(inArray(gateMovementTable.id, ids), liveRow(companyId)))
      .orderBy(gateMovementTable.id)
      .for("update", { of: gateMovementTable });
    return rows.map(toRow);
  }

  async findTask(taskId: string, companyId: string) {
    if (!isUuid(taskId)) return null;
    const [row] = await db
      .select()
      .from(warehouseTaskTable)
      .where(and(eq(warehouseTaskTable.id, taskId), eq(warehouseTaskTable.companyId, companyId), isNull(warehouseTaskTable.deletedAt)));
    return row ?? null;
  }

  // Warehouse tasks that never had a gate row (deleted rows count, so a row removed by
  // hand does not come back).
  async tasksWithoutMovement(companyId: string) {
    return db
      .select()
      .from(warehouseTaskTable)
      .where(
        and(
          eq(warehouseTaskTable.companyId, companyId),
          isNull(warehouseTaskTable.deletedAt),
          isNotNull(warehouseTaskTable.shipmentId),
          sql`NOT EXISTS (SELECT 1 FROM ${gateMovementTable} WHERE ${gateMovementTable.warehouseTaskId} = ${warehouseTaskTable.id})`,
        ),
      );
  }

  // Whether the task ever had a gate row (archived ones count, so a record removed by hand does
  // not come back).
  async taskHasMovement(taskId: string, companyId: string, tx: Tx | typeof db = db) {
    const [row] = await tx
      .select({ id: gateMovementTable.id })
      .from(gateMovementTable)
      .where(and(eq(gateMovementTable.companyId, companyId), eq(gateMovementTable.warehouseTaskId, taskId)))
      .limit(1);
    return !!row;
  }

  // Live gate records whose live task is linked to the shipment (its Customer / Customer's PIC
  // copies follow the shipment). Walk-ins and stand-alone positions have no shipment: never listed.
  async liveIdsForShipment(tx: Tx | typeof db, shipmentId: string, companyId: string): Promise<string[]> {
    if (!isUuid(shipmentId)) return [];
    const rows = await tx
      .select({ id: gateMovementTable.id })
      .from(gateMovementTable)
      .innerJoin(
        warehouseTaskTable,
        and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), isNull(warehouseTaskTable.deletedAt)),
      )
      .where(and(liveRow(companyId), eq(warehouseTaskTable.shipmentId, shipmentId)));
    return rows.map((r) => r.id);
  }

  // Live gate records linked to a shipment, with the shipment's id and what names the record to
  // people (job number, position and gate ref) — for the links backfill and its report.
  async liveShipmentLinks(companyId: string): Promise<ShipmentLink[]> {
    const rows = await db
      .select({
        id: gateMovementTable.id,
        shipmentId: warehouseTaskTable.shipmentId,
        jobNumber: gateMovementTable.jobNumber,
        positionRef: warehouseTaskTable.taskId,
        gateRef: gateMovementTable.gateRef,
      })
      .from(gateMovementTable)
      .innerJoin(
        warehouseTaskTable,
        and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), isNull(warehouseTaskTable.deletedAt)),
      )
      .where(and(liveRow(companyId), isNotNull(warehouseTaskTable.shipmentId)));
    return rows.filter((r): r is ShipmentLink => !!r.shipmentId);
  }

  // The live gate record of a task, if any.
  async liveIdForTask(taskId: string, companyId: string, tx: Tx | typeof db = db) {
    const [row] = await tx
      .select({ id: gateMovementTable.id })
      .from(gateMovementTable)
      .where(and(eq(gateMovementTable.companyId, companyId), eq(gateMovementTable.warehouseTaskId, taskId), isNull(gateMovementTable.deletedAt)))
      .orderBy(desc(gateMovementTable.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  // The gate record of a task, live or archived: the live one, else the last archived (Remeasurement /
  // Release reads a position whose cargo left long ago or whose record was archived).
  async idForTaskAny(taskId: string, companyId: string) {
    if (!isUuid(taskId)) return null;
    const [row] = await db
      .select({ id: gateMovementTable.id })
      .from(gateMovementTable)
      .where(and(eq(gateMovementTable.companyId, companyId), eq(gateMovementTable.warehouseTaskId, taskId)))
      .orderBy(sql`${gateMovementTable.deletedAt} DESC NULLS FIRST`, desc(gateMovementTable.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  // Live gate rows of a task, locked until the transaction ends (so no stamp lands between a
  // check of their stamps and their archiving).
  // (`lock` false: read only, for what must be locked before them.)
  async liveForTaskLocked(tx: Tx, taskId: string, companyId: string, lock = true) {
    const q = tx
      .select()
      .from(gateMovementTable)
      .where(and(liveRow(companyId), eq(gateMovementTable.warehouseTaskId, taskId)));
    return lock ? q.for("update") : q;
  }

  // Archives (soft-deletes) a record, recording who and why and logging `event`, only while
  // `cond` holds. Null when no live row matched.
  async archive(id: string, companyId: string, by: string, reason: string, event: GateEvent, cond?: SQL, tx: Tx | typeof db = db) {
    const t = gateMovementTable;
    const now = new Date();
    const [row] = await tx
      .update(t)
      .set({ deletedAt: now, archivedBy: by, archiveReason: reason, events: sql`${t.events} || ${JSON.stringify([event])}::jsonb`, updatedAt: now })
      .where(and(byId(id), liveRow(companyId), cond))
      .returning();
    return row ?? null;
  }

  // Archives every live record of a task removed from the warehouse.
  async archiveForTask(tx: Tx, taskId: string, companyId: string, by: string, reason: string, event: GateEvent) {
    const t = gateMovementTable;
    const now = new Date();
    return tx
      .update(t)
      .set({ deletedAt: now, archivedBy: by, archiveReason: reason, events: sql`${t.events} || ${JSON.stringify([event])}::jsonb`, updatedAt: now })
      .where(and(liveRow(companyId), eq(t.warehouseTaskId, taskId)))
      .returning({ id: t.id });
  }

  // Brings an archived record back, logging `event`. Null when it is not archived (any more).
  async restore(tx: Tx, id: string, companyId: string, event: GateEvent) {
    const t = gateMovementTable;
    const [row] = await tx
      .update(t)
      .set({ deletedAt: null, archivedBy: "", archiveReason: "", events: sql`${t.events} || ${JSON.stringify([event])}::jsonb`, updatedAt: new Date() })
      .where(and(byId(id), archivedRow(companyId)))
      .returning();
    return row ?? null;
  }

  // Brings back the records of a position that were archived when it was removed (at or after
  // `removedAt`, in the same transaction); records archived on their own before stay archived.
  async restoreArchivedWithTask(tx: Tx, taskId: string, companyId: string, removedAt: Date, event: GateEvent) {
    const t = gateMovementTable;
    return tx
      .update(t)
      .set({ deletedAt: null, archivedBy: "", archiveReason: "", events: sql`${t.events} || ${JSON.stringify([event])}::jsonb`, updatedAt: new Date() })
      .where(and(archivedRow(companyId), eq(t.warehouseTaskId, taskId), gte(t.deletedAt, removedAt)))
      .returning({ id: t.id });
  }

  // Adds events to a record whether it is live or archived (deliveries to the shipment report
  // back here even after the record was archived).
  async appendEvents(id: string, companyId: string, events: GateEvent[], tx: Tx | typeof db = db) {
    const t = gateMovementTable;
    await tx
      .update(t)
      .set({ events: sql`${t.events} || ${JSON.stringify(events)}::jsonb`, updatedAt: new Date() })
      .where(and(byId(id), eq(t.companyId, companyId)));
  }

  // Adds events to every live record of a position (section saves, "mark as sent").
  async appendEventsForTask(taskId: string, companyId: string, events: GateEvent[], tx: Tx | typeof db = db) {
    const t = gateMovementTable;
    await tx
      .update(t)
      .set({ events: sql`${t.events} || ${JSON.stringify(events)}::jsonb`, updatedAt: new Date() })
      .where(and(liveRow(companyId), eq(t.warehouseTaskId, taskId)));
  }

  // Records that the linked shipment was read just now (customs follow), without counting as
  // a change of the record.
  async markShipmentChecked(ids: string[], companyId: string, at: Date) {
    if (!ids.length) return;
    await db
      .update(gateMovementTable)
      .set({ shipmentCheckedAt: at })
      .where(and(eq(gateMovementTable.companyId, companyId), inArray(gateMovementTable.id, ids)));
  }

  /**
   * The linked shipment's customs procedure as last read (shipmentCustomsMode), written only when it differs. Bookkeeping:
   * no History line and updatedAt left as it is, so a person's edit or Refresh guarded by it is not turned away. Null when
   * it was the same (or the record is not live).
   */
  async setShipmentCustomsMode(id: string, companyId: string, mode: NonNullable<GateMovementRecord["shipmentCustomsMode"]>): Promise<GateMovementRecord | null> {
    const [row] = await db
      .update(gateMovementTable)
      .set({ shipmentCustomsMode: mode })
      .where(and(byId(id), liveRow(companyId), sql`${gateMovementTable.shipmentCustomsMode} IS DISTINCT FROM ${mode}`))
      .returning();
    return row ?? null;
  }

  async create(data: NewGateMovementRecord, tx: Tx | typeof db = db) {
    const [row] = await tx.insert(gateMovementTable).values(data).returning();
    return row!;
  }

  async update(id: string, companyId: string, data: Partial<NewGateMovementRecord>, tx: Tx | typeof db = db) {
    const [row] = await tx
      .update(gateMovementTable)
      .set({ ...data, updatedAt: new Date() })
      .where(and(byId(id), liveRow(companyId)))
      .returning();
    return row ?? null;
  }

  // One conditional UPDATE: sets `set` and appends `events` to the log in SQL, only while
  // `cond` still holds. Null when no live row matched, so two clerks racing on the same
  // stamp cannot both win and no event is lost to a read-modify-write.
  // `events` is a list of events, or SQL that yields a jsonb array.
  async conditionalUpdate(
    id: string,
    companyId: string,
    set: PgUpdateSetSource<typeof gateMovementTable>,
    events?: GateEvent[] | SQL,
    cond?: SQL,
    tx: Tx | typeof db = db,
  ): Promise<GateMovementRecord | null> {
    const t = gateMovementTable;
    const append = events === undefined ? null : Array.isArray(events) ? sql`${JSON.stringify(events)}::jsonb` : events;
    const [row] = await tx
      .update(t)
      .set({ ...set, ...(append ? { events: sql`${t.events} || ${append}` } : {}), updatedAt: new Date() })
      .where(and(byId(id), liveRow(companyId), cond))
      .returning();
    return row ?? null;
  }

  // Takes one PIN try before the PIN is checked, only while tries are left, so parallel
  // wrong guesses cannot get more than `max` tries. Null when there is no PIN or no try left.
  async takePinTry(id: string, companyId: string, max: number) {
    const t = gateMovementTable;
    const [row] = await db
      .update(t)
      .set({ pinTries: sql`${t.pinTries} + 1`, updatedAt: new Date() })
      .where(and(byId(id), liveRow(companyId), isNotNull(t.pinHash), lt(t.pinTries, max)))
      .returning({ pinHash: t.pinHash, pinTries: t.pinTries });
    return row?.pinHash ? { pinHash: row.pinHash, pinTries: row.pinTries } : null;
  }

  // A matching PIN gives its try back.
  async refundPinTry(id: string, companyId: string) {
    const t = gateMovementTable;
    await db
      .update(t)
      .set({ pinTries: sql`GREATEST(${t.pinTries} - 1, 0)` })
      .where(and(byId(id), liveRow(companyId)));
  }

  // Adds the Pick-up PIN line (Pending) to linked outbound rows that do not have it yet — rows
  // made before the line existed, or rows that became linked outbound. One idempotent UPDATE,
  // logged on each row it changes; released and deleted rows are never touched.
  // With `id`, only that row.
  // A supervisor override in force was given without that check (a record of its own, linked since): it is
  // cleared with it, logged, as when the line goes back to Pending (overrideClearedWithLine).
  async ensurePickupLine(companyId: string, event: GateEvent, id?: string) {
    const t = gateMovementTable;
    const cleared = overrideClearedByLine(PICKUP_PIN_GATE, event.at, event.by, "is checked now");
    await db
      .update(t)
      .set({
        releaseGates: sql`${t.releaseGates} || jsonb_build_array(${JSON.stringify(pickupPinLine())}::jsonb)`,
        overridden: false,
        events: sql`${t.events} || CASE WHEN ${t.overridden} THEN ${JSON.stringify([event, cleared])}::jsonb ELSE ${JSON.stringify([event])}::jsonb END`,
        updatedAt: new Date(),
      })
      .where(and(liveRow(companyId), id ? byId(id) : undefined, isNull(t.impRelease), linkedOutboundCond, sql`NOT ${hasPickupLineSql}`));
  }

  // Takes the Pick-up PIN line off rows that are no longer linked outbound (direction changed,
  // the task was unlinked or deleted); logged. One row with `id`, else every row of the company.
  // Released rows keep what they were released with.
  async dropPickupLine(companyId: string, event: GateEvent, id?: string) {
    const t = gateMovementTable;
    await db
      .update(t)
      .set({ releaseGates: dropPickupLineSql, events: sql`${t.events} || ${JSON.stringify([event])}::jsonb`, updatedAt: new Date() })
      .where(and(liveRow(companyId), id ? byId(id) : undefined, isNull(t.impRelease), hasPickupLineSql, sql`NOT ${linkedOutboundCond}`));
  }

  // The record's job is cancelled in Shipments: its line goes on the release gates (services/cancelledJob), logged. A
  // supervisor override in force was given before the job was cancelled: it is cleared with it, as when a line the
  // release waits for comes on (ensurePickupLine); so is a request still waiting for its second person, who would
  // confirm it for a job that is cancelled by now. Released and departed records are never touched.
  async addCancelledLine(id: string, companyId: string, event: GateEvent, checkedAt: Date): Promise<GateMovementRecord | null> {
    const t = gateMovementTable;
    const cleared = overrideClearedByLine(CANCELLED_GATE, event.at, event.by, "is checked now: the job was cancelled");
    return this.conditionalUpdate(
      id,
      companyId,
      { releaseGates: sql`${t.releaseGates} || jsonb_build_array(${JSON.stringify(CANCELLED_LINE)}::jsonb)`, overridden: false, overrideRequest: null, shipmentCheckedAt: checkedAt },
      sql`CASE WHEN ${t.overridden} OR ${t.overrideRequest} IS NOT NULL THEN ${JSON.stringify([event, cleared])}::jsonb ELSE ${JSON.stringify([event])}::jsonb END`,
      sql`${t.impRelease} IS NULL AND ${t.leftAt} IS NULL AND NOT ${hasCancelledLineSql}`,
    );
  }

  // The job was taken up again, or the record left it: the line goes, logged. An override in force was given for the
  // cancelled job (addCancelledLine cleared any before it): it goes with the line.
  async dropCancelledLine(id: string, companyId: string, event: GateEvent): Promise<GateMovementRecord | null> {
    const t = gateMovementTable;
    const cleared = overrideClearedByLine(CANCELLED_GATE, event.at, event.by, "is gone: it was given while the job was cancelled");
    return this.conditionalUpdate(
      id,
      companyId,
      { releaseGates: dropCancelledLineSql, overridden: false },
      sql`CASE WHEN ${t.overridden} THEN ${JSON.stringify([event, cleared])}::jsonb ELSE ${JSON.stringify([event])}::jsonb END`,
      sql`${t.impRelease} IS NULL AND ${hasCancelledLineSql}`,
    );
  }

  // The row was linked to another shipment: a Pick-up PIN line verified against the old
  // shipment's PIN no longer counts, so it goes back to Pending; logged. Unreleased rows only.
  // A one-manager override given while it was verified goes with it (overrideClearedWithLine).
  async resetPickupLine(id: string, companyId: string, shipmentId: string, note: string, event: GateEvent) {
    const t = gateMovementTable;
    const fallsBack = overrideClearedWithLine(PICKUP_PIN_GATE, [event], overrideClearedByLine(PICKUP_PIN_GATE, event.at, event.by));
    await db
      .update(t)
      .set({
        releaseGates: setPickupLineSql(pickupPinLine(note)),
        overridden: fallsBack.overridden,
        events: sql`${t.events} || ${fallsBack.events}`,
        updatedAt: new Date(),
      })
      .where(and(byId(id), liveRow(companyId), isNull(t.impRelease), linkedOutboundCond, linkedToShipmentCond(shipmentId)));
  }

  // A new pick-up PIN: the Pick-up PIN line of every unreleased linked outbound row of the
  // shipment goes back to Pending, logged. Runs inside the PIN's transaction. A one-manager override
  // given while the old PIN stood verified goes with it (overrideClearedWithLine).
  async resetPickupLineForShipment(tx: Tx, shipmentId: string, companyId: string, note: string, event: GateEvent) {
    const t = gateMovementTable;
    const fallsBack = overrideClearedWithLine(PICKUP_PIN_GATE, [event], overrideClearedByLine(PICKUP_PIN_GATE, event.at, event.by));
    await tx
      .update(t)
      .set({
        releaseGates: setPickupLineSql(pickupPinLine(note)),
        overridden: fallsBack.overridden,
        events: sql`${t.events} || ${fallsBack.events}`,
        updatedAt: new Date(),
      })
      .where(and(liveRow(companyId), isNull(t.impRelease), linkedOutboundCond, linkedToShipmentCond(shipmentId)));
  }
}

export const gateMovementRepository = new GateMovementRepository();

/**
 * The main search (the top bar) in the Warehouse: the company's live gate records whose
 * warehouse reference (WCZ…) or gate reference, in capitals, holds `text` - or, with `digits` (a
 * reference typed with other letters or none), whose WCZ number starts with them - the newest
 * first, `limit` of them, and how many match in all.
 */
export async function searchGateRecordsMain(companyId: string, text: string, digits: string | null, limit: number) {
  const ref = sql`upper(coalesce(${warehouseTaskTable.taskId}, ''))`;
  const byNumber = digits ? sql` OR substring(${ref} from '^WCZ([0-9]+)$') LIKE ${`${digits}%`}` : sql``;
  const where = and(
    liveRow(companyId),
    sql`(${ref} LIKE ${`%${text}%`} OR upper(${gateMovementTable.gateRef}) LIKE ${`%${text}%`}${byNumber})`,
  );
  const from = db
    .select({ id: gateMovementTable.id, positionRef: warehouseTaskTable.taskId, gateRef: gateMovementTable.gateRef, jobNumber: gateMovementTable.jobNumber, customer: gateMovementTable.customer })
    .from(gateMovementTable)
    .leftJoin(warehouseTaskTable, and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), eq(warehouseTaskTable.companyId, companyId)));
  const [rows, [counted]] = await Promise.all([
    from.where(where).orderBy(desc(gateMovementTable.createdAt), desc(gateMovementTable.id)).limit(limit),
    db
      .select({ value: sql<number>`count(*)` })
      .from(gateMovementTable)
      .leftJoin(warehouseTaskTable, and(eq(warehouseTaskTable.id, gateMovementTable.warehouseTaskId), eq(warehouseTaskTable.companyId, companyId)))
      .where(where),
  ]);
  return { rows, total: Number(counted?.value ?? 0) };
}
