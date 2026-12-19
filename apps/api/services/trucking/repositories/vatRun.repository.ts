import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { truckingVatRunTable, type TruckingVatRunRecord } from "../schemas/truckingVatRun.schema";

const r = truckingVatRunTable;

// The daily VAT register check's last run, one row per company.
export const vatRunRepository = {
  async record(companyId: string, failed: boolean, at = new Date()): Promise<void> {
    await db.insert(r).values({ companyId, lastRunAt: at, failed }).onConflictDoUpdate({ target: r.companyId, set: { lastRunAt: at, failed } });
  },

  /** Null when it never ran: it runs only for a company that owes a haulier. */
  async last(companyId: string): Promise<TruckingVatRunRecord | null> {
    const [row] = await db.select().from(r).where(eq(r.companyId, companyId));
    return row ?? null;
  },
};
