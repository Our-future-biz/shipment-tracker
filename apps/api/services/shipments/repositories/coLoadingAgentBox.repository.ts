import { and, count, desc, eq, isNull } from "drizzle-orm";
import { db } from "../db/db";
import type { AgentBoxDetails } from "../interfaces/interfaces";
import { coLoadingBoxCorrectionTable as corrections, type CoLoadingBoxCorrectionRecord } from "../schemas/coLoadingBoxCorrection.schema";
import { coLoadingSailingTable as sailings, type CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";

interface By {
  id: string;
  name: string;
}

// The handling agent's details of a box, kept on its sailing, and its corrections once the box has left.
class CoLoadingAgentBoxRepository {
  /** Writes the details, the sailing held; `judge` sees it as it is then and throws to refuse. The sailing as it was; null when it is gone. */
  async saveDetails(sailingId: string, companyId: string, details: AgentBoxDetails, by: By, judge: (now: CoLoadingSailingRecord) => void): Promise<CoLoadingSailingRecord | null> {
    const live = and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));
    return db.transaction(async (tx) => {
      const [now] = await tx.select().from(sailings).where(live).for("update");
      if (!now) return null;
      judge(now);
      await tx.update(sailings).set({ agentBox: details, agentBoxByName: by.name, agentBoxAt: new Date() }).where(live);
      return now;
    });
  }

  /** A sailing's corrections, the last sent first; of this agent only when one is given. */
  async correctionsOf(sailingId: string, companyId: string, agentCustomerId?: string): Promise<CoLoadingBoxCorrectionRecord[]> {
    return db
      .select()
      .from(corrections)
      .where(and(eq(corrections.companyId, companyId), eq(corrections.sailingId, sailingId), isNull(corrections.deletedAt), agentCustomerId ? eq(corrections.agentCustomerId, agentCustomerId) : undefined))
      .orderBy(desc(corrections.createdAt));
  }

  /** Keeps a correction, the sailing held; `judge` sees the sailing and how many of its corrections wait. Null when the sailing is gone. */
  async addCorrection(sailingId: string, companyId: string, values: { agentCustomerId: string; kind: string; text: string }, by: By, judge: (now: CoLoadingSailingRecord, waiting: number) => void): Promise<CoLoadingBoxCorrectionRecord | null> {
    return db.transaction(async (tx) => {
      const [now] = await tx.select().from(sailings).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt))).for("update");
      if (!now) return null;
      const [waiting] = await tx.select({ n: count() }).from(corrections).where(and(eq(corrections.companyId, companyId), eq(corrections.sailingId, sailingId), isNull(corrections.doneAt), isNull(corrections.deletedAt)));
      judge(now, waiting?.n ?? 0);
      const [row] = await tx.insert(corrections).values({ companyId, sailingId, ...values, sentById: by.id, sentByName: by.name }).returning();
      return row ?? null;
    });
  }

  async correction(id: string, companyId: string): Promise<CoLoadingBoxCorrectionRecord | null> {
    const [row] = await db.select().from(corrections).where(and(eq(corrections.id, id), eq(corrections.companyId, companyId), isNull(corrections.deletedAt)));
    return row ?? null;
  }

  /** Marks a waiting correction done; false when it no longer waits. */
  async settle(id: string, companyId: string, answer: string, by: By): Promise<boolean> {
    const now = new Date();
    const done = await db
      .update(corrections)
      .set({ doneAt: now, doneById: by.id, doneByName: by.name, answer, updatedAt: now })
      .where(and(eq(corrections.id, id), eq(corrections.companyId, companyId), isNull(corrections.doneAt), isNull(corrections.deletedAt)))
      .returning({ id: corrections.id });
    return done.length > 0;
  }
}

export const coLoadingAgentBoxRepository = new CoLoadingAgentBoxRepository();
