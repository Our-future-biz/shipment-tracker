import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { AgentCharge } from "../interfaces/interfaces";
import type { OwnChargeInput } from "../lib/coLoadingAgentCharge";
import { coLoadingAgentBookingTable as bookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingAgentCargoTable as cargo } from "../schemas/coLoadingAgentCargo.schema";
import { coLoadingAgentChargeTable as t, type CoLoadingAgentChargeRecord } from "../schemas/coLoadingAgentCharge.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { shipmentPushOutboxTable as outbox } from "../schemas/shipmentPushOutbox.schema";
import { settleAsked, type Answer, type By } from "./agentAnswer";
import { requestsSince } from "./coLoadingAgentChange.repository";

export type ListedCharge = CoLoadingAgentChargeRecord & { jobNumber: string; shipper: string; vessel: string; voyage: string; stage: string };
/** A routed booking we accepted, with its agreed money. */
export type MoneyBooking = { id: string; source: "booking" | "cargo"; serviceId: string; jobNumber: string; shipper: string; consignee: string; reference: string; charges: AgentCharge[]; decidedAt: Date | null };

const live = (companyId: string) => and(eq(t.companyId, companyId), isNull(t.deletedAt));

/** The most bookings the agent's Money page shows, the last accepted first. */
export const MONEY_BOOKINGS_MAX = 300;

// The handling agents' own charges to us, and the money of their bookings, always read within one company.
export const coLoadingAgentChargeRepository = {
  /** Asks us to accept a charge. `judge` gets the account's requests since `since` and throws to refuse. "earlier": this form (`requestId`) was sent before. */
  async ask(
    values: { serviceId: string; agentCustomerId: string; sailingId: string; shipmentId: string | null; containerNo: number; requestId: string | null } & OwnChargeInput,
    companyId: string,
    by: By,
    since: Date,
    judge: (requests: number) => void,
  ): Promise<{ id: string } | { earlier: CoLoadingAgentChargeRecord }> {
    return db.transaction(async (tx) => {
      // From here this account's requests take turns: a second send waits, and finds the first.
      const requests = await requestsSince(tx, by.id, companyId, since);
      const [earlier] = values.requestId ? await tx.select().from(t).where(and(live(companyId), eq(t.agentCustomerId, values.agentCustomerId), eq(t.requestId, values.requestId))).limit(1) : [];
      if (earlier) return { earlier };
      judge(requests);
      const [row] = await tx.insert(t).values({ companyId, ...values, amount: values.amount.toFixed(2), askedById: by.id, askedByName: by.name }).returning({ id: t.id });
      return row!;
    });
  },

  async get(id: string, companyId: string): Promise<CoLoadingAgentChargeRecord | null> {
    const [row] = await db.select().from(t).where(and(live(companyId), eq(t.id, id))).limit(1);
    return row ?? null;
  },

  /** With `serviceId`, what waits for our answer on it, the oldest first; with `agentCustomerId`, all of the agent's but the withdrawn, what waits first. */
  async list(companyId: string, of: { serviceId: string } | { agentCustomerId: string }): Promise<ListedCharge[]> {
    const ours = "serviceId" in of;
    const rows = await db
      .select({
        charge: t,
        jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')`,
        shipper: sql<string>`COALESCE(${shipmentTable.shipper}, '')`,
        vessel: sql<string>`COALESCE(${sailings.vessel}, '')`,
        voyage: sql<string>`COALESCE(${sailings.voyage}, '')`,
        stage: sql<string>`COALESCE(${sailings.stage}, '')`,
      })
      .from(t)
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, t.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .leftJoin(sailings, and(eq(sailings.id, t.sailingId), eq(sailings.companyId, companyId)))
      .where(and(live(companyId), ours ? and(eq(t.serviceId, of.serviceId), eq(t.status, "waiting")) : and(eq(t.agentCustomerId, of.agentCustomerId), sql`${t.status} <> 'withdrawn'`)))
      .orderBy(...(ours ? [asc(t.createdAt), asc(t.id)] : [sql`CASE WHEN ${t.status} = 'waiting' THEN 0 ELSE 1 END`, desc(t.createdAt), desc(t.id)]))
      .limit(300);
    return rows.map(({ charge, ...rest }) => ({ ...charge, ...rest }));
  },

  /** How many charges for the sailing's box itself wait for our answer. */
  async waitingOnBox(sailingId: string, companyId: string): Promise<number> {
    const [row] = await db.select({ n: count() }).from(t).where(and(live(companyId), eq(t.sailingId, sailingId), isNull(t.shipmentId), eq(t.status, "waiting")));
    return row?.n ?? 0;
  },

  /** Settles a charge that waits and is as the page showed it (`expected`, its updatedAt), in the caller's transaction when given; false when it is not. */
  settle(id: string, companyId: string, expected: string, answer: Answer, by: By, on?: Pick<Tx, "update">): Promise<boolean> {
    return settleAsked(t, id, companyId, expected, answer, by, on);
  },

  /** An accepted charge whose shipment was invoiced before it was written there: a cost expected after invoicing (Council Outlay 19, F2). */
  async setAfterInvoicing(id: string, companyId: string): Promise<void> {
    await db.update(t).set({ afterInvoicing: true }).where(and(live(companyId), eq(t.id, id)));
  },

  /** The agent's routed bookings we accepted that still have their shipment, of these services, the last accepted first. */
  async moneyBookings(agentCustomerId: string, serviceIds: string[], companyId: string): Promise<{ rows: MoneyBooking[]; more: boolean }> {
    if (!serviceIds.length) return { rows: [], more: false };
    const onShipment = (id: typeof bookings.shipmentId | typeof cargo.shipmentId) => and(eq(shipmentTable.id, id), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
    const [booked, asked] = await Promise.all([
      db
        .select({ id: bookings.id, serviceId: sailings.serviceId, jobNumber: shipmentTable.jobNumber, shipper: bookings.shipper, consignee: bookings.consignee, reference: bookings.reference, charges: bookings.charges, decidedAt: bookings.decidedAt })
        .from(bookings)
        .innerJoin(sailings, and(eq(sailings.id, bookings.sailingId), eq(sailings.companyId, companyId)))
        .innerJoin(shipmentTable, onShipment(bookings.shipmentId))
        .where(and(eq(bookings.companyId, companyId), eq(bookings.agentCustomerId, agentCustomerId), eq(bookings.kind, "routed"), eq(bookings.status, "accepted"), isNull(bookings.deletedAt), inArray(sailings.serviceId, serviceIds)))
        .orderBy(desc(bookings.decidedAt))
        .limit(MONEY_BOOKINGS_MAX + 1),
      db
        .select({ id: cargo.id, serviceId: cargo.serviceId, jobNumber: shipmentTable.jobNumber, shipper: cargo.shipper, consignee: cargo.consignee, reference: cargo.reference, charges: cargo.charges, decidedAt: cargo.decidedAt })
        .from(cargo)
        .innerJoin(shipmentTable, onShipment(cargo.shipmentId))
        .where(and(eq(cargo.companyId, companyId), eq(cargo.agentCustomerId, agentCustomerId), eq(cargo.kind, "routed"), eq(cargo.status, "confirmed"), isNotNull(cargo.askedById), isNull(cargo.deletedAt), inArray(cargo.serviceId, serviceIds)))
        .orderBy(desc(cargo.decidedAt))
        .limit(MONEY_BOOKINGS_MAX + 1),
    ]);
    const rows = [...booked.map((b) => ({ ...b, source: "booking" as const })), ...asked.map((b) => ({ ...b, source: "cargo" as const }))].sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0));
    return { rows: rows.slice(0, MONEY_BOOKINGS_MAX), more: rows.length > MONEY_BOOKINGS_MAX };
  },

  /** The shipments of this service whose agent's money has not reached Invoicing: still on its way for a minute or more, or failed for good. */
  async notOnJob(serviceId: string, companyId: string): Promise<{ shipmentId: string; jobNumber: string; failed: boolean }[]> {
    const ofService = or(
      sql`EXISTS (SELECT 1 FROM ${bookings} JOIN ${sailings} ON ${sailings.id} = ${bookings.sailingId} AND ${sailings.companyId} = ${companyId} WHERE ${bookings.companyId} = ${companyId} AND ${bookings.shipmentId} = ${outbox.shipmentId} AND ${sailings.serviceId} = ${serviceId})`,
      sql`EXISTS (SELECT 1 FROM ${cargo} WHERE ${cargo.companyId} = ${companyId} AND ${cargo.shipmentId} = ${outbox.shipmentId} AND ${cargo.serviceId} = ${serviceId})`,
      sql`EXISTS (SELECT 1 FROM ${t} WHERE ${t.companyId} = ${companyId} AND ${t.shipmentId} = ${outbox.shipmentId} AND ${t.serviceId} = ${serviceId})`,
    );
    return db
      .select({ shipmentId: outbox.shipmentId, jobNumber: shipmentTable.jobNumber, failed: sql<boolean>`bool_or(${outbox.status} = 'failed')` })
      .from(outbox)
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, outbox.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .where(and(eq(outbox.companyId, companyId), eq(outbox.target, "invoicing"), or(eq(outbox.status, "failed"), and(eq(outbox.status, "pending"), sql`${outbox.createdAt} < now() - interval '1 minute'`)), sql`(${outbox.changes} ? 'agentCharges' OR ${outbox.changes} ? 'agentCost')`, ofService))
      .groupBy(outbox.shipmentId, shipmentTable.jobNumber)
      .orderBy(asc(shipmentTable.jobNumber))
      .limit(50);
  },
};

/** The charges that wait for us, for those who count them: the bell, and closing a service. */
export const waitingCharges = (companyId: string) => and(live(companyId), eq(t.status, "waiting"));
