import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { BookingFields } from "../lib/coLoadingBooking";
import { bookingWords } from "../lib/coLoadingBooking";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingAgentBookingTable as bookings, type CoLoadingAgentBookingRecord } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingBoxCostChangeTable as changes } from "../schemas/coLoadingBoxCost.schema";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { heldLive } from "./coLoadingSailing.repository";

/** A waiting booking, with where the shipment it names stands now. */
export type WaitingBooking = CoLoadingAgentBookingRecord & { jobNumber: string; shipmentGone: boolean; onSailingId: string | null };

type By = { id: string; name: string };
type Judge = (sailing: CoLoadingSailingRecord, waiting: number) => void;

const stored = (f: BookingFields) => ({ ...f, weightKg: String(f.weightKg), volumeCbm: String(f.volumeCbm) });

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

  /** One booking of this agent's company, whatever its status. */
  async get(id: string, agentCustomerId: string, companyId: string): Promise<CoLoadingAgentBookingRecord | null> {
    const [row] = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, id), eq(bookings.companyId, companyId), eq(bookings.agentCustomerId, agentCustomerId), isNull(bookings.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The live shipments naming this agent that are on no sailing, not cancelled and in no waiting booking, the newest first. */
  async shipmentsToBook(agentCustomerId: string, companyId: string): Promise<{ id: string; shipper: string; consignee: string; cargoDescription: string }[]> {
    return db
      .select({ id: shipmentTable.id, shipper: shipmentTable.shipper, consignee: shipmentTable.consignee, cargoDescription: shipmentTable.cargoDescription })
      .from(shipmentTable)
      .where(
        and(
          eq(shipmentTable.companyId, companyId),
          eq(shipmentTable.agentId, agentCustomerId),
          isNull(shipmentTable.deletedAt),
          isNull(shipmentTable.actualDeparture),
          sql`${shipmentTable.status} IS DISTINCT FROM ${CANCELLED_STATUS}`,
          sql`NOT EXISTS (SELECT 1 FROM ${links} WHERE ${links.shipmentId} = ${shipmentTable.id} AND ${links.companyId} = ${companyId} AND ${links.deletedAt} IS NULL)`,
          sql`NOT EXISTS (SELECT 1 FROM ${bookings} WHERE ${bookings.shipmentId} = ${shipmentTable.id} AND ${bookings.companyId} = ${companyId} AND ${bookings.status} = 'waiting' AND ${bookings.deletedAt} IS NULL)`,
        ),
      )
      .orderBy(desc(shipmentTable.createdAt))
      .limit(500);
  }

  /** Books cargo on a sailing. "taken": the shipment waits in another booking; "gone": no such sailing. `judge` throws to refuse. */
  async create(
    values: { sailingId: string; agentCustomerId: string; kind: string; shipmentId: string | null; jobNumber: string; fields: BookingFields },
    companyId: string,
    by: By,
    judge: Judge,
  ): Promise<CoLoadingAgentBookingRecord | "gone" | "taken"> {
    const { sailingId, agentCustomerId, kind, shipmentId, jobNumber, fields } = values;
    return db.transaction(async (tx) => {
      const [sailing] = await heldLive(tx, [sailingId], companyId);
      if (!sailing) return "gone";
      const [waiting] = await tx
        .select({ n: count() })
        .from(bookings)
        .where(and(eq(bookings.companyId, companyId), eq(bookings.sailingId, sailingId), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.status, "waiting"), isNull(bookings.deletedAt)));
      judge(sailing, waiting?.n ?? 0);
      const [row] = await tx
        .insert(bookings)
        .values({ companyId, sailingId, agentCustomerId, kind, shipmentId, ...stored(fields), createdById: by.id, createdByName: by.name })
        .onConflictDoNothing()
        .returning();
      if (!row) return "taken";
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "agent_booking", newNote: bookingWords("made", kind, fields, jobNumber), changedById: by.id, changedByName: by.name });
      return row;
    });
  }

  /**
   * Changes a waiting booking (`fields`) or withdraws it (null). "decided": it no longer waits; "changed": somebody saved
   * it since `expected`, the updatedAt the page showed; "gone": no such sailing. `judge` throws to refuse.
   */
  async change(was: CoLoadingAgentBookingRecord, fields: BookingFields | null, expected: string, jobNumber: string, by: By, judge: Judge): Promise<CoLoadingAgentBookingRecord | "gone" | "decided" | "changed"> {
    const { companyId, sailingId } = was;
    return db.transaction(async (tx) => {
      const [sailing] = await heldLive(tx, [sailingId], companyId);
      if (!sailing) return "gone";
      const own = and(eq(bookings.id, was.id), eq(bookings.companyId, companyId), isNull(bookings.deletedAt));
      const [now] = await tx.select().from(bookings).where(own).for("update");
      if (!now || now.status !== "waiting") return "decided";
      if (now.updatedAt.toISOString() !== expected) return "changed";
      judge(sailing, 0);
      // Never the same moment twice: the next save is told apart from this one.
      const updatedAt = new Date(Math.max(Date.now(), now.updatedAt.getTime() + 1));
      const [row] = await tx
        .update(bookings)
        .set(fields ? { ...stored(fields), updatedAt } : { status: "withdrawn", updatedAt })
        .where(own)
        .returning();
      const said = fields ?? { shipper: now.shipper, colli: now.colli, weightKg: Number(now.weightKg), volumeCbm: Number(now.volumeCbm) };
      await tx.insert(changes).values({ companyId, sailingId, containerNo: 0, kind: "agent_booking", newNote: bookingWords(fields ? "changed" : "withdrawn", now.kind, said, jobNumber), changedById: by.id, changedByName: by.name });
      return row!;
    });
  }
}

export const coLoadingAgentBookingRepository = new CoLoadingAgentBookingRepository();
