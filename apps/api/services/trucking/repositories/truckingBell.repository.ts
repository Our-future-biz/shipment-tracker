import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/db";
import { truckingBellSeenTable, truckingDispatcherContactTable, type TruckingBellKind } from "../schemas/truckingBell.schema";

const s = truckingBellSeenTable;
const d = truckingDispatcherContactTable;

// What a user has seen of the Trucking bell, and the mobile each dispatcher gives the hauliers (M7).
class TruckingBellRepository {
  /** "tripId:kind" of the lines the user has seen, of these trips. */
  async seen(companyId: string, userId: string, tripIds: string[]): Promise<Set<string>> {
    if (!tripIds.length || !userId) return new Set();
    const rows = await db
      .select({ tripId: s.tripId, kind: s.kind })
      .from(s)
      .where(and(eq(s.companyId, companyId), eq(s.userId, userId), inArray(s.tripId, tripIds)));
    return new Set(rows.map((r) => `${r.tripId}:${r.kind}`));
  }

  async markSeen(companyId: string, userId: string, lines: { tripId: string; kind: TruckingBellKind }[], at = new Date()): Promise<void> {
    if (!lines.length) return;
    await db
      .insert(s)
      .values(lines.map((x) => ({ companyId, userId, tripId: x.tripId, kind: x.kind, seenAt: at })))
      .onConflictDoNothing({ target: [s.companyId, s.userId, s.tripId, s.kind] });
  }

  /** The mobiles of these users ("" for one who gave none). */
  async mobiles(companyId: string, userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows = await db.select({ userId: d.userId, mobile: d.mobile }).from(d).where(and(eq(d.companyId, companyId), inArray(d.userId, userIds)));
    return new Map(rows.map((r) => [r.userId, r.mobile]));
  }

  async setMobile(companyId: string, userId: string, mobile: string, at = new Date()): Promise<void> {
    await db
      .insert(d)
      .values({ companyId, userId, mobile, updatedAt: at })
      .onConflictDoUpdate({ target: [d.companyId, d.userId], set: { mobile, updatedAt: at } });
  }
}

export const truckingBellRepository = new TruckingBellRepository();
