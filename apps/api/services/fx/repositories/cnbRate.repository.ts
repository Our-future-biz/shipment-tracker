import { and, asc, countDistinct, desc, eq, gte, inArray, lte, max, sql } from "drizzle-orm";
import { db } from "../db/db";
import { cnbRateTable, type CnbRateRecord, type NewCnbRateRecord } from "../schemas/cnbRate.schema";

class CnbRateRepository {
  // Stores new fixings; a (date, currency) already stored is left untouched.
  // Returns how many rows were actually added. All of them or none: an import cut off half way
  // would leave a gap behind the newest fixing.
  async insertNew(rows: NewCnbRateRecord[]): Promise<number> {
    return db.transaction(async (tx) => {
      let added = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const inserted = await tx
          .insert(cnbRateTable)
          .values(rows.slice(i, i + 500))
          .onConflictDoNothing({ target: [cnbRateTable.validDate, cnbRateTable.currency] })
          .returning({ id: cnbRateTable.id });
        added += inserted.length;
      }
      return added;
    });
  }

  // The days from `from` to `to` with a fixing stored for every one of `currencies`.
  async datesWithAll(from: string, to: string, currencies: string[]): Promise<string[]> {
    const rows = await db
      .select({ d: cnbRateTable.validDate })
      .from(cnbRateTable)
      .where(and(gte(cnbRateTable.validDate, from), lte(cnbRateTable.validDate, to), inArray(cnbRateTable.currency, currencies)))
      .groupBy(cnbRateTable.validDate)
      .having(eq(countDistinct(cnbRateTable.currency), currencies.length));
    return rows.map((r) => r.d);
  }

  // The newest fixing stored (on or before `date` when given).
  async latestValidDate(date?: string): Promise<string | null> {
    const query = db.select({ d: max(cnbRateTable.validDate) }).from(cnbRateTable);
    const [row] = await (date ? query.where(lte(cnbRateTable.validDate, date)) : query);
    return row?.d ?? null;
  }

  async between(from: string, to: string, currencies?: string[]): Promise<CnbRateRecord[]> {
    const where = [gte(cnbRateTable.validDate, from), lte(cnbRateTable.validDate, to)];
    if (currencies?.length) where.push(inArray(cnbRateTable.currency, currencies));
    return db.select().from(cnbRateTable).where(and(...where)).orderBy(asc(cnbRateTable.validDate), asc(cnbRateTable.currency));
  }

  // The newest fixing on or before `date` for each currency asked for.
  async latestOnOrBefore(date: string, currencies: string[]): Promise<CnbRateRecord[]> {
    if (!currencies.length) return [];
    return db
      .selectDistinctOn([cnbRateTable.currency])
      .from(cnbRateTable)
      .where(and(inArray(cnbRateTable.currency, currencies), lte(cnbRateTable.validDate, date)))
      .orderBy(cnbRateTable.currency, desc(cnbRateTable.validDate));
  }

  async currencies(): Promise<string[]> {
    const rows = await db.selectDistinct({ c: cnbRateTable.currency }).from(cnbRateTable).orderBy(asc(cnbRateTable.currency));
    return rows.map((r) => r.c);
  }

  async count(): Promise<number> {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(cnbRateTable);
    return row?.n ?? 0;
  }
}

export const cnbRateRepository = new CnbRateRepository();
