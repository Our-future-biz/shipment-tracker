import { and, desc, eq, sql } from "drizzle-orm";
import { businessDay } from "../../../lib/businessDate";
import { db } from "../db/db";
import { truckingRateGapTable, type TruckingRateGapRecord } from "../schemas/rateGap.schema";
import { truckingRateGapDayTable } from "../schemas/rateGapDay.schema";
import { truckingRateGapQuoteTable } from "../schemas/rateGapQuote.schema";
import type { RateGapInput } from "../lib/rateGaps";

const g = truckingRateGapTable;
const d = truckingRateGapDayTable;
const q = truckingRateGapQuoteTable;

/** A gap's unique key within its company, as one text to sort by. */
const keyOf = (x: RateGapInput) => [x.side, x.scope, x.serviceLevel ?? "", x.postcode, x.reason].join("\u0000");

// Coverage gaps: one row per (company, side, scope, service level, postcode, reason), counted.
class RateGapRepository {
  /** Adds one to each gap (a new gap gets a row), in all and on its Prague day. `gaps` must not repeat a key (lib/rateGaps.ts gapsOf). `quoteNumber`: the quote they were priced for. */
  async record(companyId: string, gaps: RateGapInput[], at = new Date(), quoteNumber: string | null = null): Promise<void> {
    if (!gaps.length) return;
    const day = businessDay(at);
    // Always in the order of their keys: two pricings that hit the same gaps at once take the row locks in one order
    // and wait for each other, where the order each came in could deadlock. The days follow in the same order.
    const inOrder = [...gaps].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
    await db.transaction(async (tx) => {
      const ids = await tx
        .insert(g)
        .values(inOrder.map((x) => ({ companyId, side: x.side, scope: x.scope, serviceLevel: x.serviceLevel ?? "", postcode: x.postcode, reason: x.reason, firstAt: at, lastAt: at })))
        .onConflictDoUpdate({
          target: [g.companyId, g.side, g.scope, g.serviceLevel, g.postcode, g.reason],
          set: { count: sql`${g.count} + 1`, lastAt: at },
        })
        .returning({ id: g.id });
      await tx
        .insert(d)
        .values(ids.map(({ id }) => ({ gapId: id, companyId, day })))
        .onConflictDoUpdate({ target: [d.gapId, d.day], set: { count: sql`${d.count} + 1` } });
      if (!quoteNumber) return;
      await tx
        .insert(q)
        .values(ids.map(({ id }) => ({ gapId: id, quoteNumber, companyId, day })))
        .onConflictDoUpdate({ target: [q.gapId, q.quoteNumber], set: { day: sql`excluded.day` } });
    });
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
