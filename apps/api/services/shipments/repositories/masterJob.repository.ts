import { and, asc, between, count, desc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { againOnDeadlock } from "../../../lib/db/errors";
import { TenantRepository, updatable } from "../../../lib/db/repository";
import { db, type Tx } from "../db/db";
import { masterJobTable, type MasterJobRecord, type NewMasterJobRecord } from "../schemas/masterJob.schema";
import { masterJobDocumentTable } from "../schemas/masterJobDocument.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { coLoadingSailingTable } from "../schemas/coLoadingSailing.schema";
import { coLoadingBoxCostChangeTable } from "../schemas/coLoadingBoxCost.schema";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { MASTER_JOB_DIGITS_PATTERN, masterJobNumberFor, masterJobNumberForms, masterJobSearchDigits } from "../lib/masterJobNumber";
import { shipmentRefCounterRepository } from "./shipmentRefCounter.repository";
import { shipmentWriteLock } from "./shipmentWriteLock";
import { masterJobContainerTable } from "../schemas/masterJobContainer.schema";
import { containerTable } from "../schemas/container.schema";
import { containsAllWords, foldedHolds, joinedText } from "../../../lib/db/textSearch";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { masterJobHistoryRepository } from "./masterJobHistory.repository";
import { undashedContainerNumber } from "../../../lib/mainSearch";
import { BILL_OF_LADING_KEY_PATTERN, billOfLadingKey } from "../../../lib/billOfLading";

// The Master B/L as two are compared (lib/billOfLading): letters and digits only, upper case.
const MASTER_BOL_KEY = sql<string>`regexp_replace(upper(${masterJobTable.masterBolNumber}), ${BILL_OF_LADING_KEY_PATTERN}, '', 'g')`;

/**
 * What the main search looks in for a master job: its MCZ number, master B/L and booking, the
 * transport (vessel, voyage, shipping line), the ports, the containers on its master BL and on
 * its live houses (a Full Load shows its houses' containers), and its houses' job numbers.
 */
const HOUSES = sql`${shipmentTable} WHERE ${shipmentTable.masterJobId} = ${masterJobTable.id} AND ${shipmentTable.deletedAt} IS NULL`;
const CONTAINER_NUMBERS: SQL[] = [
  sql`(SELECT string_agg(${masterJobContainerTable.containerNumber}, ' ') FROM ${masterJobContainerTable} WHERE ${masterJobContainerTable.masterJobId} = ${masterJobTable.id} AND ${masterJobContainerTable.deletedAt} IS NULL)`,
  sql`(SELECT string_agg(${containerTable.containerNumber}, ' ') FROM ${containerTable} WHERE ${containerTable.deletedAt} IS NULL AND ${containerTable.shipmentId} IN (SELECT ${shipmentTable.id} FROM ${HOUSES}))`,
];
const MASTER_JOB_SEARCHED_TEXT: SQL[] = [
  sql`${masterJobTable.mczNumber}`,
  sql`${masterJobTable.masterBolNumber}`,
  sql`${masterJobTable.bookingNumber}`,
  sql`${masterJobTable.vessel}`,
  sql`${masterJobTable.voyage}`,
  sql`${masterJobTable.shippingLine}`,
  sql`${masterJobTable.pol}`,
  sql`${masterJobTable.pod}`,
  ...CONTAINER_NUMBERS,
  sql`(SELECT string_agg(${shipmentTable.jobNumber}, ' ') FROM ${HOUSES})`,
];

// A word typed as an MCZ reference also finds the job by its number, whatever its letters are now
// (the letters follow the Load Type): mcz00000007 finds MCZCONSOL00000007. Digits still being
// typed find the numbers they start.
const sameMczNumber = (word: string): SQL | undefined => {
  const digits = masterJobSearchDigits(word);
  return digits === null ? undefined : sql`substring(${masterJobTable.mczNumber} from ${sql.raw(`'${MASTER_JOB_DIGITS_PATTERN}'`)}) LIKE ${`${digits}%`}`;
};

// A container's number typed with its dash (TESU206152-7) is kept without it (MJ30-2802). Another word reads nothing more.
const sameContainer = (word: string): SQL | undefined => {
  const number = undashedContainerNumber(word);
  return number === null ? undefined : foldedHolds(joinedText(CONTAINER_NUMBERS), number);
};

/** The master jobs that hold every word of `search` in what the main search looks in; undefined for no words. */
export const masterJobSearchMatch = (search: string): SQL | undefined =>
  containsAllWords(MASTER_JOB_SEARCHED_TEXT, search, (word) => sameMczNumber(word) ?? sameContainer(word));

// One Master B/L is looked for and given by one transaction at a time: a reading's (findOrCreateForMasterBol) and a save's (turn).
const masterBolLock = (companyId: string, key: string) => sql`select pg_advisory_xact_lock(hashtext(${`master-job-mbl:${companyId}:${key}`}))`;

/** What a new master job starts with, its own identity apart. */
type StartingValues = Omit<Partial<NewMasterJobRecord>, "id" | "companyId" | "mczNumber" | "createdBy">;

/** What brings a master job deleted a moment ago back as it was (restoreDeleted). */
export interface DeletedMasterJob {
  deletedAt: Date;
  mczNumber: string;
  /** The Co-Loading sailings it was the Master Job of. */
  sailingIds: string[];
}

class MasterJobRepository extends TenantRepository<typeof masterJobTable> {
  constructor() {
    super(db, masterJobTable, "master_job");
  }

  /** The live master jobs that name the company as Shipper or Consignee by its record, by number (the Customer Database asks before a delete). A name only typed is no link. */
  async namingParty(companyId: string, customerId: string): Promise<{ mczNumber: string; shipper: boolean; consignee: boolean }[]> {
    const t = masterJobTable;
    const rows = await this.db
      .select({ mczNumber: t.mczNumber, shipperId: t.shipperId, consigneeId: t.consigneeId })
      .from(t)
      .where(and(eq(t.companyId, companyId), or(eq(t.shipperId, customerId), eq(t.consigneeId, customerId)), isNull(t.deletedAt)))
      .orderBy(t.mczNumber);
    return rows.map((r) => ({ mczNumber: r.mczNumber, shipper: r.shipperId === customerId, consignee: r.consigneeId === customerId }));
  }

  /**
   * Every live master job of the company, the newest first. No cap, unlike listForCompany: the page searches,
   * filters and exports what it is given, so the ones left out would read as not existing (MJ30-0283).
   */
  async listAll(companyId: string): Promise<MasterJobRecord[]> {
    return this.db
      .select()
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
      .orderBy(desc(masterJobTable.createdAt), desc(masterJobTable.id));
  }

  /** The live master job with this number, whatever letters it or the reference asked for carry. */
  async findByMczNumber(mczNumber: string, companyId: string): Promise<MasterJobRecord | null> {
    const [row] = await this.db
      .select()
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.mczNumber, masterJobNumberForms(mczNumber)), isNull(masterJobTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  // Inserts a master job under the company's next MCZ number, taken in the same transaction
  // as the insert, so two creates at the same moment never get the same number. `values`: what it
  // starts with (one made from houses); a Load Type among them gives the number its letters at once
  // (lib/masterJobNumber). In `tx` when given: it is then kept only with the rest of that transaction.
  async createWithMczNumber(
    companyId: string,
    createdBy = "",
    values: StartingValues = {},
    tx?: Tx,
    userId: string | null = null,
  ): Promise<MasterJobRecord> {
    const insert = async (within: Tx) => {
      const mczNumber = masterJobNumberFor(await shipmentRefCounterRepository.allocate(within, companyId, "MCZ"), values.loadType);
      const [created] = await within.insert(masterJobTable).values({ ...values, companyId, mczNumber, createdBy }).returning();
      await this.recordCreated(within, created!, userId);
      return created!;
    };
    return tx ? insert(tx) : this.db.transaction(insert);
  }

  private recordCreated(tx: Tx, { id, companyId, mczNumber }: MasterJobRecord, userId: string | null): Promise<void> {
    return masterJobHistoryRepository.add(tx, { companyId, masterJobId: id, userId }, [{ field: MASTER_JOB_EVENTS.created, oldValue: null, newValue: mczNumber }]);
  }

  /**
   * The company's live shipments among `ids`, in one read (step 3 review, minor 4): the houses a
   * master job is made from (masterJobService.create). An id of another company's or a deleted
   * shipment is left out.
   */
  async liveShipmentsByIds(companyId: string, ids: readonly string[]) {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, [...ids]), isNull(shipmentTable.deletedAt)));
  }

  /**
   * The master job a document reading files its houses under, for its Master B/L: the company's
   * live master job with that Master B/L (compared by billOfLadingKey; the oldest) when there is
   * one, else a new one under the next MCZ number, holding the Master B/L. Check and insert are one
   * transaction under an advisory lock on the B/L, so two readings of one pre-alert at the same
   * moment make one master job. `values`: what a new one starts with; the one found is left as it is.
   */
  async findOrCreateForMasterBol(
    companyId: string,
    masterBol: string,
    createdBy = "",
    values: StartingValues = {},
    userId: string | null = null,
  ): Promise<{ row: MasterJobRecord; reused: boolean }> {
    const key = billOfLadingKey(masterBol);
    return this.db.transaction(async (tx) => {
      await tx.execute(masterBolLock(companyId, key));
      const [found] = await tx
        .select()
        .from(masterJobTable)
        .where(and(eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt), sql`${MASTER_BOL_KEY} = ${key}`))
        .orderBy(asc(masterJobTable.createdAt), asc(masterJobTable.id));
      if (found) return { row: found, reused: true };
      const mczNumber = masterJobNumberFor(await shipmentRefCounterRepository.allocate(tx, companyId, "MCZ"), values.loadType);
      const [created] = await tx.insert(masterJobTable).values({ ...values, companyId, mczNumber, createdBy, masterBolNumber: masterBol.trim() }).returning();
      await this.recordCreated(tx, created!, userId);
      return { row: created!, reused: false };
    });
  }

  /**
   * The live master job, held as it is until `tx` ends: neither changed nor deleted meanwhile. Null when there is none.
   * `alone`: nobody else puts a shipment on it meanwhile either (what its shipments allow is judged under it).
   */
  async lockLive(tx: Tx, id: string, companyId: string, { alone = false } = {}): Promise<MasterJobRecord | null> {
    const [row] = await tx
      .select()
      .from(masterJobTable)
      .where(and(eq(masterJobTable.id, id), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
      .for(alone ? "update" : "share");
    return row ?? null;
  }

  /**
   * Runs `work` in one transaction that holds a master job and shipments of it: what a save writes on the master
   * job and copies onto its shipments lands all or nothing, and two saves take turns (MJ30-3285, MJ30-3347). The
   * locks are always taken in this order - the Master B/L being given (`masterBol`), the master job's row, then
   * each shipment's write turn by its id - and whoever needs a master job and a shipment takes them so
   * (shipmentRepository.writeTurn too): the other way round two of them could wait for each other. `now`: the
   * master job under its lock, null when there is none. `work` writes in `tx` alone: it runs again after a deadlock.
   */
  async turn<T>(
    id: string,
    companyId: string,
    shipmentIds: readonly string[],
    work: (tx: Tx, now: MasterJobRecord | null) => Promise<T>,
    masterBol = "",
  ): Promise<T> {
    return againOnDeadlock(() =>
      this.db.transaction(async (tx) => {
        const key = billOfLadingKey(masterBol);
        if (key) await tx.execute(masterBolLock(companyId, key));
        const now = await this.lockLive(tx, id, companyId, { alone: true });
        for (const shipmentId of [...new Set(shipmentIds)].sort()) await tx.execute(shipmentWriteLock(companyId, shipmentId));
        return work(tx, now);
      }),
    );
  }

  /** In `tx` when given (turn), the row locked: a save that changes no value leaves its "last changed" as it was. */
  override async updateForCompany(id: string, companyId: string, data: Partial<NewMasterJobRecord>, tx?: Tx): Promise<MasterJobRecord | null> {
    if (!tx) return super.updateForCompany(id, companyId, data);
    const live = and(eq(masterJobTable.id, id), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt));
    const values = updatable(data);
    const [now] = await tx.select().from(masterJobTable).where(live);
    if (now && Object.entries(values).every(([field, value]) => JSON.stringify(value ?? null) === JSON.stringify(now[field as keyof MasterJobRecord] ?? null))) return now;
    const [row] = await tx
      .update(masterJobTable)
      .set({ ...values, updatedAt: new Date() })
      .where(live)
      .returning();
    return row ?? null;
  }

  /**
   * Deletes (as everywhere, by its deletedAt) the master job while nothing hangs on it: no live shipment and no
   * document, counted under its lock - a shipment or a document being put on it (masterJobService.linkShipments,
   * a create on it) waits for the answer. The Co-Loading sailing it was the Master Job of then has none, recorded in
   * the sailing's changes as `by`'s. What it still has otherwise, or that it was `changed` since `unchangedSince` (its
   * updatedAt as seen); null when there is no such master job. `undo`: what restoreDeleted takes to bring it back.
   */
  async deleteEmpty(
    id: string,
    companyId: string,
    by: { id: string; name: string },
    unchangedSince?: string,
  ): Promise<{ deleted: boolean; changed?: boolean; shipments: number; cancelled?: number; documents: number; undo?: DeletedMasterJob } | null> {
    return this.db.transaction(async (tx) => {
      const live = and(eq(masterJobTable.id, id), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt));
      const [found] = await tx.select({ updatedAt: masterJobTable.updatedAt, mczNumber: masterJobTable.mczNumber }).from(masterJobTable).where(live).for("update");
      if (!found) return null;
      if (unchangedSince && found.updatedAt.getTime() !== Date.parse(unchangedSince)) return { deleted: false, changed: true, shipments: 0, documents: 0 };
      const held = await this.countHeld(tx, id, companyId);
      if (held.shipments > 0 || held.documents > 0) return { deleted: false, ...held };
      const deletedAt = new Date();
      await tx.update(masterJobTable).set({ deletedAt, updatedAt: deletedAt }).where(live);
      await masterJobHistoryRepository.add(tx, { companyId, masterJobId: id, userId: by.id }, [{ field: MASTER_JOB_EVENTS.deleted, oldValue: found.mczNumber, newValue: null }], deletedAt);
      const sailings = await tx
        .update(coLoadingSailingTable)
        .set({ masterJobId: null, updatedAt: new Date() })
        .where(and(eq(coLoadingSailingTable.companyId, companyId), eq(coLoadingSailingTable.masterJobId, id)))
        .returning({ id: coLoadingSailingTable.id });
      for (const s of sailings) {
        await tx.insert(coLoadingBoxCostChangeTable).values({ companyId, sailingId: s.id, containerNo: 0, kind: "master_job", oldNote: found.mczNumber, newNote: "", changedById: by.id, changedByName: by.name });
      }
      return { deleted: true, ...held, undo: { deletedAt, mczNumber: found.mczNumber, sailingIds: sailings.map((s) => s.id) } };
    });
  }

  /**
   * Brings back a master job deleteEmpty has just deleted (`undo`), with its Co-Loading sailing where that one has got no
   * other meanwhile - recorded as `by`'s, as its taking off was. False when a sailing of it has got another by now.
   */
  async restoreDeleted(id: string, companyId: string, by: { id: string; name: string }, undo: DeletedMasterJob): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [back] = await tx
        .update(masterJobTable)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(and(eq(masterJobTable.id, id), eq(masterJobTable.companyId, companyId), eq(masterJobTable.deletedAt, undo.deletedAt)))
        .returning({ id: masterJobTable.id });
      if (!back) return true;
      await masterJobHistoryRepository.takeBackDeleted(tx, id, companyId, undo.deletedAt);
      if (undo.sailingIds.length === 0) return true;
      const sailings = await tx
        .update(coLoadingSailingTable)
        .set({ masterJobId: id, updatedAt: new Date() })
        .where(and(eq(coLoadingSailingTable.companyId, companyId), inArray(coLoadingSailingTable.id, undo.sailingIds), isNull(coLoadingSailingTable.masterJobId)))
        .returning({ id: coLoadingSailingTable.id });
      for (const s of sailings) {
        await tx.insert(coLoadingBoxCostChangeTable).values({ companyId, sailingId: s.id, containerNo: 0, kind: "master_job", oldNote: "", newNote: undo.mczNumber, changedById: by.id, changedByName: by.name });
      }
      return sailings.length === undo.sailingIds.length;
    });
  }

  /** What hangs on a master job in this database: its live shipments - how many of them are cancelled - and its documents. */
  async heldBy(id: string, companyId: string): Promise<{ shipments: number; cancelled: number; documents: number }> {
    return this.countHeld(this.db, id, companyId);
  }

  private async countHeld(on: Pick<Tx, "select">, id: string, companyId: string): Promise<{ shipments: number; cancelled: number; documents: number }> {
    const [ships] = await on
      .select({ n: count(), cancelled: sql<number>`count(*) FILTER (WHERE ${shipmentTable.status} = ${CANCELLED_STATUS})` })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), eq(shipmentTable.masterJobId, id), isNull(shipmentTable.deletedAt)));
    const [docs] = await on
      .select({ n: count() })
      .from(masterJobDocumentTable)
      .where(and(eq(masterJobDocumentTable.companyId, companyId), eq(masterJobDocumentTable.masterJobId, id), isNull(masterJobDocumentTable.deletedAt)));
    return { shipments: Number(ships!.n), cancelled: Number(ships!.cancelled), documents: Number(docs!.n) };
  }

  /** The company's live master job with this Master B/L (by billOfLadingKey; the oldest), or null. `other`: than this one; in `tx` when given. */
  async liveByMasterBol(companyId: string, masterBol: string, other?: string, tx?: Tx): Promise<{ id: string; mczNumber: string } | null> {
    const key = billOfLadingKey(masterBol);
    if (!key) return null;
    const [row] = await (tx ?? this.db)
      .select({ id: masterJobTable.id, mczNumber: masterJobTable.mczNumber })
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt), sql`${MASTER_BOL_KEY} = ${key}`, other ? ne(masterJobTable.id, other) : undefined))
      .orderBy(asc(masterJobTable.createdAt), asc(masterJobTable.id));
    return row ?? null;
  }

  /**
   * The main search (the top bar): the company's live master jobs these words find (every word
   * somewhere in MASTER_JOB_SEARCHED_TEXT), the newest `limit` and how many in all - the same
   * company and deleted rules as the master job list (listAll).
   */
  async searchMain(companyId: string, search: string, limit: number): Promise<{ rows: MasterJobRecord[]; total: number }> {
    const match = masterJobSearchMatch(search);
    if (!match) return { rows: [], total: 0 };
    const where = and(eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt), match);
    const [rows, [{ value: total }]] = await Promise.all([
      this.db.select().from(masterJobTable).where(where).orderBy(desc(masterJobTable.createdAt), desc(masterJobTable.id)).limit(limit),
      this.db.select({ value: count() }).from(masterJobTable).where(where),
    ]);
    return { rows, total: Number(total) };
  }

  /** The carrier's release dates of each of the company's live master jobs among `ids`, by id. */
  async carrierReleases(ids: readonly string[], companyId: string): Promise<Map<string, Pick<MasterJobRecord, "originalsReceivedDate" | "telexReleaseReceivedDate" | "deliveryOrderDate">>> {
    if (ids.length === 0) return new Map();
    const t = masterJobTable;
    const rows = await this.db
      .select({ id: t.id, originalsReceivedDate: t.originalsReceivedDate, telexReleaseReceivedDate: t.telexReleaseReceivedDate, deliveryOrderDate: t.deliveryOrderDate })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.id, [...ids]), isNull(t.deletedAt)));
    return new Map(rows.map(({ id, ...release }) => [id, release]));
  }

  /**
   * The company's other live master jobs that sail with this one and have not left yet (Council Outlay 17, B5): the same
   * vessel and voyage; the same vessel and ETD when either has no voyage. None while it names no vessel.
   */
  async onSameVessel(masterJob: Pick<MasterJobRecord, "id" | "vessel" | "voyage" | "estimatedDeparture">, companyId: string): Promise<MasterJobRecord[]> {
    const t = masterJobTable;
    const [vessel, voyage] = [masterJob.vessel, masterJob.voyage].map((v) => v.trim().replace(/\s+/g, " ").toLowerCase()) as [string, string];
    if (!vessel) return [];
    const words = (column: typeof t.vessel | typeof t.voyage) => sql`lower(regexp_replace(trim(${column}), '\\s+', ' ', 'g'))`;
    const theirs = words(t.voyage);
    const sameDay = masterJob.estimatedDeparture ? eq(t.estimatedDeparture, masterJob.estimatedDeparture) : sql`false`;
    return this.db
      .select()
      .from(t)
      .where(
        and(
          eq(t.companyId, companyId),
          isNull(t.deletedAt),
          isNull(t.actualDeparture),
          ne(t.id, masterJob.id),
          sql`${words(t.vessel)} = ${vessel}`,
          voyage ? or(sql`${theirs} = ${voyage}`, and(sql`${theirs} = ''`, sameDay)) : sameDay,
        ),
      )
      .orderBy(asc(t.createdAt), asc(t.id));
  }

  /** The MCZ number of each of the company's live master jobs among `ids`, by id - one query for a whole page of shipments. */
  async mczNumbersByIds(ids: readonly string[], companyId: string, tx?: Tx): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await (tx ?? this.db)
      .select({ id: masterJobTable.id, mczNumber: masterJobTable.mczNumber })
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.id, [...ids]), isNull(masterJobTable.deletedAt)));
    return new Map(rows.map((r) => [r.id, r.mczNumber]));
  }

  /** Number, Person in Charge, Holiday Cover and live shipments of the company's live master jobs among `ids` (for Accounts Payable). */
  async basicsByIds(companyId: string, ids: string[]): Promise<{ id: string; mczNumber: string; personInCharge: string; holidayCover: string; shipmentIds: string[] }[]> {
    if (!ids.length) return [];
    const [masters, houses] = await Promise.all([
      this.db
        .select({ id: masterJobTable.id, mczNumber: masterJobTable.mczNumber, personInCharge: masterJobTable.personInCharge, holidayCover: masterJobTable.holidayCover })
        .from(masterJobTable)
        .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.id, ids), isNull(masterJobTable.deletedAt))),
      this.db
        .select({ id: shipmentTable.id, masterJobId: shipmentTable.masterJobId })
        .from(shipmentTable)
        .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.masterJobId, ids), isNull(shipmentTable.deletedAt))),
    ]);
    return masters.map((m) => ({ ...m, shipmentIds: houses.filter((h) => h.masterJobId === m.id).map((h) => h.id) }));
  }

  /** The company's live master jobs among `ids` and their live shipments, as their costs are split over them (cancelled ones too). */
  async forCosts(ids: string[], companyId: string) {
    if (!ids.length) return { masterJobs: [], houses: [] };
    const m = masterJobTable;
    const s = shipmentTable;
    const [masterJobs, houses] = await Promise.all([
      this.db
        .select({
          id: m.id,
          mczNumber: m.mczNumber,
          freightMode: m.freightMode,
          tradeDirection: m.tradeDirection,
          estimatedDeparture: m.estimatedDeparture,
          actualDeparture: m.actualDeparture,
          estimatedArrival: m.estimatedArrival,
          actualArrival: m.actualArrival,
        })
        .from(m)
        .where(and(eq(m.companyId, companyId), inArray(m.id, ids), isNull(m.deletedAt))),
      this.db
        .select({
          id: s.id,
          masterJobId: s.masterJobId,
          jobNumber: s.jobNumber,
          houseBolNumber: s.houseBolNumber,
          status: s.status,
          freightMode: s.freightMode,
          tradeDirection: s.tradeDirection,
          totalWeightTons: s.totalWeightTons,
          totalVolumeCbm: s.totalVolumeCbm,
        })
        .from(s)
        .where(and(eq(s.companyId, companyId), inArray(s.masterJobId, ids), isNull(s.deletedAt))),
    ]);
    return { masterJobs, houses };
  }

  /** Live shipments per master job, for the given ids; cancelled ones do not count (owner's decision, 24 Dec 2026) - what keeps one from being deleted is heldBy's. */
  async shipmentCounts(masterJobIds: string[], companyId: string): Promise<Map<string, number>> {
    if (masterJobIds.length === 0) return new Map();
    const rows = await this.db
      .select({ masterJobId: shipmentTable.masterJobId, n: count() })
      .from(shipmentTable)
      .where(and(
        eq(shipmentTable.companyId, companyId),
        inArray(shipmentTable.masterJobId, masterJobIds),
        isNull(shipmentTable.deletedAt),
        sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`,
      ))
      .groupBy(shipmentTable.masterJobId);
    return new Map(rows.map((r) => [r.masterJobId as string, Number(r.n)]));
  }

  /**
   * What Shipments → Managers reads of the company's live master jobs: those among `ids` (the
   * ones its jobs are houses of), and those that have not departed with an ETD from `etdFrom` to
   * `etdTo` - a master job nobody linked a shipment to is found by its date alone. One query.
   */
  async cockpitFacts(companyId: string, ids: readonly string[], etdFrom: string, etdTo: string) {
    const departingSoon = and(isNull(masterJobTable.actualDeparture), between(masterJobTable.estimatedDeparture, etdFrom, etdTo));
    return this.db
      .select({
        id: masterJobTable.id,
        mczNumber: masterJobTable.mczNumber,
        freightMode: masterJobTable.freightMode,
        tradeDirection: masterJobTable.tradeDirection,
        shipper: masterJobTable.shipper,
        consignee: masterJobTable.consignee,
        personInCharge: masterJobTable.personInCharge,
        holidayCover: masterJobTable.holidayCover,
        closingDate: masterJobTable.closingDate,
        estimatedDeparture: masterJobTable.estimatedDeparture,
        actualDeparture: masterJobTable.actualDeparture,
        actualArrival: masterJobTable.actualArrival,
      })
      .from(masterJobTable)
      .where(and(
        eq(masterJobTable.companyId, companyId),
        isNull(masterJobTable.deletedAt),
        ids.length ? or(inArray(masterJobTable.id, [...ids]), departingSoon) : departingSoon,
      ));
  }
}

export const masterJobRepository = new MasterJobRepository();
