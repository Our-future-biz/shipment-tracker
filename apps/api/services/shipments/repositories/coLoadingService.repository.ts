import { and, asc, count, eq, isNull, notExists, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { AGENT_MANIFEST_KIND, changesBetween, COORDINATORS_KIND, HANDLING_AGENT_KIND, MONEY_KIND, SERVICE_KINDS, type ChangedBy, type KeptChange } from "../lib/coLoadingChange";
import { ChangedMeanwhile, moneyDiffers, serviceDiffers, transitDiffers, type MoneyShown, type TransitShown } from "../lib/coLoadingMeanwhile";
import type { CoLoadingServiceInput } from "../lib/coLoadingService";
import { agentRunsBoxes } from "../lib/coLoadingAgentQueue";
import { queueWaiting, stillWithAgent } from "./coLoadingAgentQueue.repository";
import { coLoadingAgentBookingTable as agentBookings } from "../schemas/coLoadingAgentBooking.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingChangeRepository } from "./coLoadingChange.repository";
import {
  coLoadingServiceTable as services,
  type CoLoadingServiceRecord,
  type NewCoLoadingServiceRecord,
} from "../schemas/coLoadingService.schema";

/** A write no person is named for. */
const NOBODY: ChangedBy = { id: null, name: "" };

/** Sees how many bookings wait on the service's sailings and throws to refuse: nothing is written then. */
type WaitingJudge = (waitingBookings: number) => void;

/**
 * How many agents' bookings wait on the service's live sailings - of this agent, when one is given. Read once the service
 * is locked: a new booking holds the service too (coLoadingAgentBooking.repository create), so none comes in after it.
 */
async function bookingsWaiting(tx: Tx, serviceId: string, companyId: string, agentCustomerId?: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(agentBookings)
    .innerJoin(sailings, and(eq(sailings.id, agentBookings.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
    .where(and(eq(agentBookings.companyId, companyId), eq(sailings.serviceId, serviceId), eq(agentBookings.status, "waiting"), isNull(agentBookings.deletedAt), agentCustomerId ? eq(agentBookings.agentCustomerId, agentCustomerId) : undefined));
  // Off any sailing, on an import service: cargo the agent asks to book, and boxes it proposes.
  return (row?.n ?? 0) + (await queueWaiting(tx, serviceId, companyId, agentCustomerId));
}

// Co-Loading's services (lib/coLoadingService), always read within one company.
class CoLoadingServiceRepository {
  /** The company's live services, the oldest first, so a new one is the last tile. */
  async list(companyId: string): Promise<CoLoadingServiceRecord[]> {
    return db
      .select()
      .from(services)
      .where(and(eq(services.companyId, companyId), isNull(services.deletedAt)))
      .orderBy(asc(services.createdAt));
  }

  /** How much of its handling agent waits for us on the service: what closing it, or another agent on it, is refused for. */
  waitingOn(id: string, companyId: string): Promise<number> {
    return db.transaction((tx) => bookingsWaiting(tx, id, companyId));
  }

  async get(id: string, companyId: string): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .select()
      .from(services)
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** The company's live service of this name, whatever the case: the one a new name clashes with. */
  async byName(name: string, companyId: string): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .select()
      .from(services)
      .where(and(eq(services.companyId, companyId), isNull(services.deletedAt), sql`lower(${services.name}) = lower(${name})`))
      .limit(1);
    return row ?? null;
  }

  /**
   * Closes the service or reopens it, and keeps who did in its history: reopening clears who closed it from the row.
   * The service as it is now, null when not found. One that stands so already keeps who closed it first.
   * `judge`: asked before it is closed.
   */
  async setClosed(id: string, companyId: string, closed: boolean, by: ChangedBy, judge?: WaitingJudge): Promise<CoLoadingServiceRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt));
      const [now] = await tx.select().from(services).where(live).for("update");
      if (!now || (now.closedAt !== null) === closed) return now ?? null;
      if (closed && judge) judge(await bookingsWaiting(tx, id, companyId));
      const at = new Date();
      const [row] = await tx
        .update(services)
        .set(closed ? { closedAt: at, closedById: by.id, closedByName: by.name, updatedAt: at } : { closedAt: null, closedById: null, closedByName: "", updatedAt: at })
        .where(live)
        .returning();
      await coLoadingChangeRepository.record(tx, companyId, id, [{ kind: closed ? "closed" : "reopened", oldValue: "", newValue: "" }], by);
      return row ?? null;
    });
  }

  /**
   * Writes some of a service's fields; the service as it is now, null when not found (or `only` does not hold). The
   * row is locked first: when `differs` says it is no longer what the dialog showed, ChangedMeanwhile is thrown and
   * nothing is written, so of two saves at one moment the second sees the first. What `changed` names is kept in
   * the service's history with the write, by whom. `check` reads what else the write rests on under the lock, and throws to refuse.
   */
  private async write(
    id: string,
    companyId: string,
    set: Partial<NewCoLoadingServiceRecord>,
    differs: (now: CoLoadingServiceRecord) => boolean,
    by: ChangedBy,
    changed: (now: CoLoadingServiceRecord) => KeptChange[],
    { byOf = () => "", only, check }: { byOf?: (now: CoLoadingServiceRecord) => string; only?: SQL; check?: (tx: Tx, now: CoLoadingServiceRecord) => Promise<void> } = {},
  ): Promise<CoLoadingServiceRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt));
      const [now] = await tx.select().from(services).where(live).for("update");
      if (!now) return null;
      if (differs(now)) throw new ChangedMeanwhile(byOf(now));
      await check?.(tx, now);
      const [row] = await tx.update(services).set({ updatedAt: new Date(), ...set }).where(and(live, only)).returning();
      if (row) await coLoadingChangeRepository.record(tx, companyId, id, changed(now), by);
      return row ?? null;
    });
  }

  /** Sets the service's default box costs and its minimum earning per W/M (EUR); null clears each. The service as it is now, null when not found. */
  async setMoney(id: string, companyId: string, money: { defaultBoxCosts: { kind: string; amount: number | null; currency: string; note: string }[] | null; minEarningPerWm: number | null }, by: ChangedBy = NOBODY, expected?: MoneyShown): Promise<CoLoadingServiceRecord | null> {
    const at = new Date();
    return this.write(
      id,
      companyId,
      { defaultBoxCosts: money.defaultBoxCosts, minEarningPerWm: money.minEarningPerWm === null ? null : String(money.minEarningPerWm), moneyUpdatedByName: by.name, moneyUpdatedAt: at, updatedAt: at },
      (now) => !!expected && moneyDiffers(now, expected),
      by,
      // Its figures are managers' and stay out of the history: that they changed is kept.
      (now) => (moneyDiffers(now, money as MoneyShown) ? [{ kind: MONEY_KIND, oldValue: "", newValue: "" }] : []),
      { byOf: (now) => now.moneyUpdatedByName },
    );
  }

  /** Sets the service's inland weight (null for none); the service as it is now, null when not found. */
  async setInlandWeight(id: string, companyId: string, inlandWeightKg: number | null, expected?: number | null, by: ChangedBy = NOBODY): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { inlandWeightKg }, (now) => expected !== undefined && now.inlandWeightKg !== expected, by, (now) => changesBetween(now, { inlandWeightKg }, { inlandWeightKg: "inland_weight" }));
  }

  /** Sets where customers bring their cargo for the service, "" for nothing said (Council Outlay 19, S4). */
  async setDeliverTo(id: string, companyId: string, deliverTo: string, expected?: string, by: ChangedBy = NOBODY): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { deliverTo }, (now) => expected !== undefined && now.deliverTo !== expected, by, (now) => changesBetween(now, { deliverTo }, { deliverTo: "deliver_to" }));
  }

  /** Sets the service's days at sea and days to the hub (Owl Council 2, S7). */
  async setTransit(id: string, companyId: string, transitDays: number | null, hubDays: number | null, expected?: TransitShown, by: ChangedBy = NOBODY): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { transitDays, hubDays }, (now) => !!expected && transitDiffers(now, expected), by, (now) => changesBetween(now, { transitDays, hubDays }, { transitDays: "transit_days", hubDays: "hub_days" }));
  }

  /**
   * Sets the service's handling agent (null for none). `nameOf`: what each company is called now, for the history.
   * `judge`: asked when another agent takes over, with how many bookings of the one it had wait.
   */
  async setHandlingAgent(id: string, companyId: string, handlingAgentId: string | null, nameOf: (customerId: string | null) => string, expected?: string | null, by: ChangedBy = NOBODY, judge?: WaitingJudge, judgeCargo?: (jobs: string[]) => void): Promise<CoLoadingServiceRecord | null> {
    return this.write(
      id,
      companyId,
      { handlingAgentId },
      (now) => expected !== undefined && now.handlingAgentId !== expected,
      by,
      (now) => (now.handlingAgentId === handlingAgentId ? [] : [{ kind: HANDLING_AGENT_KIND, oldValue: nameOf(now.handlingAgentId), newValue: nameOf(handlingAgentId) }]),
      {
        check: async (tx, now) => {
          if (!now.handlingAgentId || now.handlingAgentId === handlingAgentId) return;
          if (judge) judge(await bookingsWaiting(tx, id, companyId, now.handlingAgentId));
          // Only on an import service is cargo with the agent: on an export one it books onto our boxes.
          if (judgeCargo && agentRunsBoxes(now)) judgeCargo(await stillWithAgent(tx, id, companyId, now.handlingAgentId));
        },
      },
    );
  }

  /** Sets whether the service's agent sees the whole box by name (schemas/coLoadingService agentManifest). */
  async setAgentManifest(id: string, companyId: string, agentManifest: boolean, expected?: boolean, by: ChangedBy = NOBODY): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { agentManifest }, (now) => expected !== undefined && now.agentManifest !== expected, by, (now) => changesBetween(now, { agentManifest }, { agentManifest: AGENT_MANIFEST_KIND }));
  }

  /** Names who hears of the handling agent, in the order given. `nameOf`: what each is called now, for the history. */
  async setCoordinators(id: string, companyId: string, coordinatorIds: string[], nameOf: (ids: readonly string[]) => string, expected?: string[], by: ChangedBy = NOBODY): Promise<CoLoadingServiceRecord | null> {
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
    return this.write(id, companyId, { coordinatorIds }, (now) => expected !== undefined && !same(now.coordinatorIds, expected), by, (now) =>
      same(now.coordinatorIds, coordinatorIds) ? [] : [{ kind: COORDINATORS_KIND, oldValue: nameOf(now.coordinatorIds), newValue: nameOf(coordinatorIds) }],
    );
  }

  /**
   * Changes what a service is called and runs (lib checkServiceInput); the service as it is now, null when not found.
   * `withoutSailings`: written only while the service has no live sailing, in the same statement - null when it has one
   * (lib serviceEditProblem). `expected`: the service as the form showed it (write). A unique index may refuse it (name, open lane).
   * `judge`: asked when its direction changes, with how much its handling agent waits for: only an import service has a queue to answer it in.
   */
  async update(
    id: string,
    companyId: string,
    values: Pick<NewCoLoadingServiceRecord, "name" | "serviceName" | "frequency" | "direction" | "mode" | "origin" | "destination" | "note">,
    { withoutSailings = false, expected, by = NOBODY, judge }: { withoutSailings?: boolean; expected?: CoLoadingServiceInput; by?: ChangedBy; judge?: WaitingJudge } = {},
  ): Promise<CoLoadingServiceRecord | null> {
    const noSailing = notExists(
      db
        .select({ one: sql`1` })
        .from(sailings)
        .where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, id), isNull(sailings.deletedAt))),
    );
    return this.write(id, companyId, values, (now) => !!expected && serviceDiffers(now, expected), by, (now) => changesBetween(now, values, SERVICE_KINDS), {
      only: withoutSailings ? noSailing : undefined,
      check: async (tx, now) => {
        if (judge && now.direction !== values.direction) judge(await bookingsWaiting(tx, id, companyId));
      },
    });
  }

  /** The new service; null when the company has a live one of that name already (any case). */
  async create(values: NewCoLoadingServiceRecord): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .insert(services)
      .values(values)
      // The unique indexes besides the id: the live name per company (co_loading_service_name_unique) and one open
      // service per lane (co_loading_service_one_open_lane, Test Council S1-13). The service tells which one stopped it.
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }
}

export const coLoadingServiceRepository = new CoLoadingServiceRepository();
