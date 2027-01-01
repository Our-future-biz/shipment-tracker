import { and, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { MailState } from "../lib/coLoadingAgentMail";
import { NOT_IN_BELL, type ActKind } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentActTable as acts, type CoLoadingAgentActRecord } from "../schemas/coLoadingAgentAct.schema";
import { coLoadingAgentCargoTable as cargo } from "../schemas/coLoadingAgentCargo.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services } from "../schemas/coLoadingService.schema";
import { shipmentTable } from "../schemas/shipment.schema";

/** A line to keep: whose act, about what, in the words of either side. */
export interface NewAct {
  companyId: string;
  serviceId: string;
  sailingId: string | null;
  toSailingId?: string | null;
  agentCustomerId: string;
  side: "agent" | "ours";
  did: ActKind;
  text: string;
  agentText: string;
  shipmentIds: string[];
  /** How it goes to the agent by e-mail; left out, not at all. */
  mail?: MailState;
  byId: string;
  byName: string;
}

/** Who reads the bell. `unheard`: services whose every named coordinator has left the company, so that they go to the managers as those with none. */
export interface Hearer {
  userId: string;
  manager: boolean;
  unheard: readonly string[];
}

/**
 * Whether this person hears of a service's handling agent (Council Outlay 18, D7): its coordinators do. With none named, the
 * managers do, and whoever `made` says. For a query that joins the service.
 */
export function hearsService({ userId, manager, unheard }: Hearer, made: SQL | undefined): SQL {
  const none = or(sql`${services.coordinatorIds} = '[]'::jsonb`, unheard.length > 0 ? inArray(services.id, [...unheard]) : undefined);
  return or(sql`${services.coordinatorIds} ? ${userId}`, manager ? none : and(none, made))!;
}

/** The shipment's person in charge, or who covers for them. */
export const inCharge = (userId: string): SQL => or(eq(shipmentTable.personInChargeUserId, userId), eq(shipmentTable.holidayCoverUserId, userId))!;

const sailingName = { vessel: sql<string>`COALESCE(${sailings.vessel}, '')`, voyage: sql<string>`COALESCE(${sailings.voyage}, '')` };
const onSailing = (companyId: string) => and(eq(sailings.id, acts.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
const onService = (companyId: string) => and(eq(services.id, acts.serviceId), eq(services.companyId, companyId), isNull(services.deletedAt));

// The record between us and a handling agent (schemas/coLoadingAgentAct), always read within one company: added to, never changed.
class CoLoadingAgentRecordRepository {
  async add(act: NewAct, on: Pick<Tx, "insert"> = db): Promise<void> {
    await on.insert(acts).values({ ...act, at: new Date() });
  }

  /** Whether our managers were told since `since` that this account reached its daily limit. */
  async limitToldSince(companyId: string, userId: string, since: Date): Promise<boolean> {
    const [row] = await db.select({ id: acts.id }).from(acts).where(and(eq(acts.companyId, companyId), eq(acts.did, "limit"), eq(acts.byId, userId), gte(acts.at, since))).limit(1);
    return row !== undefined;
  }

  /** Those of these shipments that name the agent, by id: what is done to any other is not the agent's to know. */
  async ofAgent(shipmentIds: string[], agentCustomerId: string, companyId: string): Promise<{ id: string; jobNumber: string }[]> {
    if (shipmentIds.length === 0) return [];
    return db
      .select({ id: shipmentTable.id, jobNumber: shipmentTable.jobNumber })
      .from(shipmentTable)
      .where(and(eq(shipmentTable.companyId, companyId), inArray(shipmentTable.id, shipmentIds), eq(shipmentTable.agentId, agentCustomerId), isNull(shipmentTable.deletedAt)))
      .orderBy(shipmentTable.jobNumber);
  }

  /** What agents did since `since` that this person has to hear of and has not taken off the bell: on a service they hear, or with a shipment they have in charge or cover. */
  async bellFor(companyId: string, hearer: Hearer, since: Date) {
    const { userId } = hearer;
    const confirmed = sql`EXISTS (SELECT 1 FROM ${cargo} WHERE ${cargo.companyId} = ${companyId} AND ${cargo.decidedById} = ${userId} AND ${cargo.deletedAt} IS NULL AND ${acts.shipmentIds} ? ${cargo.shipmentId}::text)`;
    const made = or(eq(sailings.createdById, userId), eq(services.createdById, userId), confirmed);
    const theirShipment = sql`EXISTS (SELECT 1 FROM ${shipmentTable} WHERE ${shipmentTable.id} IN (SELECT jsonb_array_elements_text(${acts.shipmentIds})::uuid) AND ${shipmentTable.companyId} = ${companyId} AND ${shipmentTable.deletedAt} IS NULL AND ${inCharge(userId)})`;
    return db
      .select({ id: acts.id, serviceId: acts.serviceId, sailingId: sailings.id, service: services.name, ...sailingName, text: acts.text, dangerous: acts.dangerous, byName: acts.byName, at: acts.at })
      .from(acts)
      .innerJoin(services, onService(companyId))
      .leftJoin(sailings, onSailing(companyId))
      .where(
        and(
          eq(acts.companyId, companyId),
          eq(acts.side, "agent"),
          notInArray(acts.did, [...NOT_IN_BELL]),
          gte(acts.at, since),
          // Of a sailing removed since there is nothing to open.
          or(isNull(acts.sailingId), sql`${sailings.id} IS NOT NULL`),
          sql`NOT (${acts.seenBy} ? ${userId})`,
          // An account at its daily limit is every manager's to know, whoever coordinates the service.
          or(hearsService(hearer, made), theirShipment, hearer.manager ? eq(acts.did, "limit") : undefined),
        ),
      )
      .orderBy(desc(acts.at))
      .limit(50);
  }

  /** What we did since `since` that this agent is told, on the services it has now, and `userId` has not taken off its news; null for all of it. */
  async newsOf(serviceIds: string[], agentCustomerId: string, companyId: string, userId: string | null, since: Date) {
    if (serviceIds.length === 0) return [];
    return db
      .select({ id: acts.id, serviceId: acts.serviceId, sailingId: sailings.id, service: services.name, ...sailingName, did: acts.did, shipmentIds: acts.shipmentIds, text: acts.text, agentText: acts.agentText, at: acts.at })
      .from(acts)
      .innerJoin(services, onService(companyId))
      .leftJoin(sailings, onSailing(companyId))
      .where(and(eq(acts.companyId, companyId), eq(acts.agentCustomerId, agentCustomerId), eq(acts.side, "ours"), ne(acts.agentText, ""), inArray(acts.serviceId, serviceIds), gte(acts.at, since), userId ? sql`NOT (${acts.seenBy} ? ${userId})` : undefined))
      .orderBy(desc(acts.at))
      .limit(100);
  }

  /** Takes lines off this person's bell, or off an agent's news: `side` and `agentCustomerId` say whose lines they may be. */
  async seen(ids: string[], companyId: string, userId: string, of: { side: "agent" } | { side: "ours"; agentCustomerId: string }): Promise<void> {
    if (ids.length === 0) return;
    await db
      .update(acts)
      .set({ seenBy: sql`${acts.seenBy} || to_jsonb(${userId}::text)` })
      .where(and(eq(acts.companyId, companyId), inArray(acts.id, ids), eq(acts.side, of.side), of.side === "ours" ? eq(acts.agentCustomerId, of.agentCustomerId) : undefined, sql`NOT (${acts.seenBy} ? ${userId})`));
  }

  /**
   * The record of one sailing, the latest first: what was done on it, what came to it from another, and what was said of the
   * shipments in it while they were in no box. `agentCustomerId`: only what this agent did or was told; null for our people.
   */
  async ofSailing(sailingId: string, companyId: string, agentCustomerId: string | null): Promise<CoLoadingAgentActRecord[]> {
    const aboard = sql`${acts.shipmentIds} ?| ARRAY(SELECT ${links.shipmentId}::text FROM ${links} WHERE ${links.companyId} = ${companyId} AND ${links.sailingId} = ${sailingId} AND ${links.deletedAt} IS NULL)`;
    return db
      .select()
      .from(acts)
      .where(and(eq(acts.companyId, companyId), or(eq(acts.sailingId, sailingId), eq(acts.toSailingId, sailingId), and(isNull(acts.sailingId), aboard)), agentCustomerId ? and(eq(acts.agentCustomerId, agentCustomerId), ne(acts.agentText, "")) : undefined))
      .orderBy(desc(acts.at))
      .limit(500);
  }

  /** The services with coordinators named, and who they are. */
  async coordinated(companyId: string): Promise<{ id: string; coordinatorIds: string[] }[]> {
    return db
      .select({ id: services.id, coordinatorIds: services.coordinatorIds })
      .from(services)
      .where(and(eq(services.companyId, companyId), isNull(services.deletedAt), sql`${services.coordinatorIds} <> '[]'::jsonb`));
  }
}

export const coLoadingAgentRecordRepository = new CoLoadingAgentRecordRepository();
