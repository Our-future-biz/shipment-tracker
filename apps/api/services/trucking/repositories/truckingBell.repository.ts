import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/db";
import { bellLinesOnce } from "../lib/truckingBell";
import { truckingBellSeenTable, truckingDispatcherContactTable, type TruckingBellKind } from "../schemas/truckingBell.schema";

const s = truckingBellSeenTable;
const d = truckingDispatcherContactTable;

// What a user has seen of the Trucking bell, and the mobile each dispatcher gives the hauliers (M7).
class TruckingBellRepository {
  /** "tripId:kind" of the lines the user has seen, of these trips, with when they last read each (Test Council S8-05). */
  async seen(companyId: string, userId: string, tripIds: string[]): Promise<Map<string, Date>> {
    if (!tripIds.length || !userId) return new Map();
    const rows = await db
      .select({ tripId: s.tripId, kind: s.kind, seenAt: s.seenAt })
      .from(s)
      .where(and(eq(s.companyId, companyId), eq(s.userId, userId), inArray(s.tripId, tripIds)));
    return new Map(rows.map((r) => [`${r.tripId}:${r.kind}`, r.seenAt]));
  }

  async markSeen(companyId: string, userId: string, lines: { tripId: string; kind: TruckingBellKind }[], at = new Date()): Promise<void> {
    // One row per line: the same line twice in one request (or one id in two letter cases) made Postgres refuse
    // the whole upsert - "cannot affect row a second time" - and the bell answered a raw error (Review 4, C minor 4).
    const once = bellLinesOnce(lines);
    if (!once.length) return;
    await db
      .insert(s)
      .values(once.map((x) => ({ companyId, userId, tripId: x.tripId, kind: x.kind, seenAt: at })))
      // The last read is kept, not the first: a line that rang again for a new event is read again (Test Council S8-05).
      .onConflictDoUpdate({ target: [s.companyId, s.userId, s.tripId, s.kind], set: { seenAt: at } });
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
