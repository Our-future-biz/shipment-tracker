import { and, count, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { isLeaving } from "../lib/coLoadingLoadState";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord, type NewCoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingBoxCostChangeTable as costChanges } from "../schemas/coLoadingBoxCost.schema";
import { masterJobTable } from "../schemas/masterJob.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { coLoadingBoxCostRepository } from "./coLoadingBoxCost.repository";
import { coLoadingChangeRepository } from "./coLoadingChange.repository";
import type { BoxCostLineInput } from "../lib/coLoadingBoxCosts";
import { removedSailingWords, type ChangedBy } from "../lib/coLoadingChange";
import { cutoffOnLeaving, cutoffsOf, cutoffStamp, datesBeforeLeaving, isSailingStage, SAILING_STAGE_LABEL, stageHasLeft, type SailingDetails, type SailingFacts } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { type LinkOutcome, LinkedMeanwhile, type MoveJudge, type MoveOutcome, type RemovalJudge, SHOWN_CHANGE, SHOWN_FIELDS, type SaidOfMark, type SailingChange, SailingChangedMeanwhile, type SailingShown, type WithinBox, bookingsWaiting, endLeftBehind, figuresOnLeaving, heldLive, keepLeftBehind, unmarkedOf } from "./coLoadingSailingShared";
import { CoLoadingSailingLists } from "./coLoadingSailingLists";
export { type DepartureLinkRow, type LinkOutcome, type LinkedCargo, type MoveJudge, type MoveOutcome, type RemovalJudge, SLIPPED_DAYS, type SaidOfMark, type SailingChange, SailingChangedMeanwhile, type SailingShown, type WithinBox, endLeftBehind, heldLive, slippedSince } from "./coLoadingSailingShared";

/** When a link was given the mark it has: kept where the mark stays the same and only what was said of it is put right. */
const markedAt = (state: string, at: Date) => sql<Date>`CASE WHEN ${links.loadState} = ${state} THEN ${links.loadStateAt} ELSE ${at.toISOString()}::timestamptz END`;

/** Nobody has said where a rest went: a mark given anew asks it anew (lib/coLoadingRest). */
const NO_REST = { restDecision: "", restSailingId: null, restNote: "", restByName: "", restAt: null } as const;

// A Co-Loading service's sailings (lib/coLoadingSailing), always read within one company.
class CoLoadingSailingRepository extends CoLoadingSailingLists {
  /**
   * Links the shipments to the sailing, all or none, under the sailing's lock (heldLive). `judge`
   * sees the sailing as it is then and returns the note the links keep - why they still go on a
   * sailing closed for cargo (Council Outlay 14, C3), "" on an open one - with, on a sailing that
   * has left, the mark they start with (Test Council S1-07); or it throws to refuse: nothing is
   * linked then. "taken" when one of them was linked meanwhile (to any sailing), which the one live
   * link per shipment refuses; "gone" when the sailing is not found.
   */
  async link(sailingId: string, shipmentIds: string[], companyId: string, by: { id: string; name: string }, judge: (now: CoLoadingSailingRecord) => string | { note: string; loadState?: string }, within?: WithinBox, said?: SaidOfMark): Promise<LinkOutcome> {
    try {
      const outcome = await db.transaction(async (tx): Promise<LinkOutcome> => {
        const [now] = await heldLive(tx, [sailingId], companyId);
        if (!now) return "gone";
        await within?.(tx, now);
        const judged = judge(now);
        const { note, loadState } = typeof judged === "string" ? { note: judged, loadState: undefined } : judged;
        // A mark given with the link is somebody's word about the shipment, kept as a mark set by hand is.
        const marked = loadState ? { loadState, loadStateByName: by.name, loadStateAt: new Date(), shortReason: said?.shortReason ?? "", shortNote: said?.shortNote ?? "" } : {};
        const rows = await tx
          .insert(links)
          .values(shipmentIds.map((shipmentId) => ({ companyId, sailingId, shipmentId, createdById: by.id, createdByName: by.name, linkedNote: note, toConfirm: true, ...marked })))
          .onConflictDoNothing()
          .returning({ id: links.id });
        // Thrown to undo the transaction: that is the "none" of all or none.
        if (rows.length !== shipmentIds.length) throw new LinkedMeanwhile();
        // Linked Short-shipped, it is left behind as before.
        if (loadState !== "short_shipped") await endLeftBehind(tx, companyId, shipmentIds, { sailingId, masterJobId: now.masterJobId });
        // And recorded in the sailing's changes as a mark set by hand is (setLoadStates): who said that they sailed, or did not.
        if (loadState) await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "load_state", oldAmount: null, newAmount: String(rows.length), oldNote: "", newNote: loadState, reason: said?.words ?? "", changedById: by.id, changedByName: by.name });
        return "linked";
      });
      // On a sailing, why it is not on the one its quote named says nothing any more: off this one again, it waits for its own reason.
      if (outcome === "linked") await db.update(shipmentTable).set({ quotedSailingNote: "" }).where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), ne(shipmentTable.quotedSailingNote, "")));
      return outcome;
    } catch (err) {
      if (err instanceof LinkedMeanwhile) return "taken";
      throw err;
    }
  }

  /**
   * Sets the sailing's stage and records the change, together (Council Outlay 14, C3). The row is
   * locked first; `judge` sees the stage it has then and how many of its counted shipments are not
   * yet marked Loaded or Short-shipped (Owl Council 2, L1), and returns the change to record - null
   * for none - or throws to refuse. With `markLoaded`, those unmarked shipments are marked Loaded
   * in the same turn, by the one who sets the stage. A cancelled shipment (`cancelledStatus`) is
   * not counted and keeps its mark. `departureOnLeaving`: the day it left, which becomes its
   * departure date in the same turn when the change makes it leave (Test Council S1-Q2 (b)) - the
   * date moved is recorded as Edit sailing records it, and so is the cut-off, moved to that day when it
   * was after it; set back, it gets the planned ones again (datesBeforeLeaving), recorded too. A sailing that leaves keeps the planning share and the inland weight it left with, and one set
   * back goes by today's again (figuresOnLeaving). `judge` also sees the whole row and how many
   * agents' bookings wait on the sailing. `loadedWords`: what the record says of those marked Loaded here; `screeningProof`:
   * how its parties stood in sanctions screening, kept as it leaves. The sailing as it is now; null when it is not found.
   */
  async setStageRecorded(
    id: string,
    companyId: string,
    stage: string,
    by: { id: string; name: string },
    judge: (now: string, unmarked: number, row: CoLoadingSailingRecord, waitingBookings: number) => SailingChange | null,
    marks: { cancelledStatus: string; markLoaded: (now: string) => boolean; departureOnLeaving?: string; loadedWords?: string; screeningProof?: string } = { cancelledStatus: "", markLoaded: () => false },
  ): Promise<CoLoadingSailingRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      const unmarked = unmarkedOf(id, companyId, marks.cancelledStatus);
      const [open] = await tx.select({ n: count() }).from(links).where(unmarked);
      const change = judge(now.stage, open?.n ?? 0, now, await bookingsWaiting(tx, id, companyId));
      if (!change) return now;
      if (marks.markLoaded(now.stage)) {
        const at = new Date();
        const marked = await tx.update(links).set({ loadState: "loaded", loadStateByName: by.name, loadStateAt: at, shortReason: "", shortNote: "", loadedColli: null, ...NO_REST, updatedAt: at }).where(unmarked).returning({ id: links.id });
        if (marked.length > 0) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "load_state", oldAmount: null, newAmount: String(marked.length), oldNote: "", newNote: "loaded", reason: marks.loadedWords ?? "", changedById: by.id, changedByName: by.name });
      }
      const leaving = stageHasLeft(stage) && !stageHasLeft(now.stage);
      const setBack = !stageHasLeft(stage) && stageHasLeft(now.stage);
      const planned = setBack
        ? datesBeforeLeaving(
            await tx
              .select({ kind: costChanges.kind, oldNote: costChanges.oldNote, newNote: costChanges.newNote, changedAt: costChanges.changedAt })
              .from(costChanges)
              .where(and(eq(costChanges.companyId, companyId), eq(costChanges.sailingId, id), inArray(costChanges.kind, ["stage", "departure", "cutoff"])))
              .orderBy(desc(costChanges.changedAt)),
            now,
          )
        : {};
      const departure = leaving && marks.departureOnLeaving && marks.departureOnLeaving !== now.departureDate ? marks.departureOnLeaving : null;
      // A day it left before its cut-off takes the cut-off with it, as Edit sailing keeps it never after the departure date.
      const cutoff = departure ? cutoffOnLeaving(now.cutoffDate, departure) : null;
      const dates: { departureDate?: string | null; cutoffDate?: string | null; cutoffTime?: string } = { ...planned, ...(departure ? { departureDate: departure } : {}), ...(cutoff ? { cutoffDate: cutoff, cutoffTime: "" } : {}) };
      const [row] = await tx
        .update(sailings)
        .set({ stage, ...(leaving ? await figuresOnLeaving(tx, now) : stageHasLeft(stage) ? {} : { leftPlanningPct: null, leftInlandWeightKg: null }), ...dates, updatedAt: new Date() })
        .where(live)
        .returning();
      await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: change.kind, oldAmount: null, newAmount: null, oldNote: change.oldNote, newNote: change.newNote, changedById: by.id, changedByName: by.name });
      if (marks.screeningProof && isLeaving(now.stage, stage)) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "screening", oldAmount: null, newAmount: null, oldNote: "", newNote: "", reason: marks.screeningProof, changedById: by.id, changedByName: by.name });
      if (dates.departureDate !== undefined) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "departure", oldAmount: null, newAmount: null, oldNote: now.departureDate ?? "", newNote: dates.departureDate ?? "", changedById: by.id, changedByName: by.name });
      if (dates.cutoffDate !== undefined) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "cutoff", oldAmount: null, newAmount: null, oldNote: cutoffStamp(now.cutoffDate, now.cutoffTime), newNote: cutoffStamp(dates.cutoffDate, dates.cutoffTime), changedById: by.id, changedByName: by.name });
      return row ?? null;
    });
  }

  /**
   * Marks where these shipments stand in the sailing's box (Owl Council 2, L1), all or none, with
   * who marked them, and records it in the sailing's changes. One that has the mark already keeps who
   * set it and when, and is not recorded again; where only what was said of it is put right, it keeps the
   * day it was marked: a customer told since then is told. Under the sailing's lock (heldLive),
   * as a link is: `judge` sees the sailing as it is then and throws to refuse - nothing is marked
   * (Review R1-m11). False, with nothing written, when one of them is not on the sailing or the
   * sailing is gone.
   */
  async setLoadStates(sailingId: string, shipmentIds: string[], companyId: string, state: string, by: { id: string; name: string }, judge?: (now: CoLoadingSailingRecord) => void, within?: WithinBox, said?: SaidOfMark, words = ""): Promise<boolean> {
    try {
      return await db.transaction(async (tx) => {
        const [now] = await heldLive(tx, [sailingId], companyId);
        if (!now) return false;
        await within?.(tx, now);
        judge?.(now);
        const at = new Date();
        const on = await tx
          .select({ id: links.id, loadState: links.loadState, shortReason: links.shortReason, shortNote: links.shortNote, loadedColli: links.loadedColli })
          .from(links)
          .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt)));
        if (on.length !== shipmentIds.length) throw new LinkedMeanwhile();
        const other = on.filter((l) => l.loadState !== state || (said && (l.shortReason !== said.shortReason || l.shortNote !== said.shortNote || l.loadedColli !== said.loadedColli))).map((l) => l.id);
        const marked =
          other.length > 0
            ? await tx
                .update(links)
                .set({ loadState: state, loadStateByName: by.name, loadStateAt: markedAt(state, at), shortReason: said?.shortReason ?? "", shortNote: said?.shortNote ?? "", loadedColli: said?.loadedColli ?? null, ...NO_REST, updatedAt: at })
                .where(and(eq(links.companyId, companyId), inArray(links.id, other), isNull(links.deletedAt)))
                .returning({ id: links.id })
            : [];
        // One taken off meanwhile undoes them all.
        if (marked.length !== other.length) throw new LinkedMeanwhile();
        if (state !== "short_shipped") await endLeftBehind(tx, companyId, shipmentIds, { sailingId, masterJobId: now.masterJobId });
        if (marked.length > 0) await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "load_state", oldAmount: null, newAmount: String(marked.length), oldNote: "", newNote: state, reason: [said?.words, words].filter(Boolean).join(" · "), changedById: by.id, changedByName: by.name });
        return true;
      });
    } catch (err) {
      if (err instanceof LinkedMeanwhile) return false;
      throw err;
    }
  }

  /**
   * Keeps where the rest of a shipment loaded in part went (Council Outlay 19, W4), or takes the word back (""), and records
   * it. Both sailings are held (heldLive), so the one it goes on is not removed meanwhile; `judge` sees them and the link as
   * they are then, and returns the words to record or throws to refuse. False when it is not on the sailing.
   */
  async setRest(
    sailingId: string,
    shipmentId: string,
    companyId: string,
    rest: { decision: string; toSailingId: string | null; note: string },
    by: { id: string; name: string },
    judge: (link: { loadState: string; loadedColli: number | null; restAt: Date | null; restByName: string }, from: CoLoadingSailingRecord, to: CoLoadingSailingRecord | null) => string,
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const held = await heldLive(tx, [...new Set([sailingId, ...(rest.toSailingId ? [rest.toSailingId] : [])])], companyId);
      const from = held.find((s) => s.id === sailingId);
      if (!from) return false;
      const [link] = await tx
        .select({ id: links.id, loadState: links.loadState, loadedColli: links.loadedColli, restAt: links.restAt, restByName: links.restByName })
        .from(links)
        .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt)))
        .for("update");
      if (!link) return false;
      const words = judge(link, from, rest.toSailingId ? (held.find((s) => s.id === rest.toSailingId) ?? null) : null);
      const at = new Date();
      await tx
        .update(links)
        .set({ ...(rest.decision ? { restDecision: rest.decision, restSailingId: rest.toSailingId, restNote: rest.note, restByName: by.name, restAt: at } : NO_REST), updatedAt: at })
        .where(eq(links.id, link.id));
      await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "rest", oldNote: "", newNote: words, changedById: by.id, changedByName: by.name });
      return true;
    });
  }

  /**
   * Remembers what each shipment counts in the box now as its figures of the day of linking
   * (Council Outlay 14, C4), and whether it is dangerous goods then (Owl Council 2, C10): only on
   * its live link here, and only where none is remembered yet.
   */
  async rememberLinked(sailingId: string, companyId: string, figures: readonly { shipmentId: string; weightKg: number; volumeCbm: number; dangerous?: boolean }[]): Promise<void> {
    for (const f of figures) {
      await db
        .update(links)
        .set({ linkedWeightKg: String(f.weightKg), linkedVolumeCbm: String(f.volumeCbm), ...(f.dangerous === undefined ? {} : { dangerousAtLink: f.dangerous }) })
        .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(links.shipmentId, f.shipmentId), isNull(links.deletedAt), isNull(links.linkedWeightKg)));
    }
  }

  /**
   * Claims the telling that a shipment turned dangerous goods after it was linked (Owl Council 2,
   * C10): only on its live link here that remembers it was not dangerous then, and only once. False
   * when it was told already, was dangerous when linked, or the link remembers nothing.
   */
  async claimDangerousNotice(sailingId: string, shipmentId: string, companyId: string): Promise<boolean> {
    const rows = await db
      .update(links)
      .set({ dangerousToldAt: new Date() })
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt), eq(links.dangerousAtLink, false), isNull(links.dangerousToldAt)))
      .returning({ id: links.id });
    return rows.length > 0;
  }

  /** When that telling was claimed on the shipment's live link here; null when it was not. */
  async dangerousToldAt(sailingId: string, shipmentId: string, companyId: string): Promise<Date | null> {
    const [row] = await db
      .select({ at: links.dangerousToldAt })
      .from(links)
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt)));
    return row?.at ?? null;
  }

  /** Gives that claim back: the line could not be written, so the next change tells. */
  async unclaimDangerousNotice(sailingId: string, shipmentId: string, companyId: string): Promise<void> {
    await db.update(links).set({ dangerousToldAt: null }).where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt)));
  }

  /** The shipment left its Master Job: whether it was in that one's box says nothing any more. In the turn that takes it off. */
  async forgetLeftBehind(tx: Tx, shipmentId: string, companyId: string): Promise<void> {
    await tx
      .update(links)
      .set({ leftBehindMasterJobId: null })
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNotNull(links.leftBehindMasterJobId)));
  }

  /** Clears the sailing's Master Job and records it in the sailing's changes, together. False, with nothing written, when `masterJobId` is given and it has another one, or none, by now. */
  async clearMasterJob(sailingId: string, companyId: string, was: string, by: { id: string; name: string }, masterJobId?: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [now] = await tx.select({ masterJobId: sailings.masterJobId }).from(sailings).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId))).for("update");
      if (masterJobId && now?.masterJobId !== masterJobId) return false;
      // Those Short-shipped on it were not in the Master Job's box, whether it is still the sailing's or not.
      await tx.update(links).set({ leftBehindMasterJobId: keepLeftBehind }).where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(links.loadState, "short_shipped")));
      await tx.update(sailings).set({ masterJobId: null, updatedAt: new Date() }).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId)));
      await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "master_job", oldNote: was, newNote: "", changedById: by.id, changedByName: by.name });
      return true;
    });
  }

  /**
   * Gives the sailing its Master Job and records it, together, under the sailing's lock (Council
   * Outlay 14, C2). `judge` sees the sailing as it is then and throws to refuse: nothing is made or
   * written then. `masterJob` gives the Master Job to set - for "Create master job" it is made there
   * and then, in the same transaction (`tx`), so the two are kept together or not at all, and of two
   * creates at one moment the second waits, finds the first one's and makes none. The one live sailing per Master Job is the database's (co_loading_sailing_one_master_job):
   * a Master Job another sailing took meanwhile throws its unique violation, and nothing is written.
   * The Master Job set; null when the sailing is not found.
   */
  async setMasterJobJudged<T extends { id: string; mczNumber: string }>(
    sailingId: string,
    companyId: string,
    by: { id: string; name: string },
    judge: (now: CoLoadingSailingRecord) => Promise<void>,
    masterJob: (tx: Tx) => Promise<T>,
  ): Promise<T | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      await judge(now);
      const set = await masterJob(tx);
      await tx.update(sailings).set({ masterJobId: set.id, updatedAt: new Date() }).where(live);
      // Left behind by another sailing of it, and now in this one's box: the mark here is the one that counts.
      const here = await tx.select({ id: links.shipmentId }).from(links).where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt)));
      await endLeftBehind(tx, companyId, here.map((l) => l.id), { sailingId, masterJobId: set.id });
      await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "master_job", oldNote: "", newNote: set.mczNumber, changedById: by.id, changedByName: by.name });
      return set;
    });
  }

  /** Marks whether the people who must act were told that the sailing's box is over its limit. */
  async setOverNotified(sailingId: string, companyId: string, told: boolean): Promise<void> {
    await db.update(sailings).set({ overNotified: told }).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId)));
  }

  /**
   * Claims the telling that the sailing's box is over its limit (Council Outlay 14, C4): sets the
   * mark only where it is not set yet, so of two saves at one moment one tells. False when it was
   * set already - somebody tells, or told - or the sailing is gone.
   */
  async claimOverNotice(sailingId: string, companyId: string): Promise<boolean> {
    const rows = await db
      .update(sailings)
      .set({ overNotified: true })
      .where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt), eq(sailings.overNotified, false)))
      .returning({ id: sailings.id });
    return rows.length > 0;
  }

  /** Takes the shipment off the sailing, recording who did and why; false when it was not on it: unlinkMany of one. */
  async unlink(sailingId: string, shipmentId: string, companyId: string, by: { id: string; name: string }, judge?: RemovalJudge): Promise<boolean> {
    return this.unlinkMany(sailingId, [shipmentId], companyId, by, judge);
  }

  /**
   * A deleted shipment leaves its box: its live link, if it has one, is taken off and says why.
   * The sailing it left; null when it was on none.
   */
  async dropDeletedShipment(shipmentId: string, companyId: string, by: { id: string | null; name: string }): Promise<string | null> {
    const [row] = await db
      .update(links)
      .set({ deletedAt: new Date(), updatedAt: new Date(), removedById: by.id, removedByName: by.name, removedReason: "shipment_deleted", leftBehindMasterJobId: keepLeftBehind })
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt)))
      .returning({ sailingId: links.sailingId });
    return row?.sailingId ?? null;
  }

  /**
   * "Edit sailing" in one turn (Council Review 7, K13; Council Outlay 14, A2): sets the sailing's
   * facts (vessel, voyage, ports, HUB, container type), its number of containers, its cut-off and -
   * when given - its departure date, and records every change, together or not at all. The sailing's
   * row is locked first, the lock a save of its box costs takes (coLoadingBoxCost.repository save),
   * so no cost is set between the judging and the writing. `judge` sees the sailing as it is then,
   * with the containers that have a cost a person set (coLoadingBoxCost.repository costedContainers),
   * and returns the changes to record or throws to refuse: nothing is written then. `expected` is the
   * sailing as the form showed it: when it differs from the sailing as it is, SailingChangedMeanwhile
   * is thrown and nothing is written. `defaults`: the service's default costs, which a container added
   * here gets in the same turn. The sailing as it is now; null when it is not found.
   */
  async setDetailsRecorded(
    id: string,
    companyId: string,
    details: SailingDetails,
    by: { id: string; name: string },
    judge: (now: CoLoadingSailingRecord, costedContainers: number[]) => { changes: SailingChange[]; facts: SailingFacts },
    expected: SailingShown | null = null,
    defaults: { lines: readonly BoxCostLineInput[]; by: { id: null; name: string } } | null = null,
  ): Promise<CoLoadingSailingRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      // Saved from a form that showed the sailing as it no longer is (Owl Council 2, T6): a colleague's
      // change - a new cut-off - is not written over unseen. Named: what differs, and who made the
      // last change of one of those fields - not whoever last ticked or marked something on it
      // (Test Council S1-10).
      const differ = expected ? SHOWN_FIELDS.filter((f) => expected[f] !== undefined && now[f] !== expected[f]) : [];
      if (differ.length > 0) {
        const [last] = await tx
          .select({ by: costChanges.changedByName })
          .from(costChanges)
          .where(and(eq(costChanges.companyId, companyId), eq(costChanges.sailingId, id), eq(costChanges.containerNo, 0), inArray(costChanges.kind, differ.map((f) => SHOWN_CHANGE[f].kind))))
          .orderBy(desc(costChanges.changedAt))
          .limit(1);
        throw new SailingChangedMeanwhile(last?.by ?? "", [...new Set(differ.map((f) => SHOWN_CHANGE[f].words))]);
      }
      const { changes, facts } = judge(now, await coLoadingBoxCostRepository.costedContainers(id, companyId, tx));
      const [row] = await tx
        .update(sailings)
        .set({
          ...facts,
          containerCount: details.containerCount,
          ...cutoffsOf(details, now),
          ...(details.departureDate !== undefined ? { departureDate: details.departureDate } : {}),
          updatedAt: new Date(),
        })
        .where(live)
        .returning();
      if (changes.length > 0) {
        await tx.insert(costChanges).values(
          changes.map((c) => ({
            companyId,
            sailingId: id,
            // 0: the change is of the sailing, not of one container.
            containerNo: 0,
            kind: c.kind,
            oldAmount: c.oldAmount === null ? null : String(c.oldAmount),
            newAmount: c.newAmount === null ? null : String(c.newAmount),
            oldNote: c.oldNote,
            newNote: c.newNote,
            changedById: by.id,
            changedByName: by.name,
          })),
        );
      }
      if (defaults) await coLoadingBoxCostRepository.addDefaults(tx, id, companyId, now.containerCount, details.containerCount, stageHasLeft(now.stage), defaults.lines, defaults.by);
      return row ?? null;
    });
  }

  /**
   * Removes a sailing made by mistake, under the lock a save of its box costs takes, and that a link
   * or a move waits for (heldLive): nothing goes on it between the judging and the removal. `judge`
   * sees how many live shipments it holds, which containers have a cost a person set, the MCZ
   * number of its Master Job (null for none, or for one deleted since), how many of the shipments are
   * cancelled and how many agents' bookings wait on it, and throws to refuse: nothing is removed then. Its service's history keeps who removed it.
   * False when the sailing is not found.
   */
  async removeJudged(id: string, companyId: string, by: ChangedBy, judge: (linkedShipments: number, costedContainers: number[], masterJob: string | null, cancelledShipments: number, waitingBookings: number) => void): Promise<boolean> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return false;
      const [linked] = await tx
        .select({ n: count(), cancelled: sql<number>`(count(*) filter (where ${shipmentTable.status} = ${CANCELLED_STATUS}))::int` })
        .from(links)
        .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
        .where(and(eq(links.companyId, companyId), eq(links.sailingId, id), isNull(links.deletedAt), isNull(shipmentTable.deletedAt)));
      const [masterJob] = now.masterJobId
        ? await tx.select({ mczNumber: masterJobTable.mczNumber }).from(masterJobTable).where(and(eq(masterJobTable.id, now.masterJobId), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
        : [];
      const waitingBookings = await bookingsWaiting(tx, id, companyId);
      judge(linked?.n ?? 0, await coLoadingBoxCostRepository.costedContainers(id, companyId, tx), masterJob?.mczNumber ?? null, linked?.cancelled ?? 0, waitingBookings);
      const at = new Date();
      await tx.update(sailings).set({ deletedAt: at, updatedAt: at }).where(live);
      const words = removedSailingWords(now, isSailingStage(now.stage) ? SAILING_STAGE_LABEL[now.stage] : now.stage);
      await coLoadingChangeRepository.record(tx, companyId, now.serviceId, [{ kind: "sailing_removed", oldValue: words, newValue: "" }], by);
      return true;
    });
  }

  /**
   * Cancels a sailing (Council Outlay 19, K14), under the lock a link, a move and a booking wait for: it goes off every list
   * as a removed one does, and keeps who cancelled it, when and why (getKept). `judge` sees its stage, how many live shipments
   * it still holds and how many agents' bookings wait on it, and throws to refuse. What it had: the MCZ number of its Master
   * Job, which stays, and the containers with a cost a person set. Null when the sailing is not found.
   */
  async cancelJudged(id: string, companyId: string, by: ChangedBy, reason: string, judge: (stage: string, linkedShipments: number, waitingBookings: number) => void): Promise<{ masterJob: string | null; costedContainers: number[] } | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      const [linked] = await tx
        .select({ n: count() })
        .from(links)
        .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
        .where(and(eq(links.companyId, companyId), eq(links.sailingId, id), isNull(links.deletedAt), isNull(shipmentTable.deletedAt)));
      judge(now.stage, linked?.n ?? 0, await bookingsWaiting(tx, id, companyId));
      const [masterJob] = now.masterJobId
        ? await tx.select({ mczNumber: masterJobTable.mczNumber }).from(masterJobTable).where(and(eq(masterJobTable.id, now.masterJobId), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
        : [];
      const costedContainers = await coLoadingBoxCostRepository.costedContainers(id, companyId, tx);
      const at = new Date();
      await tx.update(sailings).set({ deletedAt: at, updatedAt: at, cancelledAt: at, cancelledByName: by.name, cancelReason: reason }).where(live);
      await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "cancelled", oldNote: "", newNote: reason, changedById: by.id, changedByName: by.name });
      await coLoadingChangeRepository.record(tx, companyId, now.serviceId, [{ kind: "sailing_cancelled", oldValue: removedSailingWords(now, isSailingStage(now.stage) ? SAILING_STAGE_LABEL[now.stage] : now.stage), newValue: reason }], by);
      return { masterJob: masterJob?.mczNumber ?? null, costedContainers };
    });
  }

  /** Moves the shipment from one sailing to another in one turn: moveMany of one. */
  async move(fromSailingId: string, toSailingId: string, shipmentId: string, companyId: string, by: { id: string; name: string }, note: string, judge: MoveJudge): Promise<MoveOutcome> {
    return this.moveMany(fromSailingId, toSailingId, [shipmentId], companyId, by, note, judge);
  }

  /**
   * Moves several shipments from one sailing to another in one turn, all or none (Council Outlay 14,
   * A9): each link here is taken off, saying where it went and why, and each is linked there. Both
   * sailings are held first (heldLive): `judge` sees them as they are then - the target null when it
   * is gone - and returns the note the new links keep (why they still go on a sailing closed for
   * cargo) or throws to refuse: nothing is written then. "not_on_it", with nothing written, when one
   * of them is not on the first sailing; "gone" when the first sailing is not found.
   */
  async moveMany(fromSailingId: string, toSailingId: string, shipmentIds: string[], companyId: string, by: { id: string; name: string }, note: string, judge: MoveJudge, within?: WithinBox): Promise<MoveOutcome> {
    try {
      return await db.transaction(async (tx) => {
        const held = await heldLive(tx, [fromSailingId, toSailingId], companyId);
        const from = held.find((r) => r.id === fromSailingId);
        if (!from) return "gone";
        const target = held.find((r) => r.id === toSailingId) ?? null;
        const linkedNote = judge(from, target);
        if (target) await within?.(tx, target, from);
        const now = new Date();
        const off = await tx
          .update(links)
          .set({ deletedAt: now, updatedAt: now, removedById: by.id, removedByName: by.name, removedReason: "moved", movedToSailingId: toSailingId, removedNote: note, leftBehindMasterJobId: keepLeftBehind })
          .where(and(eq(links.companyId, companyId), eq(links.sailingId, fromSailingId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt)))
          .returning({ id: links.id });
        // Thrown to undo the transaction: that is the "none" of all or none.
        if (off.length !== shipmentIds.length) throw new LinkedMeanwhile();
        await tx.insert(links).values(shipmentIds.map((shipmentId) => ({ companyId, sailingId: toSailingId, shipmentId, createdById: by.id, createdByName: by.name, linkedNote })));
        await endLeftBehind(tx, companyId, shipmentIds, { sailingId: toSailingId, masterJobId: held.find((r) => r.id === toSailingId)?.masterJobId });
        return "moved";
      });
    } catch (err) {
      if (err instanceof LinkedMeanwhile) return "not_on_it";
      throw err;
    }
  }

  /**
   * Takes several shipments off the sailing in one turn, all or none, recording who did and why;
   * false when one of them was not on it, or the sailing is gone. With `judge`, the sailing is held
   * first (heldLive): it sees the sailing as it is then and returns the reason the links keep - asked
   * once the sailing is no longer Open (Owl Council 2, C11) - or throws to refuse: nothing is taken off then.
   * `why`: "cancelled" for those sent to the waiting list with their sailing (Council Outlay 19, K14).
   */
  async unlinkMany(sailingId: string, shipmentIds: string[], companyId: string, by: { id: string; name: string }, judge?: RemovalJudge, why: "removed" | "cancelled" = "removed"): Promise<boolean> {
    try {
      return await db.transaction(async (tx) => {
        let note = "";
        if (judge) {
          const [now] = await heldLive(tx, [sailingId], companyId);
          if (!now) return false;
          note = judge(now);
        }
        const off = await tx
          .update(links)
          .set({ deletedAt: new Date(), updatedAt: new Date(), removedById: by.id, removedByName: by.name, removedReason: why, removedNote: note, leftBehindMasterJobId: keepLeftBehind })
          .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt)))
          .returning({ id: links.id });
        if (off.length !== shipmentIds.length) throw new LinkedMeanwhile();
        return true;
      });
    } catch (err) {
      if (err instanceof LinkedMeanwhile) return false;
      throw err;
    }
  }

  /** Several sailings of one service in one transaction, in turns with another such call: those the service has (`same`) are left out. */
  async createSeveral(serviceId: string, companyId: string, values: NewCoLoadingSailingRecord[], same: (a: CoLoadingSailingRecord, b: CoLoadingSailingRecord) => boolean): Promise<CoLoadingSailingRecord[]> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-several:${companyId}:${serviceId}`}))`);
      const has = await tx.select().from(sailings).where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, serviceId), isNull(sailings.deletedAt)));
      const fresh = values.filter((v) => !has.some((s) => same(s, v as CoLoadingSailingRecord)));
      return fresh.length > 0 ? tx.insert(sailings).values(fresh).returning() : [];
    });
  }

  /** `within`: written with it, in one transaction; it throws to undo both. */
  async create(values: NewCoLoadingSailingRecord, within?: (tx: Tx, row: CoLoadingSailingRecord) => Promise<void>): Promise<CoLoadingSailingRecord> {
    if (!within) {
      const [row] = await db.insert(sailings).values(values).returning();
      return row!;
    }
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(sailings).values(values).returning();
      await within(tx, row!);
      return row!;
    });
  }
}

export const coLoadingSailingRepository = new CoLoadingSailingRepository();
