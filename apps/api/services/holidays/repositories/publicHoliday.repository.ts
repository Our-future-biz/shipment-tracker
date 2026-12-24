import { and, asc, eq, gte, isNull, lte, max, ne, notInArray, or, sql } from "drizzle-orm";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { publicHolidayTable, type NewPublicHolidayRecord, type PublicHolidayRecord } from "../schemas/publicHoliday.schema";

type Reader = Pick<typeof db, "select">;

class PublicHolidayRepository extends TenantRepository<typeof publicHolidayTable> {
  constructor() {
    super(db, publicHolidayTable, "public_holiday");
  }

  // The whole list (no row cap), by country and date.
  async listAllForCompany(companyId: string, reader: Reader = db): Promise<PublicHolidayRecord[]> {
    return reader
      .select()
      .from(publicHolidayTable)
      .where(and(eq(publicHolidayTable.companyId, companyId), isNull(publicHolidayTable.deletedAt)))
      .orderBy(asc(publicHolidayTable.country), asc(publicHolidayTable.nationalStart), asc(publicHolidayTable.regionalStart));
  }

  /**
   * The named national holidays that touch from..to (yyyy-mm-dd) and are not of another country by their
   * code (`otherCodes`). One with no known code is among them: the caller tells its country by its name.
   * One with regions is a holiday of those regions only (the owner, 24 Dec 2026) - unless the row has a
   * regional holiday too, whose regions they then are. An end before the start counts as one day.
   */
  async listNationalOverlapping(companyId: string, otherCodes: string[], from: string, to: string): Promise<PublicHolidayRecord[]> {
    return this.db
      .select()
      .from(publicHolidayTable)
      .where(
        and(
          eq(publicHolidayTable.companyId, companyId),
          isNull(publicHolidayTable.deletedAt),
          notInArray(publicHolidayTable.countryCode, otherCodes),
          ne(publicHolidayTable.nationalHoliday, ""),
          or(eq(publicHolidayTable.regions, ""), ne(publicHolidayTable.regionalHoliday, "")),
          lte(publicHolidayTable.nationalStart, to),
          gte(sql`greatest(${publicHolidayTable.nationalEnd}, ${publicHolidayTable.nationalStart})`, from),
        ),
      )
      .orderBy(asc(publicHolidayTable.nationalStart));
  }

  /**
   * Adds the rows `pick` chooses out of what the company's list holds, in one turn: two people saving the
   * same file at the same moment would each find it missing from the list, and it would be in it twice.
   */
  async addToList(companyId: string, pick: (listed: PublicHolidayRecord[]) => NewPublicHolidayRecord[]): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`holidays-import:${companyId}`}))`);
      const rows = pick(await this.listAllForCompany(companyId, tx));
      // Batches keep each statement well under Postgres' parameter limit.
      for (let i = 0; i < rows.length; i += 500) await tx.insert(publicHolidayTable).values(rows.slice(i, i + 500));
    });
  }

  /** Deletes a holiday of the company, keeping who did it; null when it is not there (any more). */
  async deleteBy(id: string, companyId: string, by: { id: string; name: string }): Promise<PublicHolidayRecord | null> {
    const now = new Date();
    const [row] = await db
      .update(publicHolidayTable)
      .set({ deletedAt: now, updatedAt: now, deletedById: by.id, deletedByName: by.name })
      .where(and(eq(publicHolidayTable.id, id), eq(publicHolidayTable.companyId, companyId), isNull(publicHolidayTable.deletedAt)))
      .returning();
    return row ?? null;
  }

  /** When the company's list last changed, a deletion included; null for a list never filled. */
  async lastChange(companyId: string): Promise<Date | null> {
    const [row] = await db.select({ at: max(publicHolidayTable.updatedAt) }).from(publicHolidayTable).where(eq(publicHolidayTable.companyId, companyId));
    return row?.at ?? null;
  }
}

export const publicHolidayRepository = new PublicHolidayRepository();
