import { and, desc, eq, gte, sql } from "drizzle-orm";
import { businessDay } from "../../../lib/businessDate";
import { db } from "../db/db";
import { truckingRateGapTable, type TruckingRateGapRecord } from "../schemas/rateGap.schema";
import { truckingRateGapDayTable } from "../schemas/rateGapDay.schema";
import type { RateGapInput } from "../lib/rateGaps";

const g = truckingRateGapTable;
const d = truckingRateGapDayTable;

/** How often a gap was asked for lately (askedSince). */
export interface GapAsked {
  scope: TruckingRateGapRecord["scope"];
  serviceLevel: string;
  postcode: string;
  times: number;
  /** The last day it was asked for */
  lastDay: string;
}

// Coverage gaps: one row per (company, side, scope, service level, postcode, reason), counted.
class RateGapRepository {
  /** Adds one to each gap (a new gap gets a row), in all and on its Prague day. `gaps` must not repeat a key (lib/rateGaps.ts gapsOf). */
  async record(companyId: string, gaps: RateGapInput[], at = new Date()): Promise<void> {
    if (!gaps.length) return;
    const day = businessDay(at);
    await db.transaction(async (tx) => {
      const ids = await tx
        .insert(g)
        .values(gaps.map((x) => ({ companyId, side: x.side, scope: x.scope, serviceLevel: x.serviceLevel ?? "", postcode: x.postcode, reason: x.reason, firstAt: at, lastAt: at })))
        .onConflictDoUpdate({
          target: [g.companyId, g.side, g.scope, g.serviceLevel, g.postcode, g.reason],
          set: { count: sql`${g.count} + 1`, lastAt: at },
        })
        .returning({ id: g.id });
      await tx
        .insert(d)
        .values(ids.map(({ id }) => ({ gapId: id, companyId, day })))
        .onConflictDoUpdate({ target: [d.gapId, d.day], set: { count: sql`${d.count} + 1` } });
    });
  }

  /** The lanes no haulier prices that were asked for at least `times` times since `day`, the most asked for first. */
  async askedSince(companyId: string, day: string, times: number): Promise<GapAsked[]> {
    const n = sql<number>`sum(${d.count})::int`;
    return db
      .select({ scope: g.scope, serviceLevel: g.serviceLevel, postcode: g.postcode, times: n, lastDay: sql<string>`max(${d.day})::text` })
      .from(d)
      .innerJoin(g, eq(g.id, d.gapId))
      .where(and(eq(d.companyId, companyId), eq(g.companyId, companyId), eq(g.side, "BUY"), gte(d.day, day)))
      .groupBy(g.id)
      .having(gte(n, times))
      .orderBy(desc(n), g.postcode);
  }

  /** Gaps last asked for on a Prague day from `from` to `to` (both included), the most asked for first. */
  async lastIn(companyId: string, from: string, to: string, limit: number): Promise<TruckingRateGapRecord[]> {
    return db
      .select()
      .from(g)
      .where(
        and(
          eq(g.companyId, companyId),
          sql`${g.lastAt} >= ((${from}::date)::timestamp AT TIME ZONE 'Europe/Prague')`,
          sql`${g.lastAt} < (((${to}::date) + 1)::timestamp AT TIME ZONE 'Europe/Prague')`,
        ),
      )
      .orderBy(desc(g.count), desc(g.lastAt))
      .limit(limit);
  }
}

export const rateGapRepository = new RateGapRepository();
