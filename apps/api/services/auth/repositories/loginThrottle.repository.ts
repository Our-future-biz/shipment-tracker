import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { nextFailure, type FailureRule } from "../../../lib/loginRules";
import { db } from "../db/db";
import { loginThrottleTable, type LoginThrottleRecord } from "../schemas/loginThrottle.schema";

const th = loginThrottleTable;
/** Throttle rows quiet this long are pruned. */
const THROTTLE_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

// The app login's failed-login counters (see loginThrottle.schema.ts).
class LoginThrottleRepository {
  async byKeys(keys: string[]): Promise<LoginThrottleRecord[]> {
    if (!keys.length) return [];
    return db.select().from(th).where(inArray(th.key, keys));
  }

  /** One more failed login under `key`, counted under a row lock; rows quiet for 2 days are pruned. */
  async fail(key: string, now: Date, rule: FailureRule): Promise<LoginThrottleRecord> {
    return db.transaction(async (tx) => {
      // One statement makes the row or takes its lock, so another login's prune can't remove it in between.
      const [cur] = await tx
        .insert(th)
        .values({ key, failures: 0, windowStartedAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: th.key, set: { key: sql`excluded.key` } })
        .returning();
      const next = nextFailure({ failures: cur!.failures, windowStartedAt: cur!.windowStartedAt, lockedUntil: cur!.lockedUntil, lockLevel: cur!.lockLevel }, now, rule);
      const [row] = await tx
        .update(th)
        .set({ failures: next.failures, windowStartedAt: next.windowStartedAt ?? now, lockedUntil: next.lockedUntil, lockLevel: next.lockLevel, updatedAt: now })
        .where(eq(th.key, key))
        .returning();
      // Rows another login is counting on right now are passed over: two logins that each waited for
      // the other's row stopped one another (a deadlock at the first sign-in after two quiet days).
      const quiet = tx
        .select({ key: th.key })
        .from(th)
        .where(and(lt(th.updatedAt, new Date(now.getTime() - THROTTLE_KEEP_MS)), sql`(${th.lockedUntil} IS NULL OR ${th.lockedUntil} < ${now.toISOString()}::timestamptz)`))
        .for("update", { skipLocked: true });
      await tx.delete(th).where(inArray(th.key, quiet));
      return row!;
    });
  }

  /** Takes back one counted attempt (it was a successful sign-in). */
  async giveBack(key: string): Promise<void> {
    await db.update(th).set({ failures: sql`GREATEST(${th.failures} - 1, 0)`, updatedAt: new Date() }).where(eq(th.key, key));
  }

  /** A signed-in account starts counting from zero again (its lock history stays until it ages out). */
  async clearFailures(key: string): Promise<void> {
    await db.update(th).set({ failures: 0, updatedAt: new Date() }).where(eq(th.key, key));
  }
}

export const loginThrottleRepository = new LoginThrottleRepository();
