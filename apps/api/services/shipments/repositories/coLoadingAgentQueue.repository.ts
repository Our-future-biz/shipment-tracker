import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { HOLDS_UNTIL_RECEIVED } from "../lib/coLoadingAgentRecord";
import { logged } from "../lib/coLoadingAgentCharge";
import { coLoadingAgentChargeTable as charges } from "../schemas/coLoadingAgentCharge.schema";
import { waitingCharges } from "./coLoadingAgentCharge.repository";
import { coLoadingAgentFileTable as files } from "../schemas/coLoadingAgentFile.schema";
import { waitingFiles } from "./coLoadingAgentFile.repository";
import type { BookingFields } from "../lib/coLoadingBooking";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import type { ProposedBoxValues } from "../lib/coLoadingSailing";
import { sameFigures } from "../lib/coLoadingAgentMeasure";
import { AGENT_MEASURED_ACCEPTED_FIELD, AGENT_MEASURED_FIELD, AGENT_RECEIVED_FIELD } from "../lib/shipmentHistory";
import type { MeasuredFigures } from "../interfaces/interfaces";
import { coLoadingAgentBookingTable as agentBookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingAgentCargoTable as cargo, type CoLoadingAgentCargoRecord } from "../schemas/coLoadingAgentCargo.schema";
import { coLoadingAgentChangeTable as changes } from "../schemas/coLoadingAgentChange.schema";
import { coLoadingBoxProposalTable as proposals, type CoLoadingBoxProposalRecord } from "../schemas/coLoadingBoxProposal.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services, type CoLoadingServiceRecord } from "../schemas/coLoadingService.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { shipmentAuditTable } from "../schemas/shipmentAudit.schema";
import { requestsSince } from "./coLoadingAgentChange.repository";
import { hearsService, inCharge, type Hearer } from "./coLoadingAgentRecord.repository";
import { boxKindMatch, serviceNameMatch } from "./shipment.repository";
import { answerColumns, type By } from "./agentAnswer";

/** `requests`: how many the account made today, where one is judged. */
type ServiceJudge = (service: CoLoadingServiceRecord | undefined, waiting: number, requests: number) => void;

/** A shipment something was said of, and the service it is confirmed on. */
export interface Told {
  serviceId: string;
  shipmentId: string;
  jobNumber: string;
}

/** The most shipments one list holds. */
export const QUEUE_MAX = 500;

/** Undoes a transaction that found something else than it was started for. */
export class ConfirmedMeanwhile extends Error {}

/** What was said of the cargo when it came to the agent's warehouse. */
const RECEIVED = { receivedOn: cargo.receivedOn, receivedByName: cargo.receivedByName, measured: cargo.measured, measuredAt: cargo.measuredAt, damageNote: cargo.damageNote, accepted: cargo.accepted, acceptedAt: cargo.acceptedAt, acceptedByName: cargo.acceptedByName };

const live = (companyId: string) => and(eq(cargo.companyId, companyId), isNull(cargo.deletedAt));
/** Every save says whether the goods are dangerous: the form asks it. */
const stored = (f: BookingFields) => ({ ...f, dangerousStated: true, weightKg: String(f.weightKg), volumeCbm: String(f.volumeCbm) });
/** Never the same moment twice: the next save is told apart from this one. */
const after = (was: Date) => new Date(Math.max(Date.now(), was.getTime() + 1));

const heldService = async (tx: Tx, id: string, companyId: string): Promise<CoLoadingServiceRecord | undefined> => {
  const [row] = await tx
    .select()
    .from(services)
    .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
    .for("share");
  return row;
};

const IS_CANCELLED = sql<boolean>`COALESCE(${shipmentTable.status} = ${CANCELLED_STATUS}, FALSE)`;
const SERVICE_ID = sql<string>`COALESCE(${sailings.serviceId}, ${cargo.serviceId})`;

/** The joins and the condition of an agent's queue (shipmentsOf), the same for the list, its counts and what is still with it. */
function inQueue(serviceIds: string[], agentCustomerId: string, companyId: string, only?: string[]) {
  const stillHere = and(isNull(shipmentTable.actualDeparture), sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`);
  return {
    onCargo: and(eq(cargo.shipmentId, shipmentTable.id), live(companyId), eq(cargo.status, "confirmed"), eq(cargo.agentCustomerId, agentCustomerId)),
    onLink: and(eq(links.shipmentId, shipmentTable.id), eq(links.companyId, companyId), isNull(links.deletedAt)),
    onSailing: and(eq(sailings.id, links.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)),
    where: and(
      eq(shipmentTable.companyId, companyId),
      eq(shipmentTable.agentId, agentCustomerId),
      isNull(shipmentTable.deletedAt),
      only ? inArray(shipmentTable.id, only) : undefined,
      or(
        and(isNotNull(sailings.id), inArray(sailings.serviceId, serviceIds), or(ne(sailings.stage, "devanned"), and(eq(links.loadState, "short_shipped"), stillHere))),
        and(isNull(sailings.id), isNotNull(cargo.id), inArray(cargo.serviceId, serviceIds), stillHere),
      ),
    ),
  };
}

// The queue of a handling agent who runs the consolidation (schemas/coLoadingAgentCargo), the boxes it proposes and what
// it did by itself, always read within one company. A write holds the service: its agent is not changed, nor the
// service closed, between the judging and the write.
class CoLoadingAgentQueueRepository {
  /**
   * The agent's shipments on these services - what waits for a box or was left behind first, what has sailed last, the newest
   * first among each, so that a list cut short leaves out what needs nothing any more: those confirmed to it and still naming it, and those naming
   * it that our people put in a box themselves. One waiting for a box is left out once it is cancelled or has departed; one
   * in a box once that is devanned - but not one Short-shipped: it was left behind, and is still to be moved to another box.
   * `only`: these shipments alone, for an act on a few of them: found however long the queue is.
   */
  async shipmentsOf(serviceIds: string[], agentCustomerId: string, companyId: string, only?: string[]) {
    if (serviceIds.length === 0 || only?.length === 0) return { rows: [], more: false };
    const { onCargo, onLink, onSailing, where } = inQueue(serviceIds, agentCustomerId, companyId, only);
    const rows = await db
      .select({
        id: shipmentTable.id,
        jobNumber: shipmentTable.jobNumber,
        houseBolNumber: shipmentTable.houseBolNumber,
        shipper: shipmentTable.shipper,
        consignee: shipmentTable.consignee,
        reference: sql<string>`COALESCE(${cargo.reference}, '')`,
        cargoDescription: shipmentTable.cargoDescription,
        cancelled: IS_CANCELLED,
        serviceId: SERVICE_ID,
        receivedOn: cargo.receivedOn,
        confirmedAt: cargo.decidedAt,
        sailingId: sailings.id,
        vessel: sailings.vessel,
        voyage: sailings.voyage,
        stage: sailings.stage,
        cutoffDate: sailings.cutoffDate,
        cutoffTime: sailings.cutoffTime,
        departureDate: sailings.departureDate,
        loadState: links.loadState,
        shortReason: links.shortReason,
        shortNote: links.shortNote,
        loadedColli: links.loadedColli,
        // The agent's own booking it came from; not of one we confirmed ourselves.
        bookingId: sql<string | null>`CASE WHEN ${cargo.askedById} IS NOT NULL THEN ${cargo.id} END`,
        ourNote: sql<string>`COALESCE(${cargo.ourNote}, '')`,
        holdReason: sql<string>`COALESCE(${cargo.holdReason}, '')`,
        holdNote: sql<string>`COALESCE(${cargo.holdNote}, '')`,
        holdAt: cargo.holdAt,
        measured: cargo.measured,
        measuredAt: cargo.measuredAt,
        accepted: cargo.accepted,
        damage: sql<string>`COALESCE(${cargo.damageNote}, '')`,
        // What the agent plans by (lib/coLoadingAgentPlan).
        shipperId: shipmentTable.shipperId,
        shipperContact: shipmentTable.shipperContact,
        shipperContactId: shipmentTable.shipperContactId,
        pickupAddress: shipmentTable.pickupAddress,
        pickupPostcode: shipmentTable.pickupPostcode,
        pickupCountry: shipmentTable.pickupCountry,
        customerReference: shipmentTable.customerReference,
        cargoReadinessDate: shipmentTable.cargoReadinessDate,
        outOfGauge: shipmentTable.outOfGauge,
      })
      .from(shipmentTable)
      .leftJoin(cargo, onCargo)
      .leftJoin(links, onLink)
      .leftJoin(sailings, onSailing)
      .where(where)
      .orderBy(sql`CASE WHEN ${sailings.id} IS NULL OR ${links.loadState} = 'short_shipped' THEN 0 WHEN ${sailings.stage} IN ('open', 'closed') THEN 1 ELSE 2 END`, desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(QUEUE_MAX + 1);
    return { rows: rows.slice(0, QUEUE_MAX), more: rows.length > QUEUE_MAX };
  }

  /** How many shipments of the queue stand where, all of them: the list stops at QUEUE_MAX. What the status is worked out from is grouped, not the status. */
  async standing(serviceIds: string[], agentCustomerId: string, companyId: string) {
    if (serviceIds.length === 0) return [];
    const { onCargo, onLink, onSailing, where } = inQueue(serviceIds, agentCustomerId, companyId);
    return db
      .select({ serviceId: SERVICE_ID, cancelled: IS_CANCELLED, stage: sailings.stage, loadState: links.loadState, n: count() })
      .from(shipmentTable)
      .leftJoin(cargo, onCargo)
      .leftJoin(links, onLink)
      .leftJoin(sailings, onSailing)
      .where(where)
      // By the places in the list: a text written twice with its own parameters is not the same to Postgres.
      .groupBy(sql`1`, sql`2`, sql`3`, sql`4`);
  }

  /** What the agent asked to book: what waits, the oldest first, then what was confirmed or refused since `answeredSince`. What we confirmed ourselves was never asked for. */
  async askedOf(serviceIds: string[], agentCustomerId: string, companyId: string, answeredSince: Date): Promise<(CoLoadingAgentCargoRecord & { jobNumber: string })[]> {
    if (serviceIds.length === 0) return [];
    const answered = and(or(eq(cargo.status, "refused"), and(eq(cargo.status, "confirmed"), isNotNull(cargo.askedById))), gte(cargo.decidedAt, answeredSince));
    const rows = await db
      .select({ asked: cargo, jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')` })
      .from(cargo)
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, cargo.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .where(and(live(companyId), inArray(cargo.serviceId, serviceIds), eq(cargo.agentCustomerId, agentCustomerId), or(eq(cargo.status, "asked"), answered)))
      .orderBy(sql`CASE WHEN ${cargo.status} = 'asked' THEN 0 ELSE 1 END`, sql`CASE WHEN ${cargo.status} = 'asked' THEN ${cargo.createdAt} END`, desc(cargo.decidedAt), asc(cargo.id))
      .limit(QUEUE_MAX);
    return rows.map(({ asked, jobNumber }) => ({ ...asked, jobNumber }));
  }

  async proposalsOf(serviceIds: string[], agentCustomerId: string, companyId: string, refusedSince: Date): Promise<CoLoadingBoxProposalRecord[]> {
    if (serviceIds.length === 0) return [];
    return db
      .select()
      .from(proposals)
      .where(and(eq(proposals.companyId, companyId), isNull(proposals.deletedAt), inArray(proposals.serviceId, serviceIds), eq(proposals.agentCustomerId, agentCustomerId), or(eq(proposals.status, "waiting"), and(eq(proposals.status, "refused"), gte(proposals.decidedAt, refusedSince)))))
      .orderBy(desc(proposals.status), asc(proposals.createdAt))
      .limit(100);
  }

  /** The service's shipments that name the agent, are in no box and are not confirmed to it yet, the newest first; only `ids` when given. */
  async toConfirm(service: { id: string; serviceName: string; mode: string; direction: string }, agentCustomerId: string, companyId: string, ids?: string[]) {
    const rows = await db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, customer: shipmentTable.customer, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, status: shipmentTable.status })
      .from(shipmentTable)
      .where(
        and(
          eq(shipmentTable.companyId, companyId),
          eq(shipmentTable.agentId, agentCustomerId),
          isNull(shipmentTable.deletedAt),
          isNull(shipmentTable.actualDeparture),
          sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`,
          serviceNameMatch(service.serviceName),
          boxKindMatch(service.mode, service.direction),
          ids ? inArray(shipmentTable.id, ids) : undefined,
          sql`NOT EXISTS (SELECT 1 FROM ${links} WHERE ${links.shipmentId} = ${shipmentTable.id} AND ${links.companyId} = ${companyId} AND ${links.deletedAt} IS NULL)`,
          sql`NOT EXISTS (SELECT 1 FROM ${cargo} WHERE ${cargo.shipmentId} = ${shipmentTable.id} AND ${cargo.companyId} = ${companyId} AND ${cargo.status} = 'confirmed' AND ${cargo.agentCustomerId} = ${agentCustomerId} AND ${cargo.serviceId} = ${service.id} AND ${cargo.deletedAt} IS NULL)`,
        ),
      )
      .orderBy(desc(shipmentTable.createdAt), desc(shipmentTable.id))
      .limit(QUEUE_MAX + 1);
    return { rows: rows.slice(0, QUEUE_MAX), more: rows.length > QUEUE_MAX };
  }

  /** Confirms our shipments to the agent, all or none, with our `note` to it; "" for none. */
  async confirm(serviceId: string, agentCustomerId: string, shipmentIds: string[], companyId: string, by: By, judge: ServiceJudge, note = ""): Promise<void> {
    await db.transaction(async (tx) => {
      judge(await heldService(tx, serviceId, companyId), 0, 0);
      const rows = await this.insertConfirmed(tx, serviceId, agentCustomerId, shipmentIds, companyId, by, note);
      if (rows !== shipmentIds.length) throw new ConfirmedMeanwhile();
    });
  }

  /**
   * One confirmed before to another agent, or on another service - changed on the shipment since - leaves that queue. The day
   * the cargo came in stays, with what was measured then, while it is this agent who had it last: it is in the same warehouse.
   */
  private async insertConfirmed(tx: Tx, serviceId: string, agentCustomerId: string, shipmentIds: string[], companyId: string, by: { id: string | null; name: string }, note = ""): Promise<number> {
    const now = new Date();
    await tx
      .update(cargo)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(live(companyId), eq(cargo.status, "confirmed"), inArray(cargo.shipmentId, shipmentIds), sql`(${cargo.agentCustomerId} <> ${agentCustomerId} OR ${cargo.serviceId} <> ${serviceId})`));
    const before = await tx
      .select({ shipmentId: cargo.shipmentId, agentCustomerId: cargo.agentCustomerId, received: RECEIVED })
      .from(cargo)
      .where(and(eq(cargo.companyId, companyId), eq(cargo.status, "confirmed"), inArray(cargo.shipmentId, shipmentIds)))
      .orderBy(desc(cargo.updatedAt), desc(cargo.createdAt));
    const received = (shipmentId: string) => {
      const last = before.find((r) => r.shipmentId === shipmentId);
      return last?.agentCustomerId === agentCustomerId ? last.received : {};
    };
    const rows = await tx
      .insert(cargo)
      .values(shipmentIds.map((shipmentId) => ({ companyId, serviceId, agentCustomerId, shipmentId, status: "confirmed", decidedById: by.id, decidedByName: by.name, decidedAt: now, ourNote: note, ourNoteAt: note ? now : null, ...received(shipmentId) })))
      .onConflictDoNothing()
      .returning({ id: cargo.id });
    return rows.length;
  }

  /** Those our people put in a box themselves have no row: taken out of it by the agent, they go to its queue. Whoever is confirmed already stays. */
  async ensureConfirmed(serviceId: string, agentCustomerId: string, shipmentIds: string[], companyId: string): Promise<void> {
    await db.transaction((tx) => this.insertConfirmed(tx, serviceId, agentCustomerId, shipmentIds, companyId, { id: null, name: "" }));
  }

  /** Takes confirmed shipments back, all or none. "in_box": one is in a box by now. The rows are held, and the agent's putting in holds them too (holdConfirmed). */
  async takeBack(serviceId: string, shipmentIds: string[], companyId: string): Promise<"done" | "gone" | "in_box"> {
    return db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: cargo.id })
        .from(cargo)
        .where(and(live(companyId), eq(cargo.serviceId, serviceId), eq(cargo.status, "confirmed"), inArray(cargo.shipmentId, shipmentIds)))
        .orderBy(asc(cargo.id))
        .for("update");
      if (rows.length !== shipmentIds.length) return "gone";
      const [on] = await tx.select({ n: count() }).from(links).where(and(eq(links.companyId, companyId), inArray(links.shipmentId, shipmentIds), isNull(links.deletedAt)));
      if ((on?.n ?? 0) > 0) return "in_box";
      const now = new Date();
      await tx.update(cargo).set({ deletedAt: now, updatedAt: now }).where(and(eq(cargo.companyId, companyId), inArray(cargo.id, rows.map((r) => r.id))));
      return "done";
    });
  }

  /** How many of these are confirmed to the agent and still name it, held until the transaction ends. */
  async holdConfirmed(tx: Tx, agentCustomerId: string, shipmentIds: string[], companyId: string): Promise<number> {
    const rows = await tx
      .select({ id: cargo.id })
      .from(cargo)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, cargo.shipmentId), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)))
      .where(and(live(companyId), eq(cargo.status, "confirmed"), eq(cargo.agentCustomerId, agentCustomerId), inArray(cargo.shipmentId, shipmentIds)))
      .orderBy(asc(cargo.id))
      .for("share", { of: cargo });
    return rows.length;
  }

  /** The service, held; and the agent's changes of one box take turns, so that two at once do not fill it past its real size. Answers which shipments are in the box now: a Short-shipped one is not. */
  async holdBox(tx: Tx, sailing: { id: string; serviceId: string }, companyId: string): Promise<{ service: CoLoadingServiceRecord | undefined; inBox: string[] }> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-box:${companyId}:${sailing.id}`}))`);
    const service = await heldService(tx, sailing.serviceId, companyId);
    const on = await tx
      .select({ id: links.shipmentId })
      .from(links)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, links.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailing.id), ne(links.loadState, "short_shipped"), isNull(links.deletedAt)));
    return { service, inBox: on.map((l) => l.id) };
  }

  /** The agent's own shipments among these on the sailing, as they stand in its box. */
  async ownInBox(sailingId: string, agentCustomerId: string, shipmentIds: string[], companyId: string) {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber, masterJobId: shipmentTable.masterJobId, loadState: links.loadState })
      .from(links)
      .innerJoin(shipmentTable, eq(shipmentTable.id, links.shipmentId))
      .where(and(eq(links.companyId, companyId), eq(links.sailingId, sailingId), isNull(links.deletedAt), inArray(links.shipmentId, shipmentIds), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)));
  }

  /** These shipments' rows with the agent, held for a write, with their numbers; null when one is no longer confirmed to it. */
  private async heldRows(tx: Tx, agentCustomerId: string, shipmentIds: string[], companyId: string) {
    const rows = await tx
      .select({ id: cargo.id, serviceId: cargo.serviceId, shipmentId: shipmentTable.id, jobNumber: shipmentTable.jobNumber, receivedOn: cargo.receivedOn, measured: cargo.measured, measuredAt: cargo.measuredAt, damageNote: cargo.damageNote, accepted: cargo.accepted, ourNote: cargo.ourNote, holdReason: cargo.holdReason, holdNote: cargo.holdNote })
      .from(cargo)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, cargo.shipmentId), eq(shipmentTable.companyId, companyId), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)))
      .where(and(live(companyId), eq(cargo.status, "confirmed"), eq(cargo.agentCustomerId, agentCustomerId), inArray(cargo.shipmentId, shipmentIds)))
      .orderBy(asc(cargo.id))
      .for("update", { of: cargo });
    return rows.length === shipmentIds.length ? rows : null;
  }

  /**
   * Says on which day the cargo came to the agent's warehouse, or that it has not (null), all or none, with a line in each
   * shipment's history. What waited for the cargo to come waits no more. `said`: what was measured there, of one shipment, with
   * its words for the history; cargo that has not come was not measured, nor accepted. Answers those it changed; null when one
   * is no longer with the agent.
   */
  async setReceived(agentCustomerId: string, shipmentIds: string[], day: string | null, companyId: string, by: By, said?: { figures: MeasuredFigures | null; damage: string; words: string }): Promise<(Told & { accepted: MeasuredFigures | null })[] | null> {
    return db.transaction(async (tx) => {
      const rows = await this.heldRows(tx, agentCustomerId, shipmentIds, companyId);
      if (!rows) return null;
      const measuredAnew = (r: (typeof rows)[number]) => day !== null && said !== undefined && (!sameFigures(r.measured, said.figures) || r.damageNote !== said.damage);
      const changed = rows.filter((r) => r.receivedOn !== day || measuredAnew(r));
      if (changed.length === 0) return [];
      const now = new Date();
      const these = and(eq(cargo.companyId, companyId), inArray(cargo.id, changed.map((r) => r.id)));
      await tx.update(cargo).set({ receivedOn: day, receivedByName: day ? by.name : "", updatedAt: now }).where(these);
      if (day) await tx.update(cargo).set({ holdReason: "", holdNote: "", holdAt: null }).where(and(these, inArray(cargo.holdReason, [...HOLDS_UNTIL_RECEIVED])));
      else await tx.update(cargo).set({ measured: null, measuredAt: null, damageNote: "", accepted: null, acceptedAt: null, acceptedByName: "" }).where(these);
      const line = (r: (typeof rows)[number], field: string, oldValue: string | null, newValue: string | null) => ({ companyId, shipmentId: r.shipmentId, userId: by.id, field, oldValue, newValue, changedAt: now });
      const lines = changed.filter((r) => r.receivedOn !== day).map((r) => line(r, AGENT_RECEIVED_FIELD, r.receivedOn, day));
      const [anew] = changed.filter(measuredAnew);
      if (anew && said) {
        // Taken back whole, nothing measured is left to count by.
        const figures = said.figures ? { measured: said.figures, measuredAt: now } : { measured: null, measuredAt: null, accepted: null, acceptedAt: null, acceptedByName: "" };
        await tx.update(cargo).set({ ...figures, damageNote: said.damage }).where(and(eq(cargo.companyId, companyId), eq(cargo.id, anew.id)));
        lines.push(line(anew, AGENT_MEASURED_FIELD, null, said.words || "Taken back"));
      }
      await tx.insert(shipmentAuditTable).values(lines);
      return changed;
    });
  }

  /**
   * Accepts what the agent measured, while it is as the page showed it (`expected`, its measuredAt), with a line in the shipment's
   * history. "gone": no longer with the agent, or nothing measured; "same": accepted already.
   */
  async acceptMeasured(agentCustomerId: string, shipmentId: string, expected: string, companyId: string, by: By, words: (measured: MeasuredFigures) => string): Promise<{ told: Told; measured: MeasuredFigures } | "gone" | "changed" | "same"> {
    return db.transaction(async (tx) => {
      const [row] = (await this.heldRows(tx, agentCustomerId, [shipmentId], companyId)) ?? [];
      if (!row?.measured || !row.measuredAt) return "gone";
      if (row.measuredAt.toISOString() !== expected) return "changed";
      if (sameFigures(row.measured, row.accepted)) return "same";
      const now = new Date();
      await tx.update(cargo).set({ accepted: row.measured, acceptedAt: now, acceptedByName: by.name, updatedAt: now }).where(and(eq(cargo.companyId, companyId), eq(cargo.id, row.id)));
      await tx.insert(shipmentAuditTable).values({ companyId, shipmentId, userId: by.id, field: AGENT_MEASURED_ACCEPTED_FIELD, oldValue: null, newValue: words(row.measured), changedAt: now });
      return { told: row, measured: row.measured };
    });
  }

  /** Why the agent's cargo waits, or that it does no more (reason ""), all or none. Answers those it changed for; null when one is no longer with the agent. */
  async setHold(agentCustomerId: string, shipmentIds: string[], reason: string, note: string, companyId: string): Promise<Told[] | null> {
    return this.setOnRows(agentCustomerId, shipmentIds, companyId, (r) => r.holdReason !== reason || r.holdNote !== note, (at) => ({ holdReason: reason, holdNote: note, holdAt: reason ? at : null }));
  }

  /** Our instruction to the agent about these shipments; "" takes it off. As setHold answers. */
  async setOurNote(agentCustomerId: string, shipmentIds: string[], note: string, companyId: string): Promise<Told[] | null> {
    return this.setOnRows(agentCustomerId, shipmentIds, companyId, (r) => r.ourNote !== note, (at) => ({ ourNote: note, ourNoteAt: note ? at : null }));
  }

  private async setOnRows(agentCustomerId: string, shipmentIds: string[], companyId: string, differs: (row: { ourNote: string; holdReason: string; holdNote: string }) => boolean, set: (at: Date) => Partial<CoLoadingAgentCargoRecord>): Promise<Told[] | null> {
    return db.transaction(async (tx) => {
      const rows = await this.heldRows(tx, agentCustomerId, shipmentIds, companyId);
      const changed = rows?.filter(differs) ?? [];
      const now = new Date();
      if (changed.length > 0) await tx.update(cargo).set({ ...set(now), updatedAt: now }).where(and(eq(cargo.companyId, companyId), inArray(cargo.id, changed.map((r) => r.id))));
      return rows && changed;
    });
  }

  /** Cargo put in a box waits no more. */
  async endHold(tx: Tx, shipmentIds: string[], companyId: string): Promise<void> {
    await tx.update(cargo).set({ holdReason: "", holdNote: "", holdAt: null }).where(and(live(companyId), eq(cargo.status, "confirmed"), inArray(cargo.shipmentId, shipmentIds), ne(cargo.holdReason, "")));
  }

  // ─── Cargo the agent asks to book ───

  async byRequest(requestId: string, agentCustomerId: string, companyId: string, on: Pick<Tx, "select"> = db): Promise<CoLoadingAgentCargoRecord | null> {
    const [row] = await on.select().from(cargo).where(and(live(companyId), eq(cargo.agentCustomerId, agentCustomerId), eq(cargo.requestId, requestId))).limit(1);
    return row ?? null;
  }

  /** Asks to book cargo; a second send of one form (`requestId`) gets the first one's row, as `earlier`. `judge` throws to refuse. */
  async ask(values: { serviceId: string; agentCustomerId: string; kind: string; fields: BookingFields; requestId: string | null }, companyId: string, by: By, judge: ServiceJudge, dayStart: Date): Promise<CoLoadingAgentCargoRecord | { earlier: CoLoadingAgentCargoRecord }> {
    const { serviceId, agentCustomerId, kind, fields, requestId } = values;
    return db.transaction(async (tx) => {
      const service = await heldService(tx, serviceId, companyId);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-ask:${companyId}:${agentCustomerId}`}))`);
      const earlier = requestId ? await this.byRequest(requestId, agentCustomerId, companyId, tx) : null;
      if (earlier) return { earlier };
      const [waiting] = await tx.select({ n: count() }).from(cargo).where(and(live(companyId), eq(cargo.serviceId, serviceId), eq(cargo.agentCustomerId, agentCustomerId), eq(cargo.status, "asked")));
      judge(service, waiting?.n ?? 0, await requestsSince(tx, by.id, companyId, dayStart));
      const [row] = await tx
        .insert(cargo)
        .values({ companyId, serviceId, agentCustomerId, status: "asked", kind, requestId, ...stored(fields), chargesLog: logged([], fields.charges, { name: by.name, agent: true }), askedById: by.id, askedByName: by.name })
        .returning();
      return row!;
    });
  }

  async cargoOf(id: string, companyId: string): Promise<CoLoadingAgentCargoRecord | null> {
    const [row] = await db.select().from(cargo).where(and(live(companyId), eq(cargo.id, id))).limit(1);
    return row ?? null;
  }

  /** What the agent gave with cargo that became a shipment, taken back from its queue since or not: the shipment is owed its charges all the same. */
  async chargesOf(id: string, companyId: string): Promise<Pick<CoLoadingAgentCargoRecord, "id" | "shipmentId" | "agentCustomerId" | "charges"> | null> {
    const [row] = await db.select({ id: cargo.id, shipmentId: cargo.shipmentId, agentCustomerId: cargo.agentCustomerId, charges: cargo.charges }).from(cargo).where(and(eq(cargo.companyId, companyId), eq(cargo.id, id))).limit(1);
    return row ?? null;
  }

  /** The row while it waits for us and is as the page showed it (`expected`, its updatedAt), held until the transaction ends. */
  async holdAsked(tx: Tx, id: string, companyId: string, expected: string): Promise<CoLoadingAgentCargoRecord | "decided" | "changed"> {
    const [now] = await tx.select().from(cargo).where(and(live(companyId), eq(cargo.id, id))).for("update");
    if (!now || now.status !== "asked") return "decided";
    return now.updatedAt.toISOString() === expected ? now : "changed";
  }

  /** Changes what waits (`fields`), or withdraws it (null). */
  async change(id: string, fields: BookingFields | null, companyId: string, expected: string, byName: string): Promise<"done" | "decided" | "changed"> {
    return db.transaction(async (tx) => {
      const now = await this.holdAsked(tx, id, companyId, expected);
      if (typeof now === "string") return now;
      await tx.update(cargo).set({ ...(fields ? { ...stored(fields), chargesLog: [...now.chargesLog, ...logged(now.charges, fields.charges, { name: byName, agent: true })] } : { status: "withdrawn" }), updatedAt: after(now.updatedAt) }).where(and(eq(cargo.companyId, companyId), eq(cargo.id, id)));
      return "done";
    });
  }

  /** The held row confirmed as this shipment, in the caller's transaction. */
  async confirmAsked(tx: Tx, now: CoLoadingAgentCargoRecord, shipmentId: string, by: By): Promise<void> {
    const at = after(now.updatedAt);
    await tx.update(cargo).set({ status: "confirmed", chargesLog: [...now.chargesLog, ...logged(now.charges, now.charges, { name: by.name, agent: false }, true, at)], shipmentId, decidedById: by.id, decidedByName: by.name, decidedAt: at, updatedAt: at }).where(and(eq(cargo.companyId, now.companyId), eq(cargo.id, now.id)));
  }

  async refuseAsked(tx: Tx, id: string, companyId: string, expected: string, reason: string, by: By): Promise<"done" | "decided" | "changed"> {
    const now = await this.holdAsked(tx, id, companyId, expected);
    if (typeof now === "string") return now;
    const at = after(now.updatedAt);
    await tx.update(cargo).set({ status: "refused", refusedReason: reason, decidedById: by.id, decidedByName: by.name, decidedAt: at, updatedAt: at }).where(and(eq(cargo.companyId, companyId), eq(cargo.id, id)));
    return "done";
  }

  // ─── The boxes the agent proposes ───

  /** Keeps a box the agent proposes. "earlier": this form (`requestId`) was sent before. */
  async propose(values: { serviceId: string; agentCustomerId: string; note: string; requestId: string | null } & ProposedBoxValues, companyId: string, by: By, judge: ServiceJudge, dayStart: Date): Promise<{ id: string } | { earlier: CoLoadingBoxProposalRecord }> {
    return db.transaction(async (tx) => {
      const service = await heldService(tx, values.serviceId, companyId);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-ask:${companyId}:${values.agentCustomerId}`}))`);
      const [earlier] = values.requestId
        ? await tx.select().from(proposals).where(and(eq(proposals.companyId, companyId), isNull(proposals.deletedAt), eq(proposals.agentCustomerId, values.agentCustomerId), eq(proposals.requestId, values.requestId))).limit(1)
        : [];
      if (earlier) return { earlier };
      const [waiting] = await tx
        .select({ n: count() })
        .from(proposals)
        .where(and(eq(proposals.companyId, companyId), isNull(proposals.deletedAt), eq(proposals.serviceId, values.serviceId), eq(proposals.agentCustomerId, values.agentCustomerId), eq(proposals.status, "waiting")));
      judge(service, waiting?.n ?? 0, await requestsSince(tx, by.id, companyId, dayStart));
      const [row] = await tx.insert(proposals).values({ companyId, ...values, proposedById: by.id, proposedByName: by.name }).returning({ id: proposals.id });
      return row!;
    });
  }

  async proposal(id: string, companyId: string): Promise<CoLoadingBoxProposalRecord | null> {
    const [row] = await db.select().from(proposals).where(and(eq(proposals.id, id), eq(proposals.companyId, companyId), isNull(proposals.deletedAt))).limit(1);
    return row ?? null;
  }

  /** Settles a proposal that waits, in the caller's transaction when given; false when it no longer waits. The agent can only take it back, never change it: what waits is as the page showed it. */
  async settleProposal(id: string, companyId: string, set: { status: "approved"; sailingId: string } | { status: "refused"; refusedReason: string } | { status: "withdrawn" }, by: By, on: Pick<Tx, "update"> = db): Promise<boolean> {
    const rows = await on
      .update(proposals)
      .set(answerColumns(set, by, new Date()))
      .where(and(eq(proposals.id, id), eq(proposals.companyId, companyId), eq(proposals.status, "waiting"), isNull(proposals.deletedAt)))
      .returning({ id: proposals.id });
    return rows.length > 0;
  }

  // ─── The bell ───

  /** What waits for us, by service: the agents' bookings, proposed boxes, changes of bookings, charges and files. Of the services this person hears of, and the changes of shipments they have in charge or cover. */
  async waitingForUs(companyId: string, hearer: Hearer): Promise<{ serviceId: string; service: string; asked: number; dangerous: number; proposals: number; changes: number; charges: number; files: number; since: Date }[]> {
    const asked = sql`SELECT service_id, 1 AS asked, dangerous::int AS dangerous, 0 AS proposed, 0 AS changed, 0 AS charged, 0 AS filed, FALSE AS mine, created_at FROM ${cargo} WHERE ${cargo.companyId} = ${companyId} AND ${cargo.status} = 'asked' AND ${cargo.deletedAt} IS NULL`;
    const proposed = sql`SELECT service_id, 0 AS asked, 0 AS dangerous, 1 AS proposed, 0 AS changed, 0 AS charged, 0 AS filed, FALSE AS mine, created_at FROM ${proposals} WHERE ${proposals.companyId} = ${companyId} AND ${proposals.status} = 'waiting' AND ${proposals.deletedAt} IS NULL`;
    const mine = sql`EXISTS (SELECT 1 FROM ${shipmentTable} WHERE ${shipmentTable.id} = ${changes.shipmentId} AND ${shipmentTable.companyId} = ${companyId} AND ${shipmentTable.deletedAt} IS NULL AND ${inCharge(hearer.userId)})`;
    const changed = sql`SELECT service_id, 0 AS asked, 0 AS dangerous, 0 AS proposed, 1 AS changed, 0 AS charged, 0 AS filed, ${mine} AS mine, created_at FROM ${changes} WHERE ${changes.companyId} = ${companyId} AND ${changes.status} = 'waiting' AND ${changes.deletedAt} IS NULL`;
    const charged = sql`SELECT service_id, 0 AS asked, 0 AS dangerous, 0 AS proposed, 0 AS changed, 1 AS charged, 0 AS filed, FALSE AS mine, created_at FROM ${charges} WHERE ${waitingCharges(companyId)}`;
    const filed = sql`SELECT service_id, 0 AS asked, 0 AS dangerous, 0 AS proposed, 0 AS changed, 0 AS charged, 1 AS filed, FALSE AS mine, created_at FROM ${files} WHERE ${waitingFiles(companyId)}`;
    const { rows } = await db.execute<{ service_id: string; name: string; asked: number; dangerous: number; proposed: number; changed: number; charged: number; filed: number; since: Date | string }>(sql`
      SELECT w.service_id, ${services.name}, sum(w.asked)::int AS asked, sum(w.dangerous)::int AS dangerous, sum(w.proposed)::int AS proposed, sum(w.changed)::int AS changed, sum(w.charged)::int AS charged, sum(w.filed)::int AS filed, min(w.created_at) AS since
      FROM (${asked} UNION ALL ${proposed} UNION ALL ${changed} UNION ALL ${charged} UNION ALL ${filed}) w
      JOIN ${services} ON ${services.id} = w.service_id AND ${services.companyId} = ${companyId} AND ${services.deletedAt} IS NULL
      WHERE (${hearsService(hearer, eq(services.createdById, hearer.userId))} OR w.mine)
      GROUP BY w.service_id, ${services.name} ORDER BY min(w.created_at) LIMIT 50`);
    return rows.map((r) => ({ serviceId: r.service_id, service: r.name, asked: r.asked, dangerous: r.dangerous, proposals: r.proposed, changes: r.changed, charges: r.charged, files: r.filed, since: new Date(r.since) }));
  }

  /** All that waits for our answer, by service, for the board (Council Outlay 19, K4): the same as queueWaiting and the bookings on its sailings. */
  async waitingByService(companyId: string): Promise<Map<string, number>> {
    const { rows } = await db.execute<{ service_id: string; n: number }>(sql`
      SELECT w.service_id, count(*)::int AS n FROM (
        SELECT service_id FROM ${cargo} WHERE ${cargo.companyId} = ${companyId} AND ${cargo.status} = 'asked' AND ${cargo.deletedAt} IS NULL
        UNION ALL SELECT service_id FROM ${proposals} WHERE ${proposals.companyId} = ${companyId} AND ${proposals.status} = 'waiting' AND ${proposals.deletedAt} IS NULL
        UNION ALL SELECT service_id FROM ${changes} WHERE ${changes.companyId} = ${companyId} AND ${changes.status} = 'waiting' AND ${changes.deletedAt} IS NULL
        UNION ALL SELECT service_id FROM ${charges} WHERE ${waitingCharges(companyId)}
        UNION ALL SELECT service_id FROM ${files} WHERE ${waitingFiles(companyId)}
        UNION ALL SELECT ${sailings.serviceId} FROM ${agentBookings} JOIN ${sailings} ON ${sailings.id} = ${agentBookings.sailingId} AND ${sailings.companyId} = ${companyId} AND ${sailings.deletedAt} IS NULL
          WHERE ${agentBookings.companyId} = ${companyId} AND ${agentBookings.status} = 'waiting' AND ${agentBookings.deletedAt} IS NULL
      ) w GROUP BY w.service_id`);
    return new Map(rows.map((r) => [r.service_id, r.n]));
  }
}

/** What waits for us on a service, counted in its held transaction: a service with any is not closed, nor given to another agent. */
export async function queueWaiting(tx: Tx, serviceId: string, companyId: string, agentCustomerId?: string): Promise<number> {
  const [[asked], [proposed], [changed], [charged], [filed]] = [
    await tx.select({ n: count() }).from(cargo).where(and(live(companyId), eq(cargo.serviceId, serviceId), eq(cargo.status, "asked"), agentCustomerId ? eq(cargo.agentCustomerId, agentCustomerId) : undefined)),
    await tx.select({ n: count() }).from(proposals).where(and(eq(proposals.companyId, companyId), eq(proposals.serviceId, serviceId), eq(proposals.status, "waiting"), isNull(proposals.deletedAt), agentCustomerId ? eq(proposals.agentCustomerId, agentCustomerId) : undefined)),
    await tx.select({ n: count() }).from(changes).where(and(eq(changes.companyId, companyId), eq(changes.serviceId, serviceId), eq(changes.status, "waiting"), isNull(changes.deletedAt), agentCustomerId ? eq(changes.agentCustomerId, agentCustomerId) : undefined)),
    await tx.select({ n: count() }).from(charges).where(and(waitingCharges(companyId), eq(charges.serviceId, serviceId), agentCustomerId ? eq(charges.agentCustomerId, agentCustomerId) : undefined)),
    await tx.select({ n: count() }).from(files).where(and(waitingFiles(companyId), eq(files.serviceId, serviceId), agentCustomerId ? eq(files.agentCustomerId, agentCustomerId) : undefined)),
  ];
  return (asked?.n ?? 0) + (proposed?.n ?? 0) + (changed?.n ?? 0) + (charged?.n ?? 0) + (filed?.n ?? 0);
}

/** The numbers of the shipments still with the agent on a service: waiting for a box, in one that has not left, or left behind. Read in the transaction that would take the service from it. */
export async function stillWithAgent(tx: Tx, serviceId: string, companyId: string, agentCustomerId: string): Promise<string[]> {
  const { onCargo, onLink, onSailing, where } = inQueue([serviceId], agentCustomerId, companyId);
  const rows = await tx
    .select({ jobNumber: shipmentTable.jobNumber })
    .from(shipmentTable)
    .leftJoin(cargo, onCargo)
    .leftJoin(links, onLink)
    .leftJoin(sailings, onSailing)
    .where(and(where, sql`NOT ${IS_CANCELLED}`, or(isNull(sailings.id), inArray(sailings.stage, ["open", "closed"]), eq(links.loadState, "short_shipped"))))
    .orderBy(asc(shipmentTable.jobNumber));
  return rows.map((r) => r.jobNumber || "(no number yet)");
}

/** How many of this agent's bookings wait for us off any sailing. */
export async function askedByAgent(agentCustomerId: string, companyId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(cargo).where(and(live(companyId), eq(cargo.agentCustomerId, agentCustomerId), eq(cargo.status, "asked")));
  return row?.n ?? 0;
}

export const coLoadingAgentQueueRepository = new CoLoadingAgentQueueRepository();
