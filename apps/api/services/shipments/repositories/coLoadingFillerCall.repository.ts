import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/db";
import { coLoadingFillerCallTable as t, type CoLoadingFillerCallRecord } from "../schemas/coLoadingFillerCall.schema";

// The calls made to a service's customers who were not seen for four weeks. Every statement names the company.
export const coLoadingFillerCallRepository = {
  async add(companyId: string, call: { serviceId: string; customerId: string; note: string; calledById: string; calledByName: string }): Promise<CoLoadingFillerCallRecord> {
    const [row] = await db.insert(t).values({ companyId, ...call }).returning();
    return row!;
  },

  /** The latest call to each customer of the service, by customer. */
  async latestOf(serviceId: string, companyId: string): Promise<Map<string, CoLoadingFillerCallRecord>> {
    const rows = await db
      .selectDistinctOn([t.customerId])
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.serviceId, serviceId)))
      .orderBy(t.customerId, desc(t.calledAt), desc(t.id));
    return new Map(rows.map((r) => [r.customerId, r]));
  },
};
