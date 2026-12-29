import { and, asc, eq, isNull, notExists, sql, type SQL } from "drizzle-orm";
import { db } from "../db/db";
import { ChangedMeanwhile, moneyDiffers, serviceDiffers, transitDiffers, type MoneyShown, type TransitShown } from "../lib/coLoadingMeanwhile";
import type { CoLoadingServiceInput } from "../lib/coLoadingService";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import {
  coLoadingServiceTable as services,
  type CoLoadingServiceRecord,
  type NewCoLoadingServiceRecord,
} from "../schemas/coLoadingService.schema";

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

  /**
   * Writes some of a service's fields; the service as it is now, null when not found (or `only` does not hold). The
   * row is locked first: when `differs` says it is no longer what the dialog showed, ChangedMeanwhile is thrown and
   * nothing is written, so of two saves at one moment the second sees the first.
   */
  private async write(
    id: string,
    companyId: string,
    set: Partial<NewCoLoadingServiceRecord>,
    differs: (now: CoLoadingServiceRecord) => boolean,
    { byOf = () => "", only }: { byOf?: (now: CoLoadingServiceRecord) => string; only?: SQL } = {},
  ): Promise<CoLoadingServiceRecord | null> {
    return db.transaction(async (tx) => {
      const live = and(eq(services.id, id), eq(services.companyId, companyId), isNull(services.deletedAt));
      const [now] = await tx.select().from(services).where(live).for("update");
      if (!now) return null;
      if (differs(now)) throw new ChangedMeanwhile(byOf(now));
      const [row] = await tx.update(services).set({ updatedAt: new Date(), ...set }).where(and(live, only)).returning();
      return row ?? null;
    });
  }

  /** Sets the service's default box costs and its minimum earning per W/M (EUR); null clears each. The service as it is now, null when not found. */
  async setMoney(id: string, companyId: string, money: { defaultBoxCosts: { kind: string; amount: number | null; currency: string; note: string }[] | null; minEarningPerWm: number | null }, byName = "", expected?: MoneyShown): Promise<CoLoadingServiceRecord | null> {
    const at = new Date();
    return this.write(
      id,
      companyId,
      { defaultBoxCosts: money.defaultBoxCosts, minEarningPerWm: money.minEarningPerWm === null ? null : String(money.minEarningPerWm), moneyUpdatedByName: byName, moneyUpdatedAt: at, updatedAt: at },
      (now) => !!expected && moneyDiffers(now, expected),
      { byOf: (now) => now.moneyUpdatedByName },
    );
  }

  /** Sets the service's inland weight (null for none); the service as it is now, null when not found. */
  async setInlandWeight(id: string, companyId: string, inlandWeightKg: number | null, expected?: number | null): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { inlandWeightKg }, (now) => expected !== undefined && now.inlandWeightKg !== expected);
  }

  /** Sets the service's days at sea and days to the hub (Owl Council 2, S7). */
  async setTransit(id: string, companyId: string, transitDays: number | null, hubDays: number | null, expected?: TransitShown): Promise<CoLoadingServiceRecord | null> {
    return this.write(id, companyId, { transitDays, hubDays }, (now) => !!expected && transitDiffers(now, expected));
  }

  /**
   * Changes what a service is called and runs (lib checkServiceInput); the service as it is now, null when not found.
   * `withoutSailings`: written only while the service has no live sailing, in the same statement - null when it has one
   * (lib serviceEditProblem). `expected`: the service as the form showed it (write). A unique index may refuse it (name, open lane).
   */
  async update(
    id: string,
    companyId: string,
    values: Pick<NewCoLoadingServiceRecord, "name" | "serviceName" | "frequency" | "direction" | "mode" | "origin" | "destination" | "note">,
    { withoutSailings = false, expected }: { withoutSailings?: boolean; expected?: CoLoadingServiceInput } = {},
  ): Promise<CoLoadingServiceRecord | null> {
    const noSailing = notExists(
      db
        .select({ one: sql`1` })
        .from(sailings)
        .where(and(eq(sailings.companyId, companyId), eq(sailings.serviceId, id), isNull(sailings.deletedAt))),
    );
    return this.write(id, companyId, values, (now) => !!expected && serviceDiffers(now, expected), { only: withoutSailings ? noSailing : undefined });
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
