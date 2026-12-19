import { and, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { businessDay, businessInstant } from "../../../lib/businessDate";
import { db } from "../db/db";
import type { LaneAsked } from "../lib/managersHauliers";
import { truckingRateGapTable } from "../schemas/rateGap.schema";
import { truckingRateGapDayTable } from "../schemas/rateGapDay.schema";
import { truckingRateGapQuoteTable } from "../schemas/rateGapQuote.schema";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable } from "../schemas/truckingConsignment.schema";

const g = truckingRateGapTable;
const d = truckingRateGapDayTable;
const q = truckingRateGapQuoteTable;
const c = truckingConsignmentTable;
const l = truckingLegTable;
const t = truckingTripTable;

// What was really wanted on the lanes no haulier prices. Reads only.
class LaneDemandRepository {
  /**
   * The lanes no haulier priced since a Prague day, each with the bookings made and the quotes priced on it since
   * (Owl Council 4, F10): what was asked in the calculator or again for the same booking is no demand.
   */
  async demandSince(companyId: string, day: string): Promise<LaneAsked[]> {
    const gaps = await db
      .select({ id: g.id, scope: g.scope, serviceLevel: g.serviceLevel, postcode: g.postcode })
      .from(g)
      .where(and(eq(g.companyId, companyId), eq(g.side, "BUY"), sql`EXISTS (SELECT 1 FROM ${d} WHERE ${d.gapId} = ${g.id} AND ${d.day} >= ${day})`));
    if (!gaps.length) return [];
    const quotes = await db
      .select({ gapId: q.gapId, number: q.quoteNumber, day: q.day })
      .from(q)
      .where(and(eq(q.companyId, companyId), gte(q.day, day), inArray(q.gapId, gaps.map((x) => x.id))));
    const postcode = sql<string>`replace(${c.delivery}->>'postcode', ' ', '')`;
    // How its haulier was paid: a trip's price, or the one agreed with the partner of a delivery.
    const boughtBy = (source: string) => sql<boolean>`coalesce(bool_or(${t.buy}->>'source' = ${source} OR ${l.buy}->>'source' = ${source}), false)`;
    const bookings = await db
      .select({ id: c.id, scope: c.scope, serviceLevel: c.serviceLevel, postcode, quoteNumber: c.quoteNumber, at: c.createdAt, agreed: boughtBy("MANUAL"), priced: boughtBy("TARIFF") })
      .from(c)
      .leftJoin(l, and(eq(l.consignmentId, c.id), eq(l.companyId, companyId), isNull(l.deletedAt)))
      .leftJoin(t, and(eq(t.id, l.tripId), eq(t.companyId, companyId), isNull(t.cancelledAt)))
      .where(
        and(
          eq(c.companyId, companyId),
          isNull(c.deletedAt),
          ne(c.status, "CANCELLED"),
          gte(c.createdAt, businessInstant(day, "00:00")),
          inArray(postcode, [...new Set(gaps.map((x) => x.postcode))]),
        ),
      )
      .groupBy(c.id);
    const lanes = new Map<string, LaneAsked>();
    for (const x of gaps) {
      const key = `${x.scope}:${x.postcode}`;
      const lane = lanes.get(key) ?? { scope: x.scope, postcode: x.postcode, levels: [], bookings: [], quotes: [] };
      if (x.serviceLevel) lane.levels.push(x.serviceLevel);
      lane.quotes.push(...quotes.filter((y) => y.gapId === x.id).map((y) => ({ number: y.number, day: y.day })));
      lanes.set(key, lane);
    }
    for (const b of bookings) {
      const lane = lanes.get(`${b.scope}:${b.postcode}`);
      // One booked with no level is asked for at the first one offered.
      if (!lane || (b.serviceLevel && lane.levels.length && !lane.levels.includes(b.serviceLevel))) continue;
      lane.bookings.push({ quoteNumber: b.quoteNumber, day: businessDay(b.at), agreed: b.agreed, priced: b.priced && !b.agreed && b.scope === "FTL" });
    }
    return [...lanes.values()];
  }
}

export const laneDemandRepository = new LaneDemandRepository();
