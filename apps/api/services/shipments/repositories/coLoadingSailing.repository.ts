import { and, asc, between, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isUuid } from "../../../lib/uuid";
import { db, type Tx } from "../db/db";
import {
  coLoadingSailingTable as sailings,
  type CoLoadingSailingRecord,
  type NewCoLoadingSailingRecord,
} from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingAgentBookingTable as agentBookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingBoxCostChangeTable as costChanges, coLoadingBoxCostTable as boxCosts } from "../schemas/coLoadingBoxCost.schema";
import { coLoadingServiceTable } from "../schemas/coLoadingService.schema";
import { coLoadingSettingTable } from "../schemas/coLoadingSetting.schema";
import { cargoDimensionTable as dimensions } from "../schemas/cargoDimension.schema";
import { containerTable } from "../schemas/container.schema";
import { masterJobTable } from "../schemas/masterJob.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { coLoadingBoxCostRepository } from "./coLoadingBoxCost.repository";
import { coLoadingChangeRepository } from "./coLoadingChange.repository";
import { coLoadingPartyScreeningRepository } from "./coLoadingPartyScreening.repository";
import { serviceNameKey, waitingForBox } from "./shipment.repository";
import type { MeasuredFigures } from "../interfaces/interfaces";
import { boxFigures, type BoxShipment } from "../lib/boxUtilization";
import { coLoadingAgentCargoTable as agentCargo } from "../schemas/coLoadingAgentCargo.schema";
import type { BoxCostLineInput } from "../lib/coLoadingBoxCosts";
import { MONTH_READ_LIMIT } from "../lib/coLoadingAccruals";
import { removedSailingWords, type ChangedBy } from "../lib/coLoadingChange";
import { cutoffOnLeaving, datesBeforeLeaving, isSailingStage, SAILING_STAGE_LABEL, stageHasLeft, type SailingDetails, type SailingFacts } from "../lib/coLoadingSailing";
import { DEFAULT_PLANNING_VOLUME_PCT } from "../lib/coLoadingSettings";
import type { ShipmentParties } from "../lib/coLoadingScreening";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";

/** A change of a sailing that moves its box costs, as the record of changes keeps it (lib/coLoadingBoxCosts sailingDetailChanges). */
export interface SailingChange {
  kind: string;
  oldAmount: number | null;
  newAmount: number | null;
  oldNote: string;
  newNote: string;
}

/** A linked shipment as stored: what the box's fill reads, and what kind of shipment it is. */
export type LinkedCargo = Omit<BoxShipment, "cancelled" | "odd"> & {
  /** The customer in the Customer Database; null for a name typed by hand. */
  customerId: string | null;
  freightMode: string;
  loadType: string;
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  /** A Domestic or Road Department job's rates go by its delivery. */
  department: string;
  plannedDeliveryDate: string | null;
  actualDeliveryDate: string | null;
  masterJobId: string | null;
};

// One of the shipments to link got a live link meanwhile (or, for a move or a removal of several, one was no longer on the sailing): the writes of this call are undone.
class LinkedMeanwhile extends Error {}

/** How a link went: made; refused because a shipment was linked meanwhile (to any sailing); or the sailing is gone. */
export type LinkOutcome = "linked" | "taken" | "gone";

/** How a move went: made; refused because a shipment is no longer on the first sailing; or that sailing is gone. */
export type MoveOutcome = "moved" | "not_on_it" | "gone";

/** The planning share and the service's inland weight a sailing leaves with: its box is measured by them from then on. */
async function figuresOnLeaving(tx: Tx, sailing: Pick<CoLoadingSailingRecord, "companyId" | "serviceId">): Promise<{ leftPlanningPct: number; leftInlandWeightKg: number | null }> {
  const [setting] = await tx.select({ pct: coLoadingSettingTable.planningVolumePct }).from(coLoadingSettingTable).where(eq(coLoadingSettingTable.companyId, sailing.companyId));
  const [service] = await tx
    .select({ inlandWeightKg: coLoadingServiceTable.inlandWeightKg })
    .from(coLoadingServiceTable)
    .where(and(eq(coLoadingServiceTable.id, sailing.serviceId), eq(coLoadingServiceTable.companyId, sailing.companyId)));
  return { leftPlanningPct: setting?.pct ?? DEFAULT_PLANNING_VOLUME_PCT, leftInlandWeightKg: service?.inlandWeightKg ?? null };
}

/** A move judged under both sailings' lock: the note the new links keep, or a throw to refuse. */
export type MoveJudge = (from: CoLoadingSailingRecord, to: CoLoadingSailingRecord | null) => string;

/** A removal judged under the sailing's lock: the reason the links taken off keep ("" for none), or a throw to refuse. */
export type RemovalJudge = (now: CoLoadingSailingRecord) => string;

/**
 * "Edit sailing" was saved from a form that showed the sailing as it no longer is: nothing is
 * written. `by`: who made the last change of one of the fields that differ, "" when not known;
 * `fields`: those fields, in words ("cut-off") (Test Council S1-10).
 */
export class SailingChangedMeanwhile extends Error {
  constructor(
    readonly by: string,
    readonly fields: readonly string[] = [],
  ) {
    super("The sailing was changed meanwhile");
  }
}

/** What "Edit sailing" changes of a sailing, as a form shows it: compared with the stored sailing before a save over it. */
export type SailingShown = SailingFacts & { containerCount: number; cutoffDate: string | null; departureDate: string | null; /** The containers it showed with box costs, for the judge (lib/coLoadingSailing costsNotShown). */ costedContainers?: number[] };

const SHOWN_FIELDS = ["vessel", "voyage", "pol", "pod", "hub", "containerType", "containerCount", "cutoffDate", "departureDate"] as const;

/** Each field the form shows: the kind its change is kept under in the sailing's record, and its name in words. */
const SHOWN_CHANGE: Record<(typeof SHOWN_FIELDS)[number], { kind: string; words: string }> = {
  vessel: { kind: "vessel", words: "vessel" },
  voyage: { kind: "voyage", words: "voyage" },
  pol: { kind: "pol", words: "Port of Loading" },
  pod: { kind: "pod", words: "Port of Discharge" },
  hub: { kind: "hub", words: "HUB" },
  containerType: { kind: "container_type", words: "container type" },
  containerCount: { kind: "containers", words: "number of containers" },
  cutoffDate: { kind: "cutoff", words: "cut-off" },
  departureDate: { kind: "departure", words: "departure date" },
};

/**
 * What a link keeps of its Short-shipped mark as it, or the sailing's Master Job, is taken off: the Master Job the
 * shipment was left behind of and is still on - else what it kept already (leftBehindOf). For an update of links, while
 * the sailing still has its Master Job.
 */
const keepLeftBehind = sql`CASE WHEN ${links.loadState} = 'short_shipped' THEN COALESCE((
  SELECT ${sailings.masterJobId} FROM ${sailings}
  JOIN ${shipmentTable} ON ${shipmentTable.masterJobId} = ${sailings.masterJobId} AND ${shipmentTable.companyId} = ${sailings.companyId}
  WHERE ${sailings.id} = ${links.sailingId} AND ${sailings.companyId} = ${links.companyId} AND ${shipmentTable.id} = ${links.shipmentId}
), ${links.leftBehindMasterJobId}) END`;

/** On this sailing, or on one of its Master Job, anew: what an earlier link there kept (keepLeftBehind) is over, the live link says it now. */
export async function endLeftBehind(tx: Tx, companyId: string, shipmentIds: string[], on: { sailingId: string; masterJobId: string | null | undefined }): Promise<void> {
  if (shipmentIds.length === 0) return;
  await tx
    .update(links)
    .set({ leftBehindMasterJobId: null })
    .where(
      and(
        eq(links.companyId, companyId),
        inArray(links.shipmentId, shipmentIds),
        isNotNull(links.deletedAt),
        isNotNull(links.leftBehindMasterJobId),
        or(eq(links.sailingId, on.sailingId), on.masterJobId ? eq(links.leftBehindMasterJobId, on.masterJobId) : undefined),
      ),
    );
}

/** How many days back the board keeps a slipped sailing in sight (Test Council S1-09): older ones are counted, not listed. */
export const SLIPPED_DAYS = 60;

/** The first day a slipped sailing is still listed on the board, SLIPPED_DAYS before `today` (both YYYY-MM-DD). */
export const slippedSince = (today: string): string => new Date(Date.parse(`${today}T00:00:00Z`) - SLIPPED_DAYS * 86_400_000).toISOString().slice(0, 10);

/** The day a sailing not set to Departed is late after: its departure date, without one its cut-off (lib/coLoadingSailing sailingLate, in SQL); null with neither. */
const dueDay = sql`COALESCE(${sailings.departureDate}, ${sailings.cutoffDate})`;

/** A shipment on a sailing as "Departed" weighs it (lib/coLoadingRoll departurePlan). */
export interface DepartureLinkRow {
  id: string;
  jobNumber: string;
  status: string;
  loadState: string;
  actualDeparture: string | null;
  masterJobId: string | null;
  personInCharge: string;
  holidayCover: string;
}

/** The live links of a sailing whose shipments count and are not yet marked Loaded or Short-shipped (lib/coLoadingLoadState notMarked). */
const unmarkedOf = (sailingId: string, companyId: string, cancelledStatus: string): SQL =>
  and(
    eq(links.companyId, companyId),
    eq(links.sailingId, sailingId),
    isNull(links.deletedAt),
    inArray(links.loadState, ["booked", "in_hub"]),
    sql`EXISTS (SELECT 1 FROM ${shipmentTable} WHERE ${shipmentTable.id} = ${links.shipmentId} AND ${shipmentTable.companyId} = ${links.companyId} AND ${shipmentTable.deletedAt} IS NULL AND ${shipmentTable.status} <> ${cancelledStatus})`,
  )!;

/** How many agents' bookings wait on the sailing. Under its lock: a new one holds the sailing too (heldLive). */
async function bookingsWaiting(tx: Tx, sailingId: string, companyId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(agentBookings).where(and(eq(agentBookings.companyId, companyId), eq(agentBookings.sailingId, sailingId), eq(agentBookings.status, "waiting"), isNull(agentBookings.deletedAt)));
  return row?.n ?? 0;
}

/** What was said with a mark, as the link keeps it, and in words for the sailing's record of changes. */
export interface SaidOfMark {
  shortReason: string;
  shortNote: string;
  loadedColli: number | null;
  words: string;
}

/** A check of the box that takes the shipments, in the transaction that puts them in - or marks them - and before it does; `from`: the sailing they are moved off. It throws to refuse. */
export type WithinBox = (tx: Tx, sailing: CoLoadingSailingRecord, from?: CoLoadingSailingRecord) => Promise<void>;

/**
 * The live sailings of these ids, held with a lock that a removal of one (removeJudged), an Edit
 * sailing and a save of its box costs wait for - and that waits for them: what is judged under it
 * stays true until the transaction ends. Links and moves take it, so no shipment goes on a sailing
 * removed meanwhile; they do not wait for each other. In the order of the ids, always the same.
 */
export const heldLive = (tx: Tx, ids: string[], companyId: string): Promise<CoLoadingSailingRecord[]> =>
  tx
    .select()
    .from(sailings)
    .where(and(inArray(sailings.id, ids), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
    .orderBy(asc(sailings.id))
    .for("share");

/** The live sailings of these services that have not left by their stage. */
const stillHere = (serviceIds: string[], companyId: string) => and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), inArray(sailings.stage, ["open", "closed"]));

/** Those of onTheWaterOfServices. */
const onWater = (serviceIds: string[], companyId: string, arrivedSince?: Date) => {
  const exportService = sql`EXISTS (SELECT 1 FROM ${coLoadingServiceTable} WHERE ${coLoadingServiceTable.id} = ${sailings.serviceId} AND ${coLoadingServiceTable.companyId} = ${sailings.companyId} AND ${coLoadingServiceTable.direction} = 'export')`;
  const lately = arrivedSince
    ? and(
        inArray(sailings.stage, ["arrived", "devanned"]),
        sql`EXISTS (SELECT 1 FROM ${costChanges} WHERE ${costChanges.companyId} = ${sailings.companyId} AND ${costChanges.sailingId} = ${sailings.id} AND ${costChanges.kind} = 'stage' AND ${costChanges.newNote} ~ '^(Arrived|Devanned)' AND ${costChanges.changedAt} >= ${arrivedSince.toISOString()}::timestamptz)`,
      )
    : undefined;
  return and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), or(eq(sailings.stage, "departed"), and(eq(sailings.stage, "arrived"), sql`NOT ${exportService}`), lately));
};

// A Co-Loading service's sailings (lib/coLoadingSailing), always read within one company.
class CoLoadingSailingRepository {
  /** The service's live sailings, the last one made first; the page orders them by departure. */
  async listByService(serviceId: string, companyId: string): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, serviceId), isNull(sailings.deletedAt)))
      .orderBy(desc(sailings.createdAt), desc(sailings.id));
  }

  /** The live sailing, or null; an id that is none finds nothing, never the database's error. */
  async get(id: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    if (!isUuid(id)) return null;
    const [row] = await db
      .select()
      .from(sailings)
      .where(and(eq(sailings.id, id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The company's live shipments of these ids, as linking judges them: reference, status, Service Name and what kind of shipment it is. */
  async shipmentsToLink(shipmentIds: string[], companyId: string): Promise<{ id: string; jobNumber: string; status: string; serviceName: string; freightMode: string; loadType: string; tradeDirection: string }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, status: shipmentTable.status, serviceName: shipmentTable.serviceName, freightMode: shipmentTable.freightMode, loadType: shipmentTable.loadType, tradeDirection: shipmentTable.tradeDirection })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)));
  }

  /** The live sailings these shipments are on now (their live links), with each sailing's vessel and voyage. */
  async sailingsOf(shipmentIds: string[], companyId: string): Promise<{ shipmentId: string; sailingId: string; serviceId: string; loadState: string; vessel: string; voyage: string }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ shipmentId: links.shipmentId, sailingId: links.sailingId, serviceId: sailings.serviceId, loadState: links.loadState, vessel: sailings.vessel, voyage: sailings.voyage })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)));
  }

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
      return await db.transaction(async (tx) => {
        const [now] = await heldLive(tx, [sailingId], companyId);
        if (!now) return "gone";
        await within?.(tx, now);
        const judged = judge(now);
        const { note, loadState } = typeof judged === "string" ? { note: judged, loadState: undefined } : judged;
        // A mark given with the link is somebody's word about the shipment, kept as a mark set by hand is.
        const marked = loadState ? { loadState, loadStateByName: by.name, loadStateAt: new Date(), shortReason: said?.shortReason ?? "", shortNote: said?.shortNote ?? "" } : {};
        const rows = await tx
          .insert(links)
          .values(shipmentIds.map((shipmentId) => ({ companyId, sailingId, shipmentId, createdById: by.id, createdByName: by.name, linkedNote: note, ...marked })))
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
   * agents' bookings wait on the sailing. The sailing as it is now; null when it is not found.
   */
  async setStageRecorded(
    id: string,
    companyId: string,
    stage: string,
    by: { id: string; name: string },
    judge: (now: string, unmarked: number, row: CoLoadingSailingRecord, waitingBookings: number) => SailingChange | null,
    marks: { cancelledStatus: string; markLoaded: (now: string) => boolean; departureOnLeaving?: string } = { cancelledStatus: "", markLoaded: () => false },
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
        const marked = await tx.update(links).set({ loadState: "loaded", loadStateByName: by.name, loadStateAt: at, shortReason: "", shortNote: "", loadedColli: null, updatedAt: at }).where(unmarked).returning({ id: links.id });
        if (marked.length > 0) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "load_state", oldAmount: null, newAmount: String(marked.length), oldNote: "", newNote: "loaded", changedById: by.id, changedByName: by.name });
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
      const dates: { departureDate?: string | null; cutoffDate?: string | null } = { ...planned, ...(departure ? { departureDate: departure } : {}), ...(cutoff ? { cutoffDate: cutoff } : {}) };
      const [row] = await tx
        .update(sailings)
        .set({ stage, ...(leaving ? await figuresOnLeaving(tx, now) : stageHasLeft(stage) ? {} : { leftPlanningPct: null, leftInlandWeightKg: null }), ...dates, updatedAt: new Date() })
        .where(live)
        .returning();
      await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: change.kind, oldAmount: null, newAmount: null, oldNote: change.oldNote, newNote: change.newNote, changedById: by.id, changedByName: by.name });
      if (dates.departureDate !== undefined) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "departure", oldAmount: null, newAmount: null, oldNote: now.departureDate ?? "", newNote: dates.departureDate ?? "", changedById: by.id, changedByName: by.name });
      if (dates.cutoffDate !== undefined) await tx.insert(costChanges).values({ companyId, sailingId: id, containerNo: 0, kind: "cutoff", oldAmount: null, newAmount: null, oldNote: now.cutoffDate ?? "", newNote: dates.cutoffDate ?? "", changedById: by.id, changedByName: by.name });
      return row ?? null;
    });
  }

  /**
   * Marks where these shipments stand in the sailing's box (Owl Council 2, L1), all or none, with
   * who marked them, and records it in the sailing's changes. One that has the mark already keeps who
   * set it and when, and is not recorded again. Under the sailing's lock (heldLive),
   * as a link is: `judge` sees the sailing as it is then and throws to refuse - nothing is marked
   * (Review R1-m11). False, with nothing written, when one of them is not on the sailing or the
   * sailing is gone.
   */
  async setLoadStates(sailingId: string, shipmentIds: string[], companyId: string, state: string, by: { id: string; name: string }, judge?: (now: CoLoadingSailingRecord) => void, within?: WithinBox, said?: SaidOfMark): Promise<boolean> {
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
                .set({ loadState: state, loadStateByName: by.name, loadStateAt: at, shortReason: said?.shortReason ?? "", shortNote: said?.shortNote ?? "", loadedColli: said?.loadedColli ?? null, updatedAt: at })
                .where(and(eq(links.companyId, companyId), inArray(links.id, other), isNull(links.deletedAt)))
                .returning({ id: links.id })
            : [];
        // One taken off meanwhile undoes them all.
        if (marked.length !== other.length) throw new LinkedMeanwhile();
        if (state !== "short_shipped") await endLeftBehind(tx, companyId, shipmentIds, { sailingId, masterJobId: now.masterJobId });
        if (marked.length > 0) await tx.insert(costChanges).values({ companyId, sailingId, containerNo: 0, kind: "load_state", oldAmount: null, newAmount: String(marked.length), oldNote: "", newNote: state, reason: said?.words ?? "", changedById: by.id, changedByName: by.name });
        return true;
      });
    } catch (err) {
      if (err instanceof LinkedMeanwhile) return false;
      throw err;
    }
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

  /** A shipment's job number and the people on it, for a notice in its chat; null when it is not found. */
  async peopleOf(shipmentId: string, companyId: string): Promise<{ jobNumber: string; personInCharge: string; holidayCover: string; salesPerson: string } | null> {
    const [row] = await db
      .select({ jobNumber: shipmentTable.jobNumber, personInCharge: shipmentTable.personInCharge, holidayCover: shipmentTable.holidayCover, salesPerson: shipmentTable.salesPerson })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.id, shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The live sailing that has this Master Job as its own, if any: a Master Job belongs to one sailing. */
  async sailingOfMasterJob(masterJobId: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    const [row] = await db.select().from(sailings).where(and(eq(sailings.companyId, companyId), eq(sailings.masterJobId, masterJobId), isNull(sailings.deletedAt))).limit(1);
    return row ?? null;
  }

  /**
   * The shipments that were not in this Master Job's box: Short-shipped on the live sailing it belongs to, or left behind
   * there before the Master Job was taken off that sailing, or before they were - as long as they stay on it (keepLeftBehind).
   */
  async leftBehindOf(masterJobId: string, companyId: string, tx?: Tx): Promise<Set<string>> {
    const rows = await (tx ?? db)
      .select({ id: links.shipmentId })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(
        and(
          eq(links.companyId, companyId),
          eq(links.loadState, "short_shipped"),
          eq(sailings.companyId, companyId),
          or(and(isNull(links.deletedAt), eq(sailings.masterJobId, masterJobId), isNull(sailings.deletedAt)), eq(links.leftBehindMasterJobId, masterJobId)),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** leftBehindOf for several Master Jobs in one query: each one's shipments. Every one of the company's when `masterJobIds` is left out. */
  async leftBehindOfEach(masterJobIds: string[] | undefined, companyId: string): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (masterJobIds?.length === 0) return out;
    const rows = await db
      .select({ id: links.shipmentId, kept: links.leftBehindMasterJobId, live: sql<string | null>`CASE WHEN ${links.deletedAt} IS NULL AND ${sailings.deletedAt} IS NULL THEN ${sailings.masterJobId}::text END` })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(
        and(
          eq(links.companyId, companyId),
          eq(links.loadState, "short_shipped"),
          eq(sailings.companyId, companyId),
          masterJobIds && or(inArray(sailings.masterJobId, masterJobIds), inArray(links.leftBehindMasterJobId, masterJobIds)),
        ),
      );
    for (const r of rows) {
      for (const masterJobId of [r.kept, r.live]) if (masterJobId) out.set(masterJobId, (out.get(masterJobId) ?? new Set()).add(r.id));
    }
    return out;
  }

  /** Of these shipments, those that were not in the box of the Master Job they are on (leftBehindOf). */
  async leftBehindAmong(shipmentIds: string[], companyId: string): Promise<{ id: string; jobNumber: string; masterJobId: string }[]> {
    if (shipmentIds.length === 0) return [];
    const rows = await db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, masterJobId: shipmentTable.masterJobId })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNotNull(shipmentTable.masterJobId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
    const behind = new Set<string>();
    for (const masterJobId of new Set(rows.map((r) => r.masterJobId!))) for (const id of await this.leftBehindOf(masterJobId, companyId)) behind.add(id);
    return rows.filter((r) => behind.has(r.id)).map(({ id, jobNumber, masterJobId }) => ({ id, jobNumber, masterJobId: masterJobId! }));
  }

  /** The shipment left its Master Job: whether it was in that one's box says nothing any more. In the turn that takes it off. */
  async forgetLeftBehind(tx: Tx, shipmentId: string, companyId: string): Promise<void> {
    await tx
      .update(links)
      .set({ leftBehindMasterJobId: null })
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNotNull(links.leftBehindMasterJobId)));
  }

  /** The carrier's ETA and the ATA these Master Jobs hold, by Master Job; one with neither, or deleted, is left out. */
  async masterJobArrivals(masterJobIds: string[], companyId: string): Promise<Map<string, { estimatedArrival: string | null; actualArrival: string | null }>> {
    if (masterJobIds.length === 0) return new Map();
    const rows = await db
      .select({ id: masterJobTable.id, estimatedArrival: masterJobTable.estimatedArrival, actualArrival: masterJobTable.actualArrival })
      .from(masterJobTable)
      .where(and(eq(masterJobTable.companyId, companyId), inArray(masterJobTable.id, masterJobIds), isNull(masterJobTable.deletedAt)));
    return new Map(rows.filter((r) => r.estimatedArrival || r.actualArrival).map(({ id, ...arrival }) => [id, arrival]));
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
      const differ = expected ? SHOWN_FIELDS.filter((f) => now[f] !== expected[f]) : [];
      if (differ.length > 0) {
        const [last] = await tx
          .select({ by: costChanges.changedByName })
          .from(costChanges)
          .where(and(eq(costChanges.companyId, companyId), eq(costChanges.sailingId, id), eq(costChanges.containerNo, 0), inArray(costChanges.kind, differ.map((f) => SHOWN_CHANGE[f].kind))))
          .orderBy(desc(costChanges.changedAt))
          .limit(1);
        throw new SailingChangedMeanwhile(last?.by ?? "", differ.map((f) => SHOWN_CHANGE[f].words));
      }
      const { changes, facts } = judge(now, await coLoadingBoxCostRepository.costedContainers(id, companyId, tx));
      const [row] = await tx
        .update(sailings)
        .set({
          ...facts,
          containerCount: details.containerCount,
          cutoffDate: details.cutoffDate,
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

  /** The sailing a shipment is on now (its live link to a live sailing), or null. */
  async sailingOfShipment(shipmentId: string, companyId: string): Promise<CoLoadingSailingRecord | null> {
    const [row] = await db
      .select({ sailing: sailings })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt), isNull(sailings.deletedAt)))
      .limit(1);
    return row?.sailing ?? null;
  }

  /** Whether the shipment did not go in the box of the sailing it is on: marked Short-shipped there. */
  async isShortShipped(shipmentId: string, companyId: string): Promise<boolean> {
    const [row] = await db
      .select({ loadState: links.loadState })
      .from(links)
      .innerJoin(sailings, eq(sailings.id, links.sailingId))
      .where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipmentId), isNull(links.deletedAt), isNull(sailings.deletedAt)))
      .limit(1);
    return row?.loadState === "short_shipped";
  }

  /**
   * The sailings of these services still to come: no departure date yet, or one of `today` or
   * later, and not set to Departed or a later stage by hand. The soonest first, the undated ones last.
   * `withSlipped` (the board, Owl Council 2, L5): also the ones whose departure date has passed while
   * their stage still says Open or Closed for cargo - the vessel slipped, or nobody set Departed. They
   * stay in sight until somebody moves the date or the stage; nothing new is offered onto them. Only
   * those of the last SLIPPED_DAYS days, read apart with a cap of their own, the latest first, so
   * old ones never push the sailings to come out of the 200 (Test Council S1-09); the older ones are
   * counted (slippedBeforeOfServices). On the board one with no departure date is judged by its
   * cut-off (dueDay): it slipped once that has passed. It has not left, so cargo may still go on it:
   * without `withSlipped` it is read as before.
   */
  async comingOfServices(serviceIds: string[], companyId: string, today: string, withSlipped = false): Promise<CoLoadingSailingRecord[]> {
    if (serviceIds.length === 0) return [];
    const ofServices = stillHere(serviceIds, companyId);
    const coming = db
      .select()
      .from(sailings)
      .where(and(ofServices, withSlipped ? sql`(${dueDay} IS NULL OR ${dueDay} >= ${today})` : or(isNull(sailings.departureDate), gte(sailings.departureDate, today))))
      .orderBy(asc(sailings.departureDate), asc(sailings.createdAt))
      .limit(200);
    if (!withSlipped) return coming;
    const [ahead, slipped] = await Promise.all([
      coming,
      db
        .select()
        .from(sailings)
        .where(and(ofServices, sql`${dueDay} < ${today}`, sql`${dueDay} >= ${slippedSince(today)}`))
        .orderBy(desc(dueDay), desc(sailings.createdAt))
        .limit(100),
    ]);
    return [...slipped, ...ahead];
  }

  /**
   * How many sailings of each of these services slipped longer ago than the board shows (Test
   * Council S1-09): their departure date - without one, their cut-off (dueDay) - is more than
   * SLIPPED_DAYS days before `today` and their stage still says Open or Closed for cargo. Only
   * services that have any.
   */
  async slippedBeforeOfServices(serviceIds: string[], companyId: string, today: string): Promise<{ serviceId: string; sailings: number }[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select({ serviceId: sailings.serviceId, sailings: count() })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), inArray(sailings.stage, ["open", "closed"]), sql`${dueDay} < ${slippedSince(today)}`))
      .groupBy(sailings.serviceId);
  }

  /**
   * The sailings of these services on the water (Owl Council 2, L6): set to Departed or Arrived and
   * not yet Devanned - the box has left and its work is not done. An export box is unpacked abroad,
   * not at our hub: its work here ends once it has Arrived (Test Council S1-Q3 (b)). The last to
   * leave first; at most 100. `arrivedSince`: for the agent portal - the agent abroad unpacks an export box, so one that has
   * arrived stays listed while it was set to Arrived, or Devanned, since then (Council Outlay 18, D3), and so does an import box
   * that was unpacked here, for the agent who sent it (B8).
   */
  async onTheWaterOfServices(serviceIds: string[], companyId: string, arrivedSince?: Date): Promise<CoLoadingSailingRecord[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select()
      .from(sailings)
      .where(onWater(serviceIds, companyId, arrivedSince))
      .orderBy(desc(sailings.departureDate), desc(sailings.createdAt))
      .limit(100);
  }

  /** How many sailings the agent portal's two lists have in all (comingOfServices with the slipped ones, onTheWaterOfServices): the lists stop at their limits. */
  async agentTotals(serviceIds: string[], companyId: string, today: string, arrivedSince: Date): Promise<{ coming: number; onTheWater: number }> {
    if (serviceIds.length === 0) return { coming: 0, onTheWater: 0 };
    const [[coming], [water]] = await Promise.all([
      db.select({ n: count() }).from(sailings).where(and(stillHere(serviceIds, companyId), sql`(${dueDay} IS NULL OR ${dueDay} >= ${slippedSince(today)})`)),
      db.select({ n: count() }).from(sailings).where(onWater(serviceIds, companyId, arrivedSince)),
    ]);
    return { coming: coming?.n ?? 0, onTheWater: water?.n ?? 0 };
  }

  /**
   * Every live sailing of these services, the newest first: what the main search looks through. All of them, so an old
   * one is found and counted too; only what the search reads and shows, as they grow with the years.
   */
  async listOfServices(serviceIds: string[], companyId: string): Promise<Pick<CoLoadingSailingRecord, "id" | "serviceId" | "vessel" | "voyage" | "pol" | "pod" | "hub" | "cutoffDate" | "departureDate">[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select({
        id: sailings.id,
        serviceId: sailings.serviceId,
        vessel: sailings.vessel,
        voyage: sailings.voyage,
        pol: sailings.pol,
        pod: sailings.pod,
        hub: sailings.hub,
        cutoffDate: sailings.cutoffDate,
        departureDate: sailings.departureDate,
      })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt)))
      .orderBy(desc(sailings.createdAt));
  }

  /**
   * The company's live shipments still waiting for a box (shipment.repository waitingForBox: on no
   * sailing, not cancelled, not yet departed, made since the day the waiting lists count from or taken off a sailing),
   * counted by Service Name - read as a service's page reads it (serviceNameKey) - mode, load
   * type and Trade Direction: what each service's waiting shipments are worked out from. One with no Service Name
   * belongs to no service.
   */
  async waitingByKind(companyId: string): Promise<{ serviceName: string; freightMode: string; loadType: string; tradeDirection: string; shipments: number; volumeCbm: number; weightKg: number }[]> {
    // One row a shipment, added up here: how much waits (Council Outlay 19, K7) is what each would bring into a box by the
    // box's own rule (lib/boxUtilization boxFigures: its Dimensions lines, a figure they lack from its typed totals, then
    // its containers), which SQL cannot say. Read as a linked shipment's cargo is (cargoOfShipments).
    const rows = await db
      .select({ id: shipmentTable.id, serviceName: sql<string>`${serviceNameKey()}`, freightMode: shipmentTable.freightMode, loadType: shipmentTable.loadType, tradeDirection: shipmentTable.tradeDirection })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), sql`${serviceNameKey()} <> ''`, waitingForBox()));
    const cargoOf = await this.cargoOfShipments(rows.map((r) => r.id), companyId);
    const kinds = new Map<string, { serviceName: string; freightMode: string; loadType: string; tradeDirection: string; shipments: number; volumeCbm: number; weightKg: number }>();
    for (const r of rows) {
      const kind = { serviceName: r.serviceName, freightMode: r.freightMode ?? "", loadType: r.loadType ?? "", tradeDirection: r.tradeDirection ?? "" };
      const key = JSON.stringify(kind);
      const sum = kinds.get(key) ?? { ...kind, shipments: 0, volumeCbm: 0, weightKg: 0 };
      const own = cargoOf.get(r.id);
      const cargo = own ? boxFigures(own) : { volumeCbm: 0, weightKg: 0 };
      kinds.set(key, { ...sum, shipments: sum.shipments + 1, volumeCbm: sum.volumeCbm + cargo.volumeCbm, weightKg: sum.weightKg + cargo.weightKg });
    }
    return [...kinds.values()];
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
   */
  async unlinkMany(sailingId: string, shipmentIds: string[], companyId: string, by: { id: string; name: string }, judge?: RemovalJudge): Promise<boolean> {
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
          .set({ deletedAt: new Date(), updatedAt: new Date(), removedById: by.id, removedByName: by.name, removedReason: "removed", removedNote: note, leftBehindMasterJobId: keepLeftBehind })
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

  /** The shipments taken off the sailing, the last one first: its history of removals. A deleted shipment is named too. */
  async removedFrom(sailingId: string, companyId: string) {
    const movedTo = alias(sailings, "moved_to");
    return db
      .select({
        note: links.removedNote,
        movedToVessel: movedTo.vessel,
        movedToVoyage: movedTo.voyage,
        shipmentId: links.shipmentId,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        removedAt: links.deletedAt,
        removedByName: links.removedByName,
        reason: links.removedReason,
        linkedByName: links.createdByName,
        linkedAt: links.createdAt,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .leftJoin(movedTo, eq(movedTo.id, links.movedToSailingId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNotNull(links.deletedAt), eq(shipmentTable.companyId, companyId)))
      .orderBy(desc(links.deletedAt))
      .limit(200);
  }

  /**
   * The shipments in the sailing's box - its live links to live shipments - with the cargo figures
   * the box's fill is worked out from. Two reads whatever the number of shipments.
   */
  async boxShipments(sailingId: string, companyId: string): Promise<LinkedCargo[]> {
    return (await this.boxShipmentsOf([sailingId], companyId)).get(sailingId) ?? [];
  }

  /** The same for several sailings at once, by sailing: three reads whatever the number of sailings. */
  async boxShipmentsOf(sailingIds: string[], companyId: string): Promise<Map<string, LinkedCargo[]>> {
    const bySailing = new Map<string, LinkedCargo[]>();
    if (sailingIds.length === 0) return bySailing;
    const rows = await db
      .select({
        sailingId: links.sailingId,
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        customer: shipmentTable.customer,
        customerId: shipmentTable.customerId,
        status: shipmentTable.status,
        freightMode: shipmentTable.freightMode,
        loadType: shipmentTable.loadType,
        // What chooses the ČNB rates its money is valued at, and whether a master job shares costs into it (Earnings).
        tradeDirection: shipmentTable.tradeDirection,
        estimatedArrival: shipmentTable.estimatedArrival,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        actualArrival: shipmentTable.actualArrival,
        actualDeparture: shipmentTable.actualDeparture,
        department: shipmentTable.department,
        plannedDeliveryDate: shipmentTable.plannedDeliveryDate,
        actualDeliveryDate: shipmentTable.actualDeliveryDate,
        masterJobId: shipmentTable.masterJobId,
        dangerous: shipmentTable.dangerous,
        outOfGauge: shipmentTable.outOfGauge,
        temperatureControlled: shipmentTable.temperatureControlled,
        linkedNote: links.linkedNote,
        linkedWeightKg: links.linkedWeightKg,
        linkedVolumeCbm: links.linkedVolumeCbm,
        loadState: links.loadState,
        shortReason: links.shortReason,
        shortNote: links.shortNote,
        loadedColli: links.loadedColli,
        dangerousAtLink: links.dangerousAtLink,
        pcs: shipmentTable.pcs,
        totalWeightTons: shipmentTable.totalWeightTons,
        totalVolumeCbm: shipmentTable.totalVolumeCbm,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    if (rows.length === 0) return bySailing;
    const cargoOf = await this.cargoLinesOf(rows.map((r) => r.id), companyId);
    for (const { sailingId, ...r } of rows) {
      const shipment = { ...r, ...cargoOf(r.id) };
      const list = bySailing.get(sailingId);
      if (list) list.push(shipment);
      else bySailing.set(sailingId, [shipment]);
    }
    return bySailing;
  }

  /** What these shipments' figures in a box are read from (lib/boxUtilization boxFigures), by shipment id: for cargo not in one yet. */
  async cargoOfShipments(shipmentIds: string[], companyId: string): Promise<Map<string, Pick<BoxShipment, "pcs" | "totalWeightTons" | "totalVolumeCbm" | "cargoDimensions" | "containers" | "freightMode" | "dangerous" | "accepted">>> {
    if (shipmentIds.length === 0) return new Map();
    const rows = await db
      .select({ id: shipmentTable.id, freightMode: shipmentTable.freightMode, dangerous: shipmentTable.dangerous, pcs: shipmentTable.pcs, totalWeightTons: shipmentTable.totalWeightTons, totalVolumeCbm: shipmentTable.totalVolumeCbm })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), isNull(shipmentTable.deletedAt)));
    const cargoOf = await this.cargoLinesOf(rows.map((r) => r.id), companyId);
    return new Map(rows.map(({ id, ...r }) => [id, { ...r, ...cargoOf(id) }]));
  }

  /** The cargo dimension lines, the container rows and the accepted measured figures of these shipments, by shipment id: three reads whatever their number. */
  private async cargoLinesOf(shipmentIds: string[], companyId: string): Promise<(id: string) => { cargoDimensions: BoxShipment["cargoDimensions"]; containers: NonNullable<BoxShipment["containers"]>; accepted: MeasuredFigures | null }> {
    if (shipmentIds.length === 0) return () => ({ cargoDimensions: [], containers: [], accepted: null });
    const lines = await db
      .select({
        shipmentId: dimensions.shipmentId,
        pieces: dimensions.pieces,
        lengthCm: dimensions.lengthCm,
        widthCm: dimensions.widthCm,
        heightCm: dimensions.heightCm,
        weightPerPcKg: dimensions.weightPerPcKg,
        volumePerPcM3: dimensions.volumePerPcM3,
        stackable: dimensions.stackable,
        // The dangerous goods a line names, for the box's dangerous-cargo card.
        adrUn: dimensions.adrUn,
        adrClass: dimensions.adrClass,
        // Either marks the line as dangerous in a plan of the box.
        adrPackingGroup: dimensions.adrPackingGroup,
        adrLimitedQuantity: dimensions.adrLimitedQuantity,
        // What the line is called in a plan of the box.
        packageType: dimensions.packageType,
      })
      .from(dimensions)
      .where(and(eq(dimensions.companyId, companyId), inArray(dimensions.shipmentId, shipmentIds), isNull(dimensions.deletedAt)))
      .orderBy(asc(dimensions.shipmentId), asc(dimensions.position));
    const byShipment = new Map<string, BoxShipment["cargoDimensions"]>();
    for (const { shipmentId, ...line } of lines) {
      const list = byShipment.get(shipmentId);
      if (list) list.push(line);
      else byShipment.set(shipmentId, [line]);
    }
    // Its own rows of the containers it is in, for a figure it has nowhere else (lib/boxUtilization boxFigures).
    const inContainers = await db
      .select({ shipmentId: containerTable.shipmentId, packages: containerTable.packages, grossWeight: containerTable.grossWeight, volume: containerTable.volume })
      .from(containerTable)
      .where(and(eq(containerTable.companyId, companyId), inArray(containerTable.shipmentId, shipmentIds), isNull(containerTable.deletedAt)));
    const containersOf = new Map<string, NonNullable<BoxShipment["containers"]>>();
    for (const { shipmentId, ...container } of inContainers) {
      const list = containersOf.get(shipmentId);
      if (list) list.push(container);
      else containersOf.set(shipmentId, [container]);
    }
    // What its handling agent measured and we accepted; no longer once the shipment names another agent.
    const measured = await db
      .select({ shipmentId: agentCargo.shipmentId, accepted: agentCargo.accepted })
      .from(agentCargo)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, agentCargo.shipmentId), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCargo.agentCustomerId)))
      .where(and(eq(agentCargo.companyId, companyId), inArray(agentCargo.shipmentId, shipmentIds), eq(agentCargo.status, "confirmed"), isNull(agentCargo.deletedAt), isNotNull(agentCargo.accepted)));
    const acceptedOf = new Map(measured.map((m) => [m.shipmentId, m.accepted]));
    return (id) => ({ cargoDimensions: byShipment.get(id) ?? [], containers: containersOf.get(id) ?? [], accepted: acceptedOf.get(id) ?? null });
  }

  /** The live shipments of these sailings that name this company as their Agent, as the agent portal names them. */
  async agentShipmentsOf(sailingIds: string[], agentCustomerId: string, companyId: string): Promise<{ sailingId: string; shipmentId: string; shipper: string; consignee: string; houseBolNumber: string }[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select({ sailingId: links.sailingId, shipmentId: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, houseBolNumber: shipmentTable.houseBolNumber })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)));
  }

  /** What the papers of a sailing's live shipments name, by shipment id: for the manifest of the agent who unpacks the box. */
  async boxPapersOf(sailingId: string, companyId: string): Promise<Map<string, { shipper: string; consignee: string; houseBolNumber: string }>> {
    const rows = await db
      .select({ id: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, houseBolNumber: shipmentTable.houseBolNumber })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)));
    return new Map(rows.map(({ id, ...papers }) => [id, papers]));
  }

  /**
   * The parties of these sailings' live shipments (Owl Council 2, C9): Customer, Shipper and
   * Consignee, each with its Customer Database id where one was picked, and the screenings recorded
   * for the names typed by hand (Test Council S2-Q3). Two reads whatever the number of sailings.
   */
  async partiesOf(sailingIds: string[], companyId: string): Promise<(ShipmentParties & { sailingId: string })[]> {
    if (sailingIds.length === 0) return [];
    const rows = await db
      .select({
        sailingId: links.sailingId,
        shipmentId: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        customerId: shipmentTable.customerId,
        customer: shipmentTable.customer,
        shipperId: shipmentTable.shipperId,
        shipper: shipmentTable.shipper,
        consigneeId: shipmentTable.consigneeId,
        consignee: shipmentTable.consignee,
        agentId: shipmentTable.agentId,
        agent: shipmentTable.agent,
        principalPartyId: shipmentTable.principalPartyId,
        principalParty: shipmentTable.principalParty,
        loadState: links.loadState,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), inArray(links.sailingId, sailingIds), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
    // A typed name's screening is read by the name, from any of the company's shipments (Review money M2).
    const typed = await coLoadingPartyScreeningRepository.typedOf(rows, companyId);
    return rows.map((r) => (typed.has(r.shipmentId) ? { ...r, typed: typed.get(r.shipmentId) } : r));
  }

  /**
   * The company's sailings, of every service, whose departure date falls between `from` and `to`
   * (YYYY-MM-DD, both counted): a month's departures (Owl Council 2, F10).
   */
  async departedBetween(companyId: string, from: string, to: string): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), gte(sailings.departureDate, from), lte(sailings.departureDate, to)))
      .orderBy(asc(sailings.departureDate), asc(sailings.createdAt))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The company's sailings, of every service, whose departure date is on or after `from` and before
   * `before` (YYYY-MM-DD), the newest first, at most `limit` (Review money M3, the owner's "yes"): the
   * earlier months a month's accrual list looks back into for boxes still open. Newest first, so a
   * read cut at the limit leaves out the oldest - the list then says how far back it looked.
   */
  async departedBefore(companyId: string, from: string, before: string, limit: number): Promise<CoLoadingSailingRecord[]> {
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), gte(sailings.departureDate, from), sql`${sailings.departureDate} < ${before}`))
      .orderBy(desc(sailings.departureDate), desc(sailings.createdAt))
      .limit(limit);
  }

  /** How many of the company's live sailings have a departure date before `before` (Review money M3): those the accrual list does not look back to. */
  async countDepartedBefore(companyId: string, before: string): Promise<number> {
    const [row] = await db
      .select({ n: count() })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), sql`${sailings.departureDate} < ${before}`));
    return Number(row?.n ?? 0);
  }

  /**
   * The company's sailings, of every service, that have left with no departure date (Test Council
   * S2-08, Review money minor 8): set to Departed before "Departed" asked for the day. No window of
   * departures holds them, so the accrual list reads them besides (lib/coLoadingAccruals accrualDayIn).
   */
  async leftWithoutDate(companyId: string): Promise<CoLoadingSailingRecord[]> {
    // The stages that have left (lib/coLoadingSailing stageHasLeft).
    const left = ["departed", "arrived", "devanned"];
    return db
      .select()
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), isNull(sailings.deletedAt), isNull(sailings.departureDate), inArray(sailings.stage, left)))
      .orderBy(asc(sailings.createdAt), asc(sailings.id))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The company's sailings, of every service, with no departure date and never set to leave, whose box
   * has a cost set and a live shipment, not cancelled, with an ATA, ATD or ETA between `from` and `to`
   * (YYYY-MM-DD, both counted): the accrual list tells them to be looked at (CO31-2322). One read.
   */
  async notDepartedWithDates(companyId: string, from: string, to: string, cancelledStatus: string): Promise<CoLoadingSailingRecord[]> {
    // The stages that have left (lib/coLoadingSailing stageHasLeft): those are leftWithoutDate's.
    const left = ["departed", "arrived", "devanned"];
    return db
      .select()
      .from(sailings)
      .where(
        and(
          eq(sailings.companyId, companyId),
          isNull(sailings.deletedAt),
          isNull(sailings.departureDate),
          notInArray(sailings.stage, left),
          exists(
            db
              .select({ one: sql`1` })
              .from(boxCosts)
              .where(and(eq(boxCosts.companyId, companyId), eq(boxCosts.sailingId, sailings.id), isNotNull(boxCosts.amount), lte(boxCosts.containerNo, sailings.containerCount))),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(links)
              .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
              .where(
                and(
                  eq(links.companyId, companyId),
                  eq(links.sailingId, sailings.id),
                  isNull(links.deletedAt),
                  eq(shipmentTable.companyId, companyId),
                  isNull(shipmentTable.deletedAt),
                  sql`${shipmentTable.status} <> ${cancelledStatus}`,
                  or(between(shipmentTable.actualArrival, from, to), between(shipmentTable.actualDeparture, from, to), between(shipmentTable.estimatedArrival, from, to)),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(sailings.createdAt), asc(sailings.id))
      .limit(MONTH_READ_LIMIT);
  }

  /**
   * The stage changes in these sailings' record of changes, the oldest first (Review 2 money M3): the
   * day a sailing with no departure date was set to Departed dates its box (lib/coLoadingAccruals
   * daySetToLeave). One read whatever the number of sailings.
   */
  async stageChangesOf(sailingIds: string[], companyId: string): Promise<{ sailingId: string; kind: string; oldNote: string; newNote: string; changedAt: Date }[]> {
    if (sailingIds.length === 0) return [];
    return db
      .select({ sailingId: costChanges.sailingId, kind: costChanges.kind, oldNote: costChanges.oldNote, newNote: costChanges.newNote, changedAt: costChanges.changedAt })
      .from(costChanges)
      .where(and(eq(costChanges.companyId, companyId), inArray(costChanges.sailingId, sailingIds), eq(costChanges.kind, "stage")))
      .orderBy(asc(costChanges.changedAt), asc(costChanges.id));
  }

  /**
   * Of these Master Jobs, those that are a live sailing's own (Review money minor 1): a box with no
   * Master Job of its own never reads another sailing's invoices as its own. One read.
   */
  async masterJobsOfSailings(masterJobIds: string[], companyId: string): Promise<Set<string>> {
    if (masterJobIds.length === 0) return new Set();
    const rows = await db
      .select({ masterJobId: sailings.masterJobId })
      .from(sailings)
      .where(and(eq(sailings.companyId, companyId), inArray(sailings.masterJobId, masterJobIds), isNull(sailings.deletedAt)));
    return new Set(rows.flatMap((r) => (r.masterJobId ? [r.masterJobId] : [])));
  }

  /**
   * How many counted shipments each of these sailings' boxes holds - its live links to live shipments
   * that are not cancelled - by sailing; one with none is left out (Review money minor 6). A count, no
   * cargo and no money: the trend leaves out the boxes that never sailed before it picks its sailings.
   */
  async countedShipmentsOf(sailingIds: string[], companyId: string, cancelledStatus: string): Promise<Map<string, number>> {
    if (sailingIds.length === 0) return new Map();
    const rows = await db
      .select({ sailingId: links.sailingId, shipments: count() })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(
        and(
          eq(links.companyId, companyId),
          inArray(links.sailingId, sailingIds),
          isNull(links.deletedAt),
          eq(shipmentTable.companyId, companyId),
          isNull(shipmentTable.deletedAt),
          sql`${shipmentTable.status} <> ${cancelledStatus}`,
        ),
      )
      .groupBy(links.sailingId);
    return new Map(rows.map((r) => [r.sailingId, Number(r.shipments)]));
  }

  /**
   * The sailing's live shipments as "Departed" weighs them (lib/coLoadingRoll departurePlan): each
   * one's mark in the box, the ATD it carries, the Master Job it is in and its people, who decide
   * whether the one setting the stage may change it. By job number.
   */
  async linksForDeparture(sailingId: string, companyId: string): Promise<DepartureLinkRow[]> {
    return db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        loadState: links.loadState,
        actualDeparture: shipmentTable.actualDeparture,
        masterJobId: shipmentTable.masterJobId,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
  }

  /**
   * The sailing's live shipments with the facts a sailing shares with them: vessel, voyage, dates
   * and ports - and their people, whose rule a roll holds them to (Test Council S1-04). By job number.
   */
  async shipmentFacts(sailingId: string, companyId: string) {
    return db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        status: shipmentTable.status,
        masterJobId: shipmentTable.masterJobId,
        vessel: shipmentTable.vessel,
        voyage: shipmentTable.voyage,
        estimatedDeparture: shipmentTable.estimatedDeparture,
        estimatedArrival: shipmentTable.estimatedArrival,
        closingDate: shipmentTable.closingDate,
        actualDeparture: shipmentTable.actualDeparture,
        pol: shipmentTable.pol,
        pod: shipmentTable.pod,
        personInCharge: shipmentTable.personInCharge,
        holidayCover: shipmentTable.holidayCover,
      })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .orderBy(asc(shipmentTable.jobNumber));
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
