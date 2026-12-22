import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { overtakenFloors, type GuardrailChange } from "../lib/guardrails";
import { quoteGuardrailTable as t, type QuoteGuardrailRecord } from "../schemas/quoteGuardrail.schema";

// The margin floors a company's sales managers set, one row per freight mode (Sales Settings →
// Guardrails). A mode without a row has the default floor (lib/guardrails).
class QuoteGuardrailRepository {
  async list(companyId: string): Promise<QuoteGuardrailRecord[]> {
    return db.select().from(t).where(and(eq(t.companyId, companyId), isNull(t.deletedAt)));
  }

  /**
   * Stores the floors given, each mode's row written over (one transaction, one save of a company at a
   * time). When somebody changed one of them since it was loaded nothing is stored: those are returned.
   */
  async save(companyId: string, rows: GuardrailChange[], userId: string): Promise<QuoteGuardrailRecord[]> {
    if (!rows.length) return [];
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quote-guardrails:${companyId}`}))`);
      const stored = await tx.select().from(t).where(and(eq(t.companyId, companyId), isNull(t.deletedAt)));
      const overtaken = overtakenFloors(stored, rows);
      if (overtaken.length) return overtaken;
      for (const r of rows) {
        await tx
          .insert(t)
          .values({ companyId, serviceType: r.serviceType, percent: r.percent, minAmountCzk: r.minAmountCzk, updatedBy: userId })
          .onConflictDoUpdate({
            target: [t.companyId, t.serviceType],
            targetWhere: sql`deleted_at IS NULL`,
            set: { percent: r.percent, minAmountCzk: r.minAmountCzk, updatedBy: userId, updatedAt: new Date() },
          });
      }
      return [];
    });
  }
}

export const quoteGuardrailRepository = new QuoteGuardrailRepository();
