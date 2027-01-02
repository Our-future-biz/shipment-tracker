import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/db";
import { MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { MOVED_ON, movedOn, sailingsNowOf, TAKEN_OFF, type DepartureChange, type SailingNow, type StandingLink } from "../lib/coLoadingNotices";
import { coLoadingBoxCostChangeTable as changes } from "../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingCheckTable as checks, type CoLoadingSailingCheckRecord } from "../schemas/coLoadingSailingCheck.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { masterJobChangeTable } from "../schemas/masterJobChange.schema";
import { shipmentTable } from "../schemas/shipment.schema";

/** The hand-over note was changed by somebody else since the screen read it: nothing was written. */
export class NoteChangedMeanwhile extends Error {
  constructor(readonly by: string) {
    super("note changed meanwhile");
  }
}

// A sailing's checklist ticks, its hand-over note and what its history is read from (Council Outlay
// 14, C5). Every statement names the company. A tick and a note are written together with their
// line in the sailing's record of changes, or not at all.
export const coLoadingLogRepository = {
  async ticks(sailingId: string, companyId: string): Promise<CoLoadingSailingCheckRecord[]> {
    return db.select().from(checks).where(and(eq(checks.companyId, companyId), eq(checks.sailingId, sailingId))).orderBy(asc(checks.doneAt));
  },

  /** The ticks of several sailings in one read. */
  async ticksOf(sailingIds: readonly string[], companyId: string): Promise<CoLoadingSailingCheckRecord[]> {
    if (sailingIds.length === 0) return [];
    return db.select().from(checks).where(and(eq(checks.companyId, companyId), inArray(checks.sailingId, [...sailingIds]))).orderBy(asc(checks.doneAt));
  },

  /**
   * Ticks or unticks a step, and records it; false when it already stood that way, or the sailing is
   * gone (nothing is written). A step is matched whatever its case, as the checklist reads its ticks
   * (lib/coLoadingLog checklistOf): a step a manager re-cased in the company's list is unticked by
   * its new words, and never ticked twice. The sailing's row is locked first, so two ticks of one
   * step in two casings go one after the other.
   */
  async setTick(sailingId: string, companyId: string, step: string, done: boolean, by: { id: string; name: string }): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [sailing] = await tx
        .select({ id: sailings.id })
        .from(sailings)
        .where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
        .for("update");
      if (!sailing) return false;
      const one = and(eq(checks.companyId, companyId), eq(checks.sailingId, sailingId), sql`lower(${checks.step}) = lower(${step})`);
      const ticked = done ? await tx.select({ id: checks.id }).from(checks).where(one).limit(1) : [];
      const changed = !done
        ? await tx.delete(checks).where(one).returning({ id: checks.id })
        : ticked.length > 0
          ? []
          : await tx.insert(checks).values({ companyId, sailingId, step, doneById: by.id, doneByName: by.name }).onConflictDoNothing().returning({ id: checks.id });
      if (changed.length === 0) return false;
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "check", oldNote: done ? "" : step, newNote: done ? step : "", changedById: by.id, changedByName: by.name });
      return true;
    });
  },

  /**
   * Writes the hand-over note and records that it changed; the sailing as it is now, null when it is
   * not found. A note that is the same writes nothing. With `expected` (the note the screen showed),
   * a save over a note somebody changed since throws NoteChangedMeanwhile and writes nothing: the
   * row is locked first, so of two saves at one moment the second sees the first.
   */
  async setNote(sailingId: string, companyId: string, note: string, expected: string | null, by: { id: string; name: string }): Promise<CoLoadingSailingRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      if (now.note === note) return now;
      if (expected !== null && now.note !== expected) throw new NoteChangedMeanwhile(now.noteByName);
      const [row] = await tx.update(sailings).set({ note, noteByName: by.name, noteAt: new Date(), updatedAt: new Date() }).where(live).returning();
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "note", oldNote: now.note, newNote: note, changedById: by.id, changedByName: by.name });
      // The one note of both pages: in the history of the sailing's master job too.
      if (now.masterJobId)
        await tx.insert(masterJobChangeTable).values({ companyId, masterJobId: now.masterJobId, userId: by.id, field: MASTER_JOB_EVENTS.note, oldValue: now.note || null, newValue: note || null, changedAt: sql`clock_timestamp()` });
      return row ?? null;
    });
  },

  /** The kept changes of the sailing itself (not of a container's costs), the latest first. */
  async sailingChanges(sailingId: string, companyId: string) {
    return db
      .select()
      .from(changes)
      .where(and(eq(changes.companyId, companyId), eq(changes.sailingId, sailingId), eq(changes.containerNo, 0)))
      .orderBy(desc(changes.changedAt))
      .limit(500);
  },

  /**
   * The sailing's links as its customer notices read them (Council Outlay 14, C6): the shipments on
   * it now, and those moved on to another sailing, each with its customer and where it went. A
   * deleted shipment has no customer to tell: left out.
   */
  async noticeLinks(sailingId: string, companyId: string) {
    const movedTo = alias(sailings, "moved_to");
    const rows = await db
      .select({
        shipmentId: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        status: shipmentTable.status,
        linkedAt: links.createdAt,
        removedAt: links.deletedAt,
        removedReason: links.removedReason,
        removedNote: links.removedNote,
        loadState: links.loadState,
        loadStateAt: links.loadStateAt,
        shortReason: links.shortReason,
        shortNote: links.shortNote,
        loadedColli: links.loadedColli,
        toConfirm: links.toConfirm,
        estimatedArrival: shipmentTable.estimatedArrival,
        actualArrival: shipmentTable.actualArrival,
        customerId: shipmentTable.customerId,
        consignee: shipmentTable.consignee,
        consigneeId: shipmentTable.consigneeId,
        movedToVessel: movedTo.vessel,
        movedToVoyage: movedTo.voyage,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .leftJoin(movedTo, eq(movedTo.id, links.movedToSailingId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber), desc(links.createdAt))
      .limit(1000);
    return this.withSailingNow(rows, companyId);
  },

  /** What a message to the customers of these shipments is written from: the people, the reference, the route and the dates. */
  async messageShipments(shipmentIds: string[], companyId: string) {
    if (shipmentIds.length === 0) return [];
    return db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        customerId: shipmentTable.customerId,
        customerPic: shipmentTable.customerPic,
        customerPicContactId: shipmentTable.customerPicContactId,
        customerReference: shipmentTable.customerReference,
        consignee: shipmentTable.consignee,
        consigneeId: shipmentTable.consigneeId,
        consigneeContact: shipmentTable.consigneeContact,
        consigneeContactId: shipmentTable.consigneeContactId,
        pol: shipmentTable.pol,
        pod: shipmentTable.pod,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualDeparture: shipmentTable.actualDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        actualArrival: shipmentTable.actualArrival,
        etaWarehouse: shipmentTable.etaWarehouse,
      })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
  },

  /** The kept changes of these sailings' departure dates, the earliest first: which one a customer was told (lib/coLoadingNotices departureAt). */
  async departureChangesOf(sailingIds: string[], companyId: string): Promise<(DepartureChange & { sailingId: string })[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select({ sailingId: changes.sailingId, from: changes.oldNote, to: changes.newNote, changedAt: changes.changedAt })
      .from(changes)
      .where(and(eq(changes.companyId, companyId), inArray(changes.sailingId, sailingIds), eq(changes.kind, "departure")))
      .orderBy(asc(changes.changedAt), asc(changes.id));
  },

  /** These links, those of a shipment moved on or taken off with the sailing it is on now (lib/coLoadingNotices sailingsNowOf): it may have been moved on again. */
  async withSailingNow<L extends { shipmentId: string; removedReason: string }>(rows: L[], companyId: string): Promise<(L & { onNow?: SailingNow })[]> {
    const left = (l: L) => movedOn(l.removedReason) || l.removedReason === TAKEN_OFF;
    const now = sailingsNowOf(await this.standingLinks([...new Set(rows.filter(left).map((l) => l.shipmentId))], companyId));
    return rows.map((l) => {
      const onNow = left(l) ? now.get(l.shipmentId) : undefined;
      return onNow ? { ...l, onNow } : l;
    });
  },

  /** Where these shipments stand: the live link of each to a live sailing, and every one it was moved on or taken off from. */
  async standingLinks(shipmentIds: string[], companyId: string): Promise<StandingLink[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({
        shipmentId: links.shipmentId,
        sailingId: links.sailingId,
        linkedAt: links.createdAt,
        removedAt: links.deletedAt,
        movedToSailingId: links.movedToSailingId,
        removedReason: links.removedReason,
        vessel: sailings.vessel,
        voyage: sailings.voyage,
        toConfirm: links.toConfirm,
      })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(
        and(
          eq(links.companyId, companyId),
          eq(sailings.companyId, companyId),
          inArray(links.shipmentId, shipmentIds),
          or(and(isNull(links.deletedAt), isNull(sailings.deletedAt)), and(isNotNull(links.deletedAt), inArray(links.removedReason, [...MOVED_ON, TAKEN_OFF]))),
        ),
      );
  },

  /**
   * What the customers-to-tell lists of several sailings are worked out from, in one read (the board,
   * Owl Council 2, S2): every link of these sailings to a live shipment, with the sailing it is of (and
   * a second read of where the moved ones are now, as noticeLinks gives them).
   * No limit but the sailings asked for: a link left out would miscount who is told.
   */
  async noticeLinksOf(sailingIds: string[], companyId: string) {
    if (sailingIds.length === 0) return [];
    const rows = await db
      .select({
        sailingId: links.sailingId,
        shipmentId: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        status: shipmentTable.status,
        linkedAt: links.createdAt,
        removedAt: links.deletedAt,
        removedReason: links.removedReason,
        removedNote: links.removedNote,
        loadState: links.loadState,
        loadStateAt: links.loadStateAt,
        shortReason: links.shortReason,
        shortNote: links.shortNote,
        toConfirm: links.toConfirm,
        estimatedArrival: shipmentTable.estimatedArrival,
        actualArrival: shipmentTable.actualArrival,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    return this.withSailingNow(rows, companyId);
  },

  /** Every link the sailing ever had, live or taken off, with the shipment's job number - a deleted shipment's too - and where a moved one went. */
  async historyLinks(sailingId: string, companyId: string) {
    const movedTo = alias(sailings, "moved_to");
    return db
      .select({
        jobNumber: shipmentTable.jobNumber,
        linkedAt: links.createdAt,
        linkedByName: links.createdByName,
        linkedNote: links.linkedNote,
        removedAt: links.deletedAt,
        removedByName: links.removedByName,
        removedReason: links.removedReason,
        removedNote: links.removedNote,
        movedToVessel: movedTo.vessel,
        movedToVoyage: movedTo.voyage,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .leftJoin(movedTo, eq(movedTo.id, links.movedToSailingId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(shipmentTable.companyId, companyId)))
      .orderBy(desc(links.createdAt))
      .limit(500);
  },
};
