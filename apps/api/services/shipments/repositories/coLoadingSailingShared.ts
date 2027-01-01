// What the parts of the Co-Loading sailings' repository share (coLoadingSailing.repository): their types, their locks and the
// conditions more than one of them asks with. Import them from the repository.

import { and, asc, count, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { type Tx } from "../db/db";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingAgentBookingTable as agentBookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingBoxCostChangeTable as costChanges } from "../schemas/coLoadingBoxCost.schema";
import { coLoadingServiceTable } from "../schemas/coLoadingService.schema";
import { coLoadingSettingTable } from "../schemas/coLoadingSetting.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { type BoxShipment } from "../lib/boxUtilization";
import { type SailingFacts } from "../lib/coLoadingSailing";
import { DEFAULT_PLANNING_VOLUME_PCT } from "../lib/coLoadingSettings";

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
  /** What customs holds of it (Council Outlay 19, C5). */
  customsStatus: string;
  customsProcedure: string;
  customsOffice: string;
  customsDeadline: string;
  mrn: string;
  plannedDeliveryDate: string | null;
  actualDeliveryDate: string | null;
  masterJobId: string | null;
};

// One of the shipments to link got a live link meanwhile (or, for a move or a removal of several, one was no longer on the sailing): the writes of this call are undone.
export class LinkedMeanwhile extends Error {}

/** How a link went: made; refused because a shipment was linked meanwhile (to any sailing); or the sailing is gone. */
export type LinkOutcome = "linked" | "taken" | "gone";

/** How a move went: made; refused because a shipment is no longer on the first sailing; or that sailing is gone. */
export type MoveOutcome = "moved" | "not_on_it" | "gone";

/** The planning share and the service's inland weight a sailing leaves with: its box is measured by them from then on. */
export async function figuresOnLeaving(tx: Tx, sailing: Pick<CoLoadingSailingRecord, "companyId" | "serviceId">): Promise<{ leftPlanningPct: number; leftInlandWeightKg: number | null }> {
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
export type SailingShown = SailingFacts & { containerCount: number; cutoffDate: string | null; departureDate: string | null; /** Left out by a page opened before they were there: then not compared. */ cutoffTime?: string; docsCutoffDate?: string | null; docsCutoffTime?: string; /** The containers it showed with box costs, for the judge (lib/coLoadingSailing costsNotShown). */ costedContainers?: number[] };

export const SHOWN_FIELDS = ["vessel", "voyage", "pol", "pod", "hub", "containerType", "containerCount", "cutoffDate", "cutoffTime", "docsCutoffDate", "docsCutoffTime", "departureDate"] as const;

/** Each field the form shows: the kind its change is kept under in the sailing's record, and its name in words. */
export const SHOWN_CHANGE: Record<(typeof SHOWN_FIELDS)[number], { kind: string; words: string }> = {
  vessel: { kind: "vessel", words: "vessel" },
  voyage: { kind: "voyage", words: "voyage" },
  pol: { kind: "pol", words: "Port of Loading" },
  pod: { kind: "pod", words: "Port of Discharge" },
  hub: { kind: "hub", words: "HUB" },
  containerType: { kind: "container_type", words: "container type" },
  containerCount: { kind: "containers", words: "number of containers" },
  cutoffDate: { kind: "cutoff", words: "cut-off" },
  cutoffTime: { kind: "cutoff", words: "cut-off" },
  docsCutoffDate: { kind: "docs_cutoff", words: "documents cut-off" },
  docsCutoffTime: { kind: "docs_cutoff", words: "documents cut-off" },
  departureDate: { kind: "departure", words: "departure date" },
};

/**
 * What a link keeps of its Short-shipped mark as it, or the sailing's Master Job, is taken off: the Master Job the
 * shipment was left behind of and is still on - else what it kept already (leftBehindOf). For an update of links, while
 * the sailing still has its Master Job.
 */
export const keepLeftBehind = sql`CASE WHEN ${links.loadState} = 'short_shipped' THEN COALESCE((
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
export const dueDay = sql`COALESCE(${sailings.departureDate}, ${sailings.cutoffDate})`;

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
export const unmarkedOf = (sailingId: string, companyId: string, cancelledStatus: string): SQL =>
  and(
    eq(links.companyId, companyId),
    eq(links.sailingId, sailingId),
    isNull(links.deletedAt),
    inArray(links.loadState, ["booked", "in_hub"]),
    sql`EXISTS (SELECT 1 FROM ${shipmentTable} WHERE ${shipmentTable.id} = ${links.shipmentId} AND ${shipmentTable.companyId} = ${links.companyId} AND ${shipmentTable.deletedAt} IS NULL AND ${shipmentTable.status} <> ${cancelledStatus})`,
  )!;

/** How many agents' bookings wait on the sailing. Under its lock: a new one holds the sailing too (heldLive). */
export async function bookingsWaiting(tx: Tx, sailingId: string, companyId: string): Promise<number> {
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
export const stillHere = (serviceIds: string[], companyId: string) => and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), inArray(sailings.stage, ["open", "closed"]));

/** The sailing is of an export service: its box is unpacked abroad. */
export const ofExportService = sql`EXISTS (SELECT 1 FROM ${coLoadingServiceTable} WHERE ${coLoadingServiceTable.id} = ${sailings.serviceId} AND ${coLoadingServiceTable.companyId} = ${sailings.companyId} AND ${coLoadingServiceTable.direction} = 'export')`;

/** Those of onTheWaterOfServices. */
export const onWater = (serviceIds: string[], companyId: string, arrivedSince?: Date) => {
  const lately = arrivedSince
    ? and(
        inArray(sailings.stage, ["arrived", "devanned"]),
        sql`EXISTS (SELECT 1 FROM ${costChanges} WHERE ${costChanges.companyId} = ${sailings.companyId} AND ${costChanges.sailingId} = ${sailings.id} AND ${costChanges.kind} = 'stage' AND ${costChanges.newNote} ~ '^(Arrived|Devanned)' AND ${costChanges.changedAt} >= ${arrivedSince.toISOString()}::timestamptz)`,
      )
    : undefined;
  return and(eq(sailings.companyId, companyId), inArray(sailings.serviceId, serviceIds), isNull(sailings.deletedAt), or(eq(sailings.stage, "departed"), and(eq(sailings.stage, "arrived"), sql`NOT ${ofExportService}`), lately));
};
