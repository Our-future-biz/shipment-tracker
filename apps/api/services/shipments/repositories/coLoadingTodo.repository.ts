import { and, asc, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db/db";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingTodoTable as todos, type CoLoadingTodoRecord } from "../schemas/coLoadingTodo.schema";

// What is to be put right by hand on the sailings (Council Outlay 19, T2). Every statement names the company.
export const coLoadingTodoRepository = {
  /** Keeps these on the sailing; one still open there in the same words is not kept twice. The sailing's row is locked, so two steps at one moment take turns. */
  async add(sailingId: string, companyId: string, texts: readonly string[], by: { id: string; name: string }): Promise<void> {
    if (texts.length === 0) return;
    await db.transaction(async (tx) => {
      const [sailing] = await tx.select({ id: sailings.id }).from(sailings).where(and(eq(sailings.id, sailingId), eq(sailings.companyId, companyId))).for("update");
      if (!sailing) return;
      const open = await tx
        .select({ text: todos.text })
        .from(todos)
        .where(and(eq(todos.companyId, companyId), eq(todos.sailingId, sailingId), isNull(todos.doneAt), inArray(todos.text, [...texts])));
      const fresh = texts.filter((text) => !open.some((o) => o.text === text));
      if (fresh.length > 0) await tx.insert(todos).values(fresh.map((text) => ({ companyId, sailingId, text, byId: by.id, byName: by.name })));
    });
  },

  /** The open ones, the oldest first, then the last ticked ones. */
  async list(sailingId: string, companyId: string, doneShown: number): Promise<CoLoadingTodoRecord[]> {
    const own = and(eq(todos.companyId, companyId), eq(todos.sailingId, sailingId));
    const [open, done] = await Promise.all([
      db.select().from(todos).where(and(own, isNull(todos.doneAt))).orderBy(asc(todos.createdAt), asc(todos.id)),
      db.select().from(todos).where(and(own, isNotNull(todos.doneAt))).orderBy(desc(todos.doneAt), desc(todos.id)).limit(doneShown),
    ]);
    return [...open, ...done];
  },

  /** How many are open on each of these sailings; one with none is left out. */
  async openOf(sailingIds: readonly string[], companyId: string): Promise<Map<string, number>> {
    if (sailingIds.length === 0) return new Map();
    const rows = await db
      .select({ sailingId: todos.sailingId, n: count() })
      .from(todos)
      .where(and(eq(todos.companyId, companyId), inArray(todos.sailingId, [...sailingIds]), isNull(todos.doneAt)))
      .groupBy(todos.sailingId);
    return new Map(rows.map((r) => [r.sailingId, r.n]));
  },

  /** Ticks or unticks one; false when it is not on this sailing. Ticked already, it keeps who ticked it first. */
  async setDone(id: string, sailingId: string, companyId: string, done: boolean, by: { id: string; name: string }): Promise<boolean> {
    const one = and(eq(todos.id, id), eq(todos.sailingId, sailingId), eq(todos.companyId, companyId));
    const [found] = await db.select({ id: todos.id }).from(todos).where(one);
    if (!found) return false;
    await db
      .update(todos)
      .set(done ? { doneAt: new Date(), doneById: by.id, doneByName: by.name } : { doneAt: null, doneById: null, doneByName: "" })
      .where(and(one, done ? isNull(todos.doneAt) : isNotNull(todos.doneAt)));
    return true;
  },
};
