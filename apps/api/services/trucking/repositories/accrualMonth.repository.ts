import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db/db";
import { truckingAccrualMonthTable, type NewTruckingAccrualMonthRecord, type TruckingAccrualMonthRecord } from "../schemas/accrualMonth.schema";

const m = truckingAccrualMonthTable;

// The closed months of the haulier accrual (Owl Council 4, F8): written once, only ever read after.
class AccrualMonthRepository {
  async find(companyId: string, month: string): Promise<TruckingAccrualMonthRecord | null> {
    const [row] = await db.select().from(m).where(and(eq(m.companyId, companyId), eq(m.month, month)));
    return row ?? null;
  }

  /** null when the month was closed meanwhile. */
  async insert(tx: Tx, values: NewTruckingAccrualMonthRecord): Promise<TruckingAccrualMonthRecord | null> {
    const [row] = await tx.insert(m).values(values).onConflictDoNothing().returning();
    return row ?? null;
  }

  /** The companies that had consignments by the month's last day and have not closed it. The one read across companies, so the job can go company by company. */
  async companiesToClose(month: string, monthEnd: string): Promise<string[]> {
    const { rows } = await db.execute<{ company_id: string }>(sql`
      SELECT DISTINCT c.company_id FROM trucking_consignment c
      WHERE c.created_at < (((${monthEnd}::date) + 1)::timestamp AT TIME ZONE 'Europe/Prague')
        AND NOT EXISTS (SELECT 1 FROM trucking_accrual_month a WHERE a.company_id = c.company_id AND a.month = ${month})
      ORDER BY 1`);
    return rows.map((r) => String(r.company_id));
  }
}

export const accrualMonthRepository = new AccrualMonthRepository();
