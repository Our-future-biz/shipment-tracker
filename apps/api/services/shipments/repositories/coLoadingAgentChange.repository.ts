import { and, asc, count, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import type { ChangedCargo } from "../interfaces/interfaces";
import { chargesChanged, type ChangeKind, type ChangeSource } from "../lib/coLoadingAgentChange";
import { logged } from "../lib/coLoadingAgentCharge";
import { coLoadingAgentBookingTable as bookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingAgentCargoTable as cargo } from "../schemas/coLoadingAgentCargo.schema";
import { coLoadingAgentChargeTable as charges } from "../schemas/coLoadingAgentCharge.schema";
import { coLoadingAgentChangeTable as changes, type CoLoadingAgentChangeRecord } from "../schemas/coLoadingAgentChange.schema";
import { coLoadingBoxProposalTable as proposals } from "../schemas/coLoadingBoxProposal.schema";
import { shipmentTable } from "../schemas/shipment.schema";

type By = { id: string; name: string };
export type ListedChange = CoLoadingAgentChangeRecord & { jobNumber: string; shipper: string; consignee: string };

const live = (companyId: string) => and(eq(changes.companyId, companyId), isNull(changes.deletedAt));
const onShipment = (companyId: string) => and(eq(shipmentTable.id, changes.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt));
const LISTED = { change: changes, jobNumber: sql<string>`COALESCE(${shipmentTable.jobNumber}, '')`, shipper: sql<string>`COALESCE(${shipmentTable.shipper}, '')`, consignee: sql<string>`COALESCE(${shipmentTable.consignee}, '')` };
const listed = ({ change, ...of }: { change: CoLoadingAgentChangeRecord; jobNumber: string; shipper: string; consignee: string }): ListedChange => ({ ...change, ...of });

/** How many requests this account made since `since` - bookings, changes, charges and proposed boxes, withdrawn ones too. Its requests take turns from here to the end of the transaction, so that the daily limit holds. */
export async function requestsSince(tx: Tx, userId: string, companyId: string, since: Date): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-day:${companyId}:${userId}`}))`);
  const [booked] = await tx.select({ n: count() }).from(bookings).where(and(eq(bookings.companyId, companyId), eq(bookings.createdById, userId), gte(bookings.createdAt, since)));
  const [asked] = await tx.select({ n: count() }).from(cargo).where(and(eq(cargo.companyId, companyId), eq(cargo.askedById, userId), gte(cargo.createdAt, since)));
  const [proposed] = await tx.select({ n: count() }).from(proposals).where(and(eq(proposals.companyId, companyId), eq(proposals.proposedById, userId), gte(proposals.createdAt, since)));
  const [changed] = await tx.select({ n: count() }).from(changes).where(and(eq(changes.companyId, companyId), eq(changes.askedById, userId), gte(changes.createdAt, since)));
  const [charged] = await tx.select({ n: count() }).from(charges).where(and(eq(charges.companyId, companyId), eq(charges.askedById, userId), gte(charges.createdAt, since)));
  return (charged?.n ?? 0) + (booked?.n ?? 0) + (asked?.n ?? 0) + (proposed?.n ?? 0) + (changed?.n ?? 0);
}

// What handling agents ask to change on bookings we accepted (schemas/coLoadingAgentChange), always read within one company.
class CoLoadingAgentChangeRepository {
  /** Asks for a change. "waiting": one waits for this shipment already. `judge` gets the account's requests since `since` and throws to refuse. */
  async ask(
    values: { serviceId: string; agentCustomerId: string; source: ChangeSource; sourceId: string; shipmentId: string; kind: ChangeKind; was: ChangedCargo; asked: ChangedCargo | null; note: string },
    companyId: string,
    by: By,
    since: Date,
    judge: (requests: number) => void,
  ): Promise<string | "waiting"> {
    return db.transaction(async (tx) => {
      judge(await requestsSince(tx, by.id, companyId, since));
      const [row] = await tx.insert(changes).values({ companyId, ...values, askedById: by.id, askedByName: by.name }).onConflictDoNothing().returning({ id: changes.id });
      return row?.id ?? "waiting";
    });
  }

  async get(id: string, companyId: string): Promise<CoLoadingAgentChangeRecord | null> {
    const [row] = await db.select().from(changes).where(and(live(companyId), eq(changes.id, id))).limit(1);
    return row ?? null;
  }

  async waitingOf(shipmentId: string, companyId: string): Promise<CoLoadingAgentChangeRecord | null> {
    const [row] = await db.select().from(changes).where(and(live(companyId), eq(changes.shipmentId, shipmentId), eq(changes.status, "waiting"))).limit(1);
    return row ?? null;
  }

  /** What this agent asked: what waits, and what we answered since `answeredSince`, the newest first. */
  async ofAgent(agentCustomerId: string, companyId: string, answeredSince: Date): Promise<ListedChange[]> {
    const rows = await db
      .select(LISTED)
      .from(changes)
      .leftJoin(shipmentTable, onShipment(companyId))
      .where(and(live(companyId), eq(changes.agentCustomerId, agentCustomerId), or(eq(changes.status, "waiting"), and(sql`${changes.status} IN ('accepted', 'refused')`, gte(changes.decidedAt, answeredSince)))))
      .orderBy(sql`CASE WHEN ${changes.status} = 'waiting' THEN 0 ELSE 1 END`, desc(changes.createdAt), desc(changes.id))
      .limit(200);
    return rows.map(listed);
  }

  /** What waits for our answer on a service, the oldest first. */
  async waitingOn(serviceId: string, companyId: string): Promise<ListedChange[]> {
    const rows = await db
      .select(LISTED)
      .from(changes)
      .leftJoin(shipmentTable, onShipment(companyId))
      .where(and(live(companyId), eq(changes.serviceId, serviceId), eq(changes.status, "waiting")))
      .orderBy(asc(changes.createdAt), asc(changes.id))
      .limit(200);
    return rows.map(listed);
  }

  /** Of these bookings, by id, the kind each was sent as. One removed since is left out. */
  async kindsOf(of: Pick<CoLoadingAgentChangeRecord, "source" | "sourceId">[], companyId: string): Promise<Map<string, string | null>> {
    const read = (table: typeof bookings | typeof cargo, source: ChangeSource) => {
      const ids = of.filter((o) => o.source === source).map((o) => o.sourceId);
      return ids.length === 0 ? [] : db.select({ id: table.id, kind: table.kind }).from(table).where(and(eq(table.companyId, companyId), inArray(table.id, ids), isNull(table.deletedAt)));
    };
    const rows = (await Promise.all([read(bookings, "booking"), read(cargo, "cargo")])).flat();
    return new Map(rows.map((r) => [r.id, r.kind]));
  }

  /** Settles a change that waits and is as the page showed it (`expected`, its updatedAt), in the caller's transaction when given; false when it is not. */
  async settle(id: string, companyId: string, expected: string, set: { status: "accepted" } | { status: "refused"; refusedReason: string } | { status: "withdrawn" }, by: By, on: Pick<Tx, "update" | "select"> = db): Promise<boolean> {
    const at = new Date();
    const decided = set.status === "withdrawn" ? {} : { decidedById: by.id, decidedByName: by.name, decidedAt: at };
    const rows = await on
      .update(changes)
      .set({ ...set, ...decided, updatedAt: at })
      .where(and(live(companyId), eq(changes.id, id), eq(changes.status, "waiting"), sql`date_trunc('milliseconds', ${changes.updatedAt}) = ${expected}::timestamptz`))
      .returning({ id: changes.id });
    return rows.length > 0;
  }

  /** The booking as it is agreed now. Its packages are kept beside what else the agent said of it. */
  async writeToSource(tx: Tx, change: Pick<CoLoadingAgentChangeRecord, "source" | "sourceId" | "companyId" | "was" | "askedByName">, asked: ChangedCargo): Promise<void> {
    const table = change.source === "booking" ? bookings : cargo;
    const packages = JSON.stringify({ packages: asked.packages });
    const blank = JSON.stringify({ incoterm: "", readyOn: null, shipperContact: "", notifyParty: "", orderNumbers: "", remark: "" });
    await tx
      .update(table)
      .set({ colli: asked.colli, weightKg: String(asked.weightKg), volumeCbm: String(asked.volumeCbm), charges: asked.charges, chargesLog: sql`${table.chargesLog} || ${JSON.stringify(logged(change.was.charges, asked.charges, { name: change.askedByName, agent: true }, chargesChanged(change.was.charges, asked.charges)))}::jsonb`, more: sql`COALESCE(${table.more}, ${blank}::jsonb) || ${packages}::jsonb`, updatedAt: new Date() })
      .where(and(eq(table.id, change.sourceId), eq(table.companyId, change.companyId)));
  }
}

export const coLoadingAgentChangeRepository = new CoLoadingAgentChangeRepository();
