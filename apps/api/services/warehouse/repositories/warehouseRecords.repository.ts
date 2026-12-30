import { and, asc, eq, gt, inArray, isNull, like, lt, ne, notInArray, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import type { GateEvent } from "../schemas/gateMovement.schema";
import type { Tx } from "./warehouseSection.repository";
import { isUuid } from "../../../lib/uuid";
import {
  warehouseClaimTable,
  warehouseContainerPositionTable,
  warehouseContainerTable,
  warehouseDockSlotTable,
  warehouseEquipmentTable,
  warehouseSavedReportTable,
  warehouseStaffTable,
} from "../schemas/warehouseRecords.schema";

const ct = warehouseContainerTable;
const cp = warehouseContainerPositionTable;

/** A container of a position, as the gate job and the surveys read it. */
export type MovementContainerRef = { id: string; number: string; equipment: string; movementId: string };

class WarehouseContainerRepository extends TenantRepository<typeof warehouseContainerTable> {
  constructor() {
    super(db, warehouseContainerTable, "warehouse_container");
  }

  // The containers of these positions: the one each is a house of (warehouse_container_position),
  // and the containers still linked the legacy way (movement_id) — a position that had several
  // containers before containers held many positions keeps them all for its surveys.
  async listForMovements(movementIds: string[], companyId: string): Promise<MovementContainerRef[]> {
    if (!movementIds.length) return [];
    const legacy = await this.db
      .select({ id: ct.id, number: ct.number, equipment: ct.equipment, movementId: ct.movementId, createdAt: ct.createdAt })
      .from(ct)
      .where(and(eq(ct.companyId, companyId), inArray(ct.movementId, movementIds), isNull(ct.deletedAt)))
      .orderBy(ct.createdAt);
    const linked: typeof legacy = await this.db
      .select({ id: ct.id, number: ct.number, equipment: ct.equipment, movementId: cp.movementId, createdAt: ct.createdAt })
      .from(cp)
      .innerJoin(ct, and(eq(ct.id, cp.containerId), isNull(ct.deletedAt)))
      .where(and(eq(cp.companyId, companyId), inArray(cp.movementId, movementIds), isNull(cp.deletedAt)));
    const seen = new Set<string>();
    const out: MovementContainerRef[] = [];
    for (const r of [...linked, ...legacy]) {
      const key = `${r.movementId}:${r.id}`;
      if (!r.movementId || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: r.id, number: r.number, equipment: r.equipment, movementId: r.movementId });
    }
    return out;
  }

  // An id that is not a uuid (from a request) finds nothing: Postgres would answer it with an error.
  async findById(id: string, companyId: string, tx: Tx | typeof db = db) {
    if (!isUuid(id)) return null;
    const [row] = await tx.select().from(ct).where(and(eq(ct.id, id), eq(ct.companyId, companyId), isNull(ct.deletedAt)));
    return row ?? null;
  }

  async findByIds(ids: string[], companyId: string, tx: Tx | typeof db = db) {
    if (!ids.length) return [];
    return tx.select().from(ct).where(and(inArray(ct.id, ids), eq(ct.companyId, companyId), isNull(ct.deletedAt)));
  }

  // The live container, locked until the transaction ends. Every change of a container's houses
  // or stamps locks it first (then the positions, ordered by id), so they never deadlock.
  async lock(tx: Tx, id: string, companyId: string) {
    if (!isUuid(id)) return null;
    const [row] = await tx.select().from(ct).where(and(eq(ct.id, id), eq(ct.companyId, companyId), isNull(ct.deletedAt))).for("update");
    return row ?? null;
  }

  /**
   * Another live container of the company that still holds this number (Owl Council 2, T14: one box,
   * one warehouse container - the number is what the Master Job and the sailing will know it by):
   * compared without spaces and hyphens, and only among containers that have not gated out. Takes
   * the number's lock for the transaction, so two forms saving the same number at once are told apart.
   */
  async otherWithNumber(tx: Tx, companyId: string, normalized: string, exceptId?: string): Promise<{ id: string; number: string } | null> {
    if (!normalized) return null;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wh-container:${companyId}:${normalized}`}))`);
    const rows = await tx
      .select({ id: ct.id, number: ct.number })
      .from(ct)
      .where(and(eq(ct.companyId, companyId), isNull(ct.deletedAt), isNull(ct.gateOutAt), sql`regexp_replace(upper(${ct.number}), '[^A-Z0-9]', '', 'g') = ${normalized}`));
    return rows.find((r) => r.id !== exceptId) ?? null;
  }

  /** The live export containers made from these Master Jobs, oldest first (the desk's VGM line reads them). */
  async exportBoxesOfMasterJobs(companyId: string, masterJobIds: string[]) {
    if (!masterJobIds.length) return [];
    return this.db
      .select()
      .from(ct)
      .where(and(eq(ct.companyId, companyId), isNull(ct.deletedAt), eq(ct.direction, "Loading"), inArray(ct.masterJobId, masterJobIds)))
      .orderBy(ct.createdAt);
  }

  /** Every live container made from these Master Jobs, import and export, gone out too; oldest first. */
  async ofMasterJobs(companyId: string, masterJobIds: string[]) {
    if (!masterJobIds.length) return [];
    return this.db
      .select({ id: ct.id, masterJobId: ct.masterJobId, number: ct.number, gateOutAt: ct.gateOutAt })
      .from(ct)
      .where(and(eq(ct.companyId, companyId), isNull(ct.deletedAt), inArray(ct.masterJobId, masterJobIds)))
      .orderBy(ct.createdAt);
  }

  /** The live containers made from a Master Job, whole; oldest first. */
  async rowsOfMasterJob(companyId: string, masterJobId: string) {
    return this.db.select().from(ct).where(and(eq(ct.companyId, companyId), isNull(ct.deletedAt), eq(ct.masterJobId, masterJobId))).orderBy(ct.createdAt);
  }

  // The register form's writes, in its transaction (with the container's house written in the same one).
  async insertTx(tx: Tx, companyId: string, values: Omit<typeof ct.$inferInsert, "companyId">) {
    const [row] = await tx.insert(ct).values({ ...values, companyId }).returning();
    return row!;
  }

  // As updateForCompany: the id, company, creation and deletion are never changed by a form.
  async updateTx(tx: Tx, id: string, companyId: string, set: PgUpdateSetSource<typeof warehouseContainerTable>) {
    const { id: _id, companyId: _c, createdAt: _ca, deletedAt: _d, ...rest } = set as Record<string, unknown>;
    const [row] = await tx
      .update(ct)
      .set({ ...rest, updatedAt: new Date() })
      .where(and(eq(ct.id, id), eq(ct.companyId, companyId), isNull(ct.deletedAt)))
      .returning();
    return row ?? null;
  }

  async softDeleteTx(tx: Tx, id: string, companyId: string) {
    const now = new Date();
    const [row] = await tx
      .update(ct)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(ct.id, id), eq(ct.companyId, companyId), isNull(ct.deletedAt)))
      .returning();
    return row ?? null;
  }

  // One conditional UPDATE that appends `events` in SQL, only while `cond` holds; null otherwise.
  async conditionalUpdate(tx: Tx | typeof db, id: string, companyId: string, set: PgUpdateSetSource<typeof warehouseContainerTable>, events: GateEvent[], cond?: SQL) {
    const [row] = await tx
      .update(ct)
      .set({ ...set, events: sql`${ct.events} || ${JSON.stringify(events)}::jsonb`, updatedAt: new Date() })
      .where(and(eq(ct.id, id), eq(ct.companyId, companyId), isNull(ct.deletedAt), cond))
      .returning();
    return row ?? null;
  }
}

class ContainerPositionRepository {
  // Live houses of these containers, in their order.
  async listForContainers(containerIds: string[], companyId: string, tx: Tx | typeof db = db) {
    if (!containerIds.length) return [];
    return tx
      .select()
      .from(cp)
      .where(and(eq(cp.companyId, companyId), inArray(cp.containerId, containerIds), isNull(cp.deletedAt)))
      .orderBy(asc(cp.sequence), asc(cp.createdAt));
  }

  // The live house of each of these positions (a position is in at most one container).
  async liveForMovements(movementIds: string[], companyId: string, tx: Tx | typeof db = db) {
    if (!movementIds.length) return [];
    return tx
      .select()
      .from(cp)
      .where(and(eq(cp.companyId, companyId), inArray(cp.movementId, movementIds), isNull(cp.deletedAt)));
  }

  async liveForMovement(tx: Tx | typeof db, movementId: string, companyId: string) {
    const [row] = await tx.select().from(cp).where(and(eq(cp.companyId, companyId), eq(cp.movementId, movementId), isNull(cp.deletedAt)));
    return row ?? null;
  }

  async findInContainer(tx: Tx | typeof db, containerId: string, movementId: string, companyId: string) {
    const [row] = await tx
      .select()
      .from(cp)
      .where(and(eq(cp.companyId, companyId), eq(cp.containerId, containerId), eq(cp.movementId, movementId), isNull(cp.deletedAt)));
    return row ?? null;
  }

  async add(tx: Tx, rows: (typeof cp.$inferInsert)[]) {
    if (!rows.length) return [];
    return tx.insert(cp).values(rows).returning();
  }

  // Updates a live house only while `cond` holds; null otherwise.
  async update(tx: Tx | typeof db, id: string, companyId: string, set: PgUpdateSetSource<typeof warehouseContainerPositionTable>, cond?: SQL) {
    const [row] = await tx
      .update(cp)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(cp.id, id), eq(cp.companyId, companyId), isNull(cp.deletedAt), cond))
      .returning();
    return row ?? null;
  }

  async softRemove(tx: Tx | typeof db, ids: string[], companyId: string) {
    if (!ids.length) return [];
    const now = new Date();
    return tx
      .update(cp)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(inArray(cp.id, ids), eq(cp.companyId, companyId), isNull(cp.deletedAt)))
      .returning();
  }
}

const ds = warehouseDockSlotTable;

class WarehouseDockSlotRepository extends TenantRepository<typeof warehouseDockSlotTable> {
  constructor() {
    super(db, warehouseDockSlotTable, "warehouse_dock_slot");
  }

  // Live slots of these movements (every status), earliest first.
  async listForMovements(movementIds: string[], companyId: string) {
    if (!movementIds.length) return [];
    return this.db
      .select()
      .from(ds)
      .where(and(eq(ds.companyId, companyId), inArray(ds.movementId, movementIds), isNull(ds.deletedAt)))
      .orderBy(asc(ds.startsAt), asc(ds.createdAt));
  }

  // The slots of positions taken out of the warehouse (deleted, archived, removed) stop holding the
  // dock door: a booked one is cancelled, and one in progress is completed - the work at the door
  // ends with the record, and the slot stays as the record of what happened (done ones stay as they are).
  async cancelForMovements(tx: Tx, movementIds: string[], companyId: string, note: string): Promise<number> {
    if (!movementIds.length) return 0;
    const rows = await tx
      .update(ds)
      .set({
        status: sql`CASE WHEN ${ds.status} = 'In progress' THEN 'Completed' ELSE 'Cancelled' END`,
        note: sql`trim(both ' ·' from ${ds.note} || ' · ' || ${note})`,
        updatedAt: new Date(),
      })
      .where(and(eq(ds.companyId, companyId), inArray(ds.movementId, movementIds), isNull(ds.deletedAt), inArray(ds.status, ["Booked", "Overdue", "In progress"])))
      .returning({ id: ds.id });
    return rows.length;
  }

  // Takes the door for the caller's transaction: bookings of one door (by hand or by a Trucking
  // trip) check and write one after the other, so the overlap check below is the answer and two
  // bookings never meet inside the EXCLUDE constraint (where Postgres can only break the tie with a
  // deadlock). A trip taking several doors takes them in the docks' order, so locks never cross.
  async lockDock(tx: Tx, companyId: string, dock: string): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`warehouse_dock:${companyId}:${dock}`}))`);
  }

  // A slot changed in the caller's transaction (the door taken first); null when it is gone.
  async updateTx(tx: Tx, id: string, companyId: string, values: Partial<typeof warehouseDockSlotTable.$inferInsert>) {
    const [row] = await tx
      .update(ds)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(ds.id, id), eq(ds.companyId, companyId), isNull(ds.deletedAt)))
      .returning();
    return row ?? null;
  }

  // A live slot of the company that holds `dock` at some time in [startsAt, endsAt), other
  // than `exceptId`; null when the door is free. With the door taken (lockDock) it is the answer;
  // the EXCLUDE constraint stays the guarantee.
  async findOverlap(companyId: string, dock: string, startsAt: Date, endsAt: Date, exceptId?: string, tx: Tx | typeof db = db) {
    const [row] = await tx
      .select()
      .from(ds)
      .where(
        and(
          eq(ds.companyId, companyId),
          eq(ds.dock, dock),
          isNull(ds.deletedAt),
          notInArray(ds.status, ["Cancelled", "Completed"]),
          lt(ds.startsAt, endsAt),
          gt(ds.endsAt, startsAt),
          exceptId ? ne(ds.id, exceptId) : undefined,
        ),
      )
      .orderBy(asc(ds.startsAt))
      .limit(1);
    return row ?? null;
  }

  // The position's customer changed (from the shipment, a refresh or an edit at the gate): its
  // slots that showed the old customer show the new one; a party typed on the slot stays. The one
  // place this rule lives — call it in the transaction that changes the record.
  async followCustomer(tx: Tx, companyId: string, movementId: string, from: string, to: string): Promise<number> {
    if (from === to) return 0;
    const rows = await tx
      .update(ds)
      .set({ party: to, updatedAt: new Date() })
      .where(and(eq(ds.companyId, companyId), eq(ds.movementId, movementId), isNull(ds.deletedAt), eq(ds.party, from)))
      .returning({ id: ds.id });
    return rows.length;
  }

  // The live slots (not cancelled or completed) a Trucking trip booked for a movement, earliest first.
  async liveTripSlots(tx: Tx, companyId: string, movementId: string, tripRef: string, direction?: "IN" | "OUT") {
    return tx
      .select()
      .from(ds)
      .where(
        and(
          eq(ds.companyId, companyId),
          eq(ds.movementId, movementId),
          eq(ds.tripRef, tripRef),
          isNull(ds.deletedAt),
          notInArray(ds.status, ["Cancelled", "Completed"]),
          direction ? eq(ds.direction, direction) : undefined,
        ),
      )
      .orderBy(asc(ds.startsAt), asc(ds.createdAt));
  }

  // Live slots of a movement booked by any trip but `exceptTripRef` (by hand: trip_ref "").
  async liveSlotsOtherThanTrip(tx: Tx, companyId: string, movementId: string, exceptTripRef: string) {
    return tx
      .select({ id: ds.id })
      .from(ds)
      .where(
        and(
          eq(ds.companyId, companyId),
          eq(ds.movementId, movementId),
          ne(ds.tripRef, exceptTripRef),
          isNull(ds.deletedAt),
          notInArray(ds.status, ["Cancelled", "Completed"]),
        ),
      );
  }

  // A slot booked in the caller's transaction. A clash with another booking (the EXCLUDE
  // constraint) is raised to the caller; run it in a savepoint to carry on after one.
  async insertTx(tx: Tx, values: typeof warehouseDockSlotTable.$inferInsert) {
    const [row] = await tx.insert(ds).values(values).returning();
    return row!;
  }

  // Cancels the trip's slots of a movement that still only hold the door (Booked / Overdue): a
  // slot in progress or done stays as the record of what happened. `ids` narrows to those slots.
  async cancelTripSlots(tx: Tx, companyId: string, movementId: string, tripRef: string, note: string, ids?: string[]) {
    return tx
      .update(ds)
      .set({ status: "Cancelled", note: sql`trim(both ' ·' from ${ds.note} || ' · ' || ${note})`, updatedAt: new Date() })
      .where(
        and(
          eq(ds.companyId, companyId),
          eq(ds.movementId, movementId),
          eq(ds.tripRef, tripRef),
          isNull(ds.deletedAt),
          inArray(ds.status, ["Booked", "Overdue"]),
          ids ? inArray(ds.id, ids) : undefined,
        ),
      )
      .returning({ id: ds.id });
  }
}

class WarehouseStaffRepository extends TenantRepository<typeof warehouseStaffTable> {
  constructor() {
    super(db, warehouseStaffTable, "warehouse_staff");
  }
}

class WarehouseEquipmentRepository extends TenantRepository<typeof warehouseEquipmentTable> {
  constructor() {
    super(db, warehouseEquipmentTable, "warehouse_equipment");
  }
}

class WarehouseClaimRepository extends TenantRepository<typeof warehouseClaimTable> {
  constructor() {
    super(db, warehouseClaimTable, "warehouse_claim");
  }

  // Creates a claim under the next number for the prefix (CL-YY- + 0001, 0002, …). Numbers
  // are counted over deleted claims too, so one is never reused; the per-company advisory
  // lock stops two claims created at once taking the same number (as for WCZ references).
  async createNumbered(companyId: string, prefix: string, values: Omit<typeof warehouseClaimTable.$inferInsert, "companyId" | "ref">) {
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`warehouse_claim:${companyId}`}))`);
      const rows = await tx
        .select({ ref: warehouseClaimTable.ref })
        .from(warehouseClaimTable)
        .where(and(eq(warehouseClaimTable.companyId, companyId), like(warehouseClaimTable.ref, `${prefix}%`)));
      const max = rows.reduce((m, r) => Math.max(m, parseInt(r.ref.slice(prefix.length), 10) || 0), 0);
      const ref = `${prefix}${String(max + 1).padStart(4, "0")}`;
      const [row] = await tx.insert(warehouseClaimTable).values({ ...values, companyId, ref }).returning();
      return row!;
    });
  }
}

class WarehouseSavedReportRepository extends TenantRepository<typeof warehouseSavedReportTable> {
  constructor() {
    super(db, warehouseSavedReportTable, "warehouse_saved_report");
  }
}

export const containerRepository = new WarehouseContainerRepository();
export const containerPositionRepository = new ContainerPositionRepository();
export const dockSlotRepository = new WarehouseDockSlotRepository();
export const staffRepository = new WarehouseStaffRepository();
export const equipmentRepository = new WarehouseEquipmentRepository();
export const claimRepository = new WarehouseClaimRepository();
export const savedReportRepository = new WarehouseSavedReportRepository();
