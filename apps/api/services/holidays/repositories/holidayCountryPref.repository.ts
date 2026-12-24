import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { holidayCountryPrefTable as t } from "../schemas/holidayCountryPref.schema";

/** The countries a user cares about (schemas/holidayCountryPref). */
class HolidayCountryPrefRepository {
  async get(companyId: string, userId: string): Promise<string[]> {
    const [row] = await db
      .select({ countries: t.countries })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.userId, userId), isNull(t.deletedAt)))
      .limit(1);
    return row?.countries ?? [];
  }

  /** Writes what `next` makes of the user's countries as they are kept now, one change at a time. */
  async change(companyId: string, userId: string, next: (kept: string[]) => string[]): Promise<string[]> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`holiday-countries:${companyId}:${userId}`}))`);
      const [row] = await tx.select({ countries: t.countries }).from(t).where(and(eq(t.companyId, companyId), eq(t.userId, userId), isNull(t.deletedAt))).limit(1);
      const countries = next(row?.countries ?? []);
      await tx
        .insert(t)
        .values({ companyId, userId, countries })
        .onConflictDoUpdate({
          target: [t.companyId, t.userId],
          targetWhere: sql`deleted_at IS NULL`,
          set: { countries, updatedAt: new Date() },
        });
      return countries;
    });
  }
}

export const holidayCountryPrefRepository = new HolidayCountryPrefRepository();
