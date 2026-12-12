import { and, asc, eq, isNull, notExists, sql } from "drizzle-orm";
import { db } from "../db/db";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import {
  coLoadingServiceTable as services,
  type CoLoadingServiceRecord,
  type NewCoLoadingServiceRecord,
} from "../schemas/coLoadingService.schema";

// Co-Loading Concept's services (lib/coLoadingService), always read within one company.
class CoLoadingServiceRepository {
  /** The company's live services, the oldest first, so a new one is the last tile. */
  async list(companyId: string): Promise<CoLoadingServiceRecord[]> {
    return db
      .select()
      .from(services)
      .where(and(eq(services.companyId, companyId), isNull(services.deletedAt)))
      .orderBy(asc(services.createdAt));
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

  /** Closes the service (by `who`) or reopens it (null); the service as it is now, null when not found. */
  async setClosed(
    id: string,
    companyId: string,
    who: { id: string; name: string } | null,
  ): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .update(services)
      .set(
        who
          ? { closedAt: new Date(), closedById: who.id, closedByName: who.name, updatedAt: new Date() }
          : { closedAt: null, closedById: null, closedByName: "", updatedAt: new Date() },
      )
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .returning();
    return row ?? null;
  }

  /** Sets the service's default box costs and its minimum earning per W/M (EUR); null clears each. The service as it is now, null when not found. */
  async setMoney(id: string, companyId: string, money: { defaultBoxCosts: { kind: string; amount: number | null; currency: string; note: string }[] | null; minEarningPerWm: number | null }, byName = ""): Promise<CoLoadingServiceRecord | null> {
    const at = new Date();
    const [row] = await db
      .update(services)
      .set({ defaultBoxCosts: money.defaultBoxCosts, minEarningPerWm: money.minEarningPerWm === null ? null : String(money.minEarningPerWm), moneyUpdatedByName: byName, moneyUpdatedAt: at, updatedAt: at })
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .returning();
    return row ?? null;
  }

  /** Sets the service's inland weight (null for none); the service as it is now, null when not found. */
  async setInlandWeight(id: string, companyId: string, inlandWeightKg: number | null): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .update(services)
      .set({ inlandWeightKg, updatedAt: new Date() })
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .returning();
    return row ?? null;
  }

  /** Sets the service's days at sea and days to the hub (Owl Council 2, S7). */
  async setTransit(id: string, companyId: string, transitDays: number | null, hubDays: number | null): Promise<CoLoadingServiceRecord | null> {
    const [row] = await db
      .update(services)
      .set({ transitDays, hubDays, updatedAt: new Date() })
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt)))
      .returning();
    return row ?? null;
  }

  /**
   * Changes what a service is called and runs (lib checkServiceInput); the service as it is now, null when not found.
   * `withoutSailings`: written only while the service has no live sailing, in the same statement - null when it has one
   * (lib serviceEditProblem). A unique index may refuse it (name, open lane).
   */
  async update(
    id: string,
    companyId: string,
    values: Pick<NewCoLoadingServiceRecord, "name" | "serviceName" | "frequency" | "direction" | "mode" | "origin" | "destination" | "note">,
    { withoutSailings = false }: { withoutSailings?: boolean } = {},
  ): Promise<CoLoadingServiceRecord | null> {
    const noSailing = notExists(
      db
        .select({ one: sql`1` })
        .from(sailings)
        .where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, id), isNull(sailings.deletedAt))),
    );
    const [row] = await db
      .update(services)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt), withoutSailings ? noSailing : undefined))
      .returning();
    return row ?? null;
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
