import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { isUuid } from "../../../lib/uuid";
import { db, type Tx } from "../db/db";
import type { BookingFields } from "../lib/coLoadingBooking";
import { bookingWords } from "../lib/coLoadingBooking";
import { logged } from "../lib/coLoadingAgentCharge";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingAgentBookingTable as bookings, type CoLoadingAgentBookingRecord } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingBoxCostChangeTable as changes } from "../schemas/coLoadingBoxCost.schema";
import { coLoadingServiceTable as services, type CoLoadingServiceRecord } from "../schemas/coLoadingService.schema";
import { coLoadingSailingTable as sailingTable, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { requestsSince } from "./coLoadingAgentChange.repository";
import { hearsService, inCharge, type Hearer } from "./coLoadingAgentRecord.repository";
import { endLeftBehind, heldLive } from "./coLoadingSailing.repository";
import { boxKindMatch, serviceNameMatch } from "./shipment.repository";
import { type By } from "./agentAnswer";

/** A waiting booking, with where the shipment it names stands now. */
export type WaitingBooking = CoLoadingAgentBookingRecord & { jobNumber: string; shipmentGone: boolean; onSailingId: string | null };

/** A booking our people answered, with where its shipment stands now. */
export type AnsweredBooking = CoLoadingAgentBookingRecord & { jobNumber: string; shipmentCancelled: boolean; onSailingId: string | null };

/** A booking in the agent's list across sailings, with the sailing it is on. */
export type HomeBooking = AnsweredBooking & { serviceId: string; vessel: string; voyage: string };

/** What all bookings waiting on a sailing come to, whether they take room or not. */
export interface WaitingSum {
  weightKg: number;
  volumeCbm: number;
}
type Judge = (sailing: CoLoadingSailingRecord, waiting: number, service: CoLoadingServiceRecord | undefined, sum: WaitingSum, requests: number) => void;

/** One agent's bookings on one sailing take turns: what the box holds stays as it was judged until the write. */
const inTurn = (tx: Tx, companyId: string, sailingId: string, agentCustomerId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-booking:${companyId}:${sailingId}:${agentCustomerId}`}))`);

async function sumWaiting(tx: Tx, sailingId: string, companyId: string): Promise<WaitingSum> {
  const [row] = await tx
    .select({ weightKg: sql<string>`COALESCE(sum(${bookings.weightKg}), 0)`, volumeCbm: sql<string>`COALESCE(sum(${bookings.volumeCbm}), 0)` })
    .from(bookings)
    .where(and(eq(bookings.companyId, companyId), eq(bookings.sailingId, sailingId), eq(bookings.status, "waiting"), isNull(bookings.deletedAt)));
  return { weightKg: Number(row?.weightKg ?? 0), volumeCbm: Number(row?.volumeCbm ?? 0) };
}

/** The most bookings the agent's list across sailings holds. */
export const HOME_BOOKINGS_MAX = 300;

/** The most shipments the form offers. */
export const SHIPMENTS_TO_BOOK_MAX = 500;

/** A shipment as the form offers it. */
const OFFERED = { id: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, cargoDescription: shipmentTable.cargoDescription };

/** The live shipments naming this agent that are on no sailing, not cancelled, not departed and in no waiting booking. */
const bookable = (agentCustomerId: string, companyId: string) =>
  and(
    eq(shipmentTable.companyId, companyId),
    eq(shipmentTable.agentId, agentCustomerId),
    isNull(shipmentTable.deletedAt),
    isNull(shipmentTable.actualDeparture),
    sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`,
    sql`NOT EXISTS (SELECT 1 FROM ${links} WHERE ${links.shipmentId} = ${shipmentTable.id} AND ${links.companyId} = ${companyId} AND ${links.deletedAt} IS NULL)`,
    sql`NOT EXISTS (SELECT 1 FROM ${bookings} WHERE ${bookings.shipmentId} = ${shipmentTable.id} AND ${bookings.companyId} = ${companyId} AND ${bookings.status} = 'waiting' AND ${bookings.deletedAt} IS NULL)`,
  );

/** Every save says whether the goods are dangerous: the form asks it. */
const stored = (f: BookingFields) => ({ ...f, dangerousStated: true, weightKg: String(f.weightKg), volumeCbm: String(f.volumeCbm) });

// The handling agents' bookings (schemas/coLoadingAgentBooking), always read within one company. Each write holds the
// sailing (heldLive): the stage it is judged by stays true until it is written, and its history is written with it.
class CoLoadingAgentBookingRepository {
  /** The waiting bookings of these sailings, the oldest first, by sailing: one read whatever their number. */
  async waitingOf(sailingIds: string[], companyId: string): Promise<Map<string, WaitingBooking[]>> {
    const bySailing = new Map<string, WaitingBooking[]>();
    if (sailingIds.length === 0) return bySailing;
    const rows = await db
      .select({
        booking: bookings,
        jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')`,
        shipmentGone: sql<boolean>`(${bookings.shipmentId} IS NOT NULL AND (${shipmentTable.id} IS NULL OR ${shipmentTable.status} = ${CANCELLED_STATUS}))`,
        onSailingId: links.sailingId,
      })
      .from(bookings)
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, bookings.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .leftJoin(links, and(eq(links.shipmentId, bookings.shipmentId), eq(links.companyId, companyId), isNull(links.deletedAt)))
      .where(and(eq(bookings.companyId, companyId), inArray(bookings.sailingId, sailingIds), eq(bookings.status, "waiting"), isNull(bookings.deletedAt)))
      .orderBy(asc(bookings.createdAt), asc(bookings.id));
    for (const { booking, ...now } of rows) bySailing.set(booking.sailingId, [...(bySailing.get(booking.sailingId) ?? []), { ...booking, ...now }]);
    return bySailing;
  }

  /** This agent's bookings on the sailing that our people accepted or refused, the last answered first. */
  async answeredOf(sailingId: string, agentCustomerId: string, companyId: string): Promise<AnsweredBooking[]> {
    const rows = await db
      .select({
        booking: bookings,
        jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')`,
        shipmentCancelled: sql<boolean>`COALESCE(${shipmentTable.status} = ${CANCELLED_STATUS}, FALSE)`,
        onSailingId: links.sailingId,
      })
      .from(bookings)
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, bookings.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .leftJoin(links, and(eq(links.shipmentId, shipmentTable.id), eq(links.companyId, companyId), isNull(links.deletedAt)))
      .where(and(eq(bookings.companyId, companyId), eq(bookings.sailingId, sailingId), eq(bookings.agentCustomerId, agentCustomerId), inArray(bookings.status, ["accepted", "refused"]), isNull(bookings.deletedAt)))
      .orderBy(desc(bookings.decidedAt), desc(bookings.id))
      .limit(200);
    return rows.map(({ booking, ...now }) => ({ ...booking, ...now }));
  }

  /** This agent's bookings on all sailings of these services: those waiting first, the oldest of them first, then those answered since `answeredSince`, the last answered first. */
  async homeOf(serviceIds: string[], agentCustomerId: string, companyId: string, answeredSince: Date): Promise<{ rows: HomeBooking[]; more: boolean }> {
    if (serviceIds.length === 0) return { rows: [], more: false };
    const rows = await db
      .select({
        booking: bookings,
        jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')`,
        shipmentCancelled: sql<boolean>`COALESCE(${shipmentTable.status} = ${CANCELLED_STATUS}, FALSE)`,
        onSailingId: links.sailingId,
        serviceId: sailingTable.serviceId,
        vessel: sailingTable.vessel,
        voyage: sailingTable.voyage,
      })
      .from(bookings)
      .innerJoin(sailingTable, and(eq(sailingTable.id, bookings.sailingId), eq(sailingTable.companyId, companyId), isNull(sailingTable.deletedAt)))
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, bookings.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .leftJoin(links, and(eq(links.shipmentId, shipmentTable.id), eq(links.companyId, companyId), isNull(links.deletedAt)))
      .where(
        and(
          eq(bookings.companyId, companyId),
          eq(bookings.agentCustomerId, agentCustomerId),
          isNull(bookings.deletedAt),
          inArray(sailingTable.serviceId, serviceIds),
          or(eq(bookings.status, "waiting"), and(inArray(bookings.status, ["accepted", "refused"]), gte(bookings.decidedAt, answeredSince))),
        ),
      )
      .orderBy(sql`CASE WHEN ${bookings.status} = 'waiting' THEN 0 ELSE 1 END`, sql`CASE WHEN ${bookings.status} = 'waiting' THEN ${bookings.createdAt} END`, desc(bookings.decidedAt), desc(bookings.id))
      .limit(HOME_BOOKINGS_MAX + 1);
    return { rows: rows.slice(0, HOME_BOOKINGS_MAX).map(({ booking, ...now }) => ({ ...booking, ...now })), more: rows.length > HOME_BOOKINGS_MAX };
  }

  /** How many of this agent's bookings were refused on each of these sailings. */
  async refusedCounts(sailingIds: string[], agentCustomerId: string, companyId: string): Promise<Map<string, number>> {
    if (sailingIds.length === 0) return new Map();
    const rows = await db
      .select({ sailingId: bookings.sailingId, n: count() })
      .from(bookings)
      .where(and(eq(bookings.companyId, companyId), inArray(bookings.sailingId, sailingIds), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.status, "refused"), isNull(bookings.deletedAt)))
      .groupBy(bookings.sailingId);
    return new Map(rows.map((r) => [r.sailingId, r.n]));
  }

  /** One booking of this agent's company, whatever its status. */
  async get(id: string, agentCustomerId: string, companyId: string): Promise<CoLoadingAgentBookingRecord | null> {
    const [row] = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, id), eq(bookings.companyId, companyId), eq(bookings.agentCustomerId, agentCustomerId), isNull(bookings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /**
   * The bookable shipments a sailing of this service takes, the newest first. The service's lane is in the SQL
   * (lib/coLoadingSailing linkRefusal), so what the limit keeps is what fits. `more`: the limit left some out.
   */
  async shipmentsToBook(agentCustomerId: string, companyId: string, service: { serviceName: string; mode: string; direction: string }): Promise<{ shipments: { id: string; shipper: string; consignee: string; cargoDescription: string }[]; more: boolean }> {
    const rows = await db
      .select(OFFERED)
      .from(shipmentTable)
      .where(and(bookable(agentCustomerId, companyId), serviceNameMatch(service.serviceName), boxKindMatch(service.mode, service.direction)))
      .orderBy(desc(shipmentTable.createdAt))
      .limit(SHIPMENTS_TO_BOOK_MAX + 1);
    return { shipments: rows.slice(0, SHIPMENTS_TO_BOOK_MAX), more: rows.length > SHIPMENTS_TO_BOOK_MAX };
  }

  /** One bookable shipment by its id, also one the list's limit left out; null when it is none. Whether it fits the service is judged by the caller. */
  async shipmentToBook(id: string, agentCustomerId: string, companyId: string): Promise<{ id: string; shipper: string; consignee: string; cargoDescription: string } | null> {
    if (!isUuid(id)) return null;
    const [row] = await db.select(OFFERED).from(shipmentTable).where(and(eq(shipmentTable.id, id), bookable(agentCustomerId, companyId))).limit(1);
    return row ?? null;
  }

  /** The booking this agent's form made with this request id, whatever its status now. */
  async byRequest(requestId: string, agentCustomerId: string, companyId: string, on: Pick<Tx, "select"> = db): Promise<CoLoadingAgentBookingRecord | null> {
    const [row] = await on
      .select()
      .from(bookings)
      .where(and(eq(bookings.companyId, companyId), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.requestId, requestId), isNull(bookings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /**
   * Books cargo on a sailing. "taken": the shipment waits in another booking; "gone": no such sailing. `judge` throws to
   * refuse. One agent's bookings on one sailing take turns, so that the limit holds, and a second send of one form
   * (`requestId`) gets the booking the first one made, as `earlier`: the caller judges whether it still answers the form.
   * `judge` also gets how many requests the account made since `dayStart`.
   * The service is held as well: its agent is not changed, nor the service closed, between the judging and the write.
   */
  async create(
    values: { sailingId: string; agentCustomerId: string; kind: string; shipmentId: string | null; jobNumber: string; fields: BookingFields; requestId?: string | null },
    companyId: string,
    by: By,
    judge: Judge,
    dayStart: Date,
  ): Promise<CoLoadingAgentBookingRecord | { earlier: CoLoadingAgentBookingRecord } | "gone" | "taken"> {
    const { sailingId, agentCustomerId, kind, shipmentId, jobNumber, fields, requestId = null } = values;
    return db.transaction(async (tx) => {
      const [sailing] = await heldLive(tx, [sailingId], companyId);
      if (!sailing) return "gone";
      const [service] = await tx
        .select()
        .from(services)
        .where(and(eq(services.id, sailing.serviceId), eq(services.companyId, companyId), isNull(services.deletedAt)))
        .for("share");
      await inTurn(tx, companyId, sailingId, agentCustomerId);
      const sentBefore = async () => {
        const earlier = requestId ? await this.byRequest(requestId, agentCustomerId, companyId, tx) : null;
        return earlier && { earlier };
      };
      const sent = await sentBefore();
      if (sent) return sent;
      const [waiting] = await tx
        .select({ n: count() })
        .from(bookings)
        .where(and(eq(bookings.companyId, companyId), eq(bookings.sailingId, sailingId), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.status, "waiting"), isNull(bookings.deletedAt)));
      judge(sailing, waiting?.n ?? 0, service, await sumWaiting(tx, sailingId, companyId), await requestsSince(tx, by.id, companyId, dayStart));
      const [row] = await tx
        .insert(bookings)
        .values({ companyId, sailingId, agentCustomerId, kind, shipmentId, requestId, ...stored(fields), chargesLog: logged([], fields.charges, { name: by.name, agent: true }), createdById: by.id, createdByName: by.name })
        .onConflictDoNothing()
        .returning();
      // The first send may have been for another sailing, which this one did not wait for.
      if (!row) return (await sentBefore()) ?? "taken";
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "agent_booking", newNote: bookingWords("made", kind, fields, jobNumber), changedById: by.id, changedByName: by.name });
      return row;
    });
  }

  /**
   * Changes a waiting booking (`fields`) or withdraws it (null). "decided": it no longer waits; "changed": somebody saved
   * it since `expected`, the updatedAt the page showed; "gone": no such sailing. `judge` throws to refuse.
   */
  async change(was: CoLoadingAgentBookingRecord, fields: BookingFields | null, expected: string, jobNumber: string, by: By, judge: (sailing: CoLoadingSailingRecord, sum: WaitingSum) => void): Promise<CoLoadingAgentBookingRecord | "gone" | "decided" | "changed"> {
    const { companyId, sailingId } = was;
    return db.transaction(async (tx) => {
      const own = and(eq(bookings.id, was.id), eq(bookings.companyId, companyId), isNull(bookings.deletedAt));
      const held = await this.hold(tx, was, expected);
      if (typeof held === "string") return held;
      const { sailing, now } = held;
      await inTurn(tx, companyId, sailingId, was.agentCustomerId);
      judge(sailing, await sumWaiting(tx, sailingId, companyId));
      // Never the same moment twice: the next save is told apart from this one.
      const updatedAt = new Date(Math.max(Date.now(), now.updatedAt.getTime() + 1));
      const [row] = await tx
        .update(bookings)
        .set(fields ? { ...stored(fields), chargesLog: [...now.chargesLog, ...logged(now.charges, fields.charges, { name: by.name, agent: true })], updatedAt } : { status: "withdrawn", updatedAt })
        .where(own)
        .returning();
      const said = fields ?? { shipper: now.shipper, colli: now.colli, weightKg: Number(now.weightKg), volumeCbm: Number(now.volumeCbm) };
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "agent_booking", newNote: bookingWords(fields ? "changed" : "withdrawn", now.kind, said, jobNumber), changedById: by.id, changedByName: by.name });
      return row!;
    });
  }

  /** The booking and its sailing, held until the transaction ends: a change, a withdrawal and an answer of one booking take turns. */
  async hold(tx: Tx, was: Pick<CoLoadingAgentBookingRecord, "id" | "companyId" | "sailingId">, expected: string): Promise<{ sailing: CoLoadingSailingRecord; now: CoLoadingAgentBookingRecord } | "gone" | "decided" | "changed"> {
    const [sailing] = await heldLive(tx, [was.sailingId], was.companyId);
    if (!sailing) return "gone";
    const [now] = await tx.select().from(bookings).where(and(eq(bookings.id, was.id), eq(bookings.companyId, was.companyId), isNull(bookings.deletedAt))).for("update");
    if (!now || now.status !== "waiting") return "decided";
    return now.updatedAt.toISOString() === expected ? { sailing, now } : "changed";
  }

  /** What of Co-Loading rests on this handling agent's company: the live services that name it, closed ones too, and its bookings that wait. */
  async agentUseOf(agentCustomerId: string, companyId: string): Promise<{ services: number; bookings: number }> {
    const [[named], [waiting]] = await Promise.all([
      db.select({ n: count() }).from(services).where(and(eq(services.companyId, companyId), eq(services.handlingAgentId, agentCustomerId), isNull(services.deletedAt))),
      db.select({ n: count() }).from(bookings).where(and(eq(bookings.companyId, companyId), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.status, "waiting"), isNull(bookings.deletedAt))),
    ]);
    return { services: named?.n ?? 0, bookings: waiting?.n ?? 0 };
  }

  /** One booking of the company, whoever its agent: for our own people. */
  async getOfCompany(id: string, companyId: string): Promise<CoLoadingAgentBookingRecord | null> {
    const [row] = await db.select().from(bookings).where(and(eq(bookings.id, id), eq(bookings.companyId, companyId), isNull(bookings.deletedAt))).limit(1);
    return row ?? null;
  }

  /**
   * Accepts a held booking (`hold`) as this shipment: into the box, and the booking accepted, in the caller's
   * transaction. `reason`: why it still goes on a sailing closed for cargo or past its cut-off, "" for one that takes it freely. False when the shipment was linked to a sailing meanwhile: the caller undoes the transaction.
   */
  async accept(tx: Tx, held: { sailing: CoLoadingSailingRecord; now: CoLoadingAgentBookingRecord }, shipment: { id: string; jobNumber: string }, reason: string, by: By): Promise<boolean> {
    const { sailing, now } = held;
    const { companyId } = now;
    const [link] = await tx
      .insert(links)
      .values({ companyId, sailingId: sailing.id, shipmentId: shipment.id, createdById: by.id, createdByName: by.name, linkedNote: reason, toConfirm: true })
      .onConflictDoNothing()
      .returning({ id: links.id });
    if (!link) return false;
    await endLeftBehind(tx, companyId, [shipment.id], { sailingId: sailing.id, masterJobId: sailing.masterJobId });
    await this.decide(tx, now, "accepted", reason, by, shipment);
    return true;
  }

  /**
   * Accepts a held booking whose shipment is in this box already, linked by one of our people: only the answer is written.
   * False when it is not on the sailing any more: the caller undoes the transaction. A link and a removal take the
   * sailing's lock too, so what is read here stays true.
   */
  async acceptInBox(tx: Tx, held: { sailing: CoLoadingSailingRecord; now: CoLoadingAgentBookingRecord }, shipment: { id: string; jobNumber: string }, by: By): Promise<boolean> {
    const { sailing, now } = held;
    const [on] = await tx
      .select({ id: links.id })
      .from(links)
      .where(and(eq(links.companyId, now.companyId), eq(links.sailingId, sailing.id), eq(links.shipmentId, shipment.id), isNull(links.deletedAt)))
      .limit(1);
    if (!on) return false;
    await this.decide(tx, now, "accepted", "", by, shipment);
    return true;
  }

  /** Refuses a booking that waits, with the reason. */
  async refuse(was: CoLoadingAgentBookingRecord, expected: string, reason: string, jobNumber: string, by: By, within?: (tx: Tx) => Promise<void>): Promise<"refused" | "gone" | "decided" | "changed"> {
    return db.transaction(async (tx) => {
      const held = await this.hold(tx, was, expected);
      if (typeof held === "string") return held;
      await this.decide(tx, held.now, "refused", reason, by, { id: held.now.shipmentId, jobNumber });
      await within?.(tx);
      return "refused";
    });
  }

  private async decide(tx: Tx, now: CoLoadingAgentBookingRecord, status: "accepted" | "refused", reason: string, by: By, shipment: { id: string | null; jobNumber: string }): Promise<void> {
    const at = new Date(Math.max(Date.now(), now.updatedAt.getTime() + 1));
    await tx
      .update(bookings)
      .set({ status, ...(status === "accepted" ? { chargesLog: [...now.chargesLog, ...logged(now.charges, now.charges, { name: by.name, agent: false }, true, at)] } : {}), shipmentId: shipment.id, decidedById: by.id, decidedByName: by.name, decidedAt: at, decisionReason: reason, updatedAt: at })
      .where(and(eq(bookings.id, now.id), eq(bookings.companyId, now.companyId)));
    const words = bookingWords(status, now.kind, { ...now, weightKg: Number(now.weightKg), volumeCbm: Number(now.volumeCbm) }, shipment.jobNumber);
    await tx.insert(changes).values({ companyId: now.companyId, sailingId: now.sailingId, containerNo: 0, kind: "agent_booking", newNote: reason ? `${words}. Reason: ${reason}` : words, changedById: by.id, changedByName: by.name });
  }

  /**
   * The live sailings with bookings waiting, the longest waiting first: of the services this person hears of, and the
   * bookings that name a shipment they have in charge or cover.
   */
  async waitingSailings(companyId: string, hearer: Hearer): Promise<{ sailingId: string; serviceId: string; vessel: string; voyage: string; service: string; waiting: number; dangerous: number; since: Date }[]> {
    const rows = await db
      .select({ sailingId: sailingTable.id, serviceId: services.id, vessel: sailingTable.vessel, voyage: sailingTable.voyage, service: services.name, waiting: count(), dangerous: sql<number>`(count(*) FILTER (WHERE ${bookings.dangerous}))::int`, since: sql<Date | string>`min(${bookings.createdAt})` })
      .from(bookings)
      .innerJoin(sailingTable, and(eq(sailingTable.id, bookings.sailingId), eq(sailingTable.companyId, companyId), isNull(sailingTable.deletedAt)))
      .innerJoin(services, and(eq(services.id, sailingTable.serviceId), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, bookings.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .where(and(eq(bookings.companyId, companyId), eq(bookings.status, "waiting"), isNull(bookings.deletedAt), or(hearsService(hearer, or(eq(sailingTable.createdById, hearer.userId), eq(services.createdById, hearer.userId))), and(isNotNull(shipmentTable.id), inCharge(hearer.userId)))))
      .groupBy(sailingTable.id, services.id)
      .orderBy(sql`min(${bookings.createdAt})`)
      .limit(50);
    return rows.map((r) => ({ ...r, since: new Date(r.since) }));
  }
}

export const coLoadingAgentBookingRepository = new CoLoadingAgentBookingRepository();
