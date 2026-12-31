import { and, asc, desc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "../db/db";
import type { MailState } from "../lib/coLoadingAgentMail";
import { coLoadingAgentActTable as acts } from "../schemas/coLoadingAgentAct.schema";
import { coLoadingAgentMailTable as people } from "../schemas/coLoadingAgentMail.schema";
import { coLoadingServiceTable as services } from "../schemas/coLoadingService.schema";

type Person = typeof people.$inferSelect;

/** Our act, told to the agent the service still has: what its news shows. */
const told = and(eq(services.id, acts.serviceId), eq(services.companyId, acts.companyId), eq(services.handlingAgentId, acts.agentCustomerId), isNull(services.deletedAt), isNull(services.closedAt));
const line = { id: acts.id, serviceId: acts.serviceId, sailingId: acts.sailingId, service: services.name, text: acts.agentText };

// What goes to the handling agents by e-mail. What names no company (`atOnce`, `tooLateForNow`, `withDaily`) is the scheduled
// job's own, across companies; each answer carries its company, and all that follows is read within it.
class CoLoadingAgentMailRepository {
  /** What waits to be sent at once, the oldest first. */
  async atOnce(since: Date) {
    return db
      .select({ ...line, companyId: acts.companyId, agentCustomerId: services.handlingAgentId })
      .from(acts)
      .innerJoin(services, told)
      .where(and(eq(acts.mail, "now"), eq(acts.side, "ours"), ne(acts.agentText, ""), gte(acts.at, since)))
      .orderBy(asc(acts.at))
      .limit(100);
  }

  /** What did not go at once in time goes with the daily e-mail. */
  async tooLateForNow(before: Date): Promise<void> {
    await db.update(acts).set({ mail: "daily" }).where(and(eq(acts.mail, "now"), lt(acts.at, before)));
  }

  /** Moves a line on, if it still stands at `from`: of two runs one moves it. */
  async moveOn(id: string, companyId: string, from: MailState, to: MailState): Promise<boolean> {
    const done = await db.update(acts).set({ mail: to }).where(and(eq(acts.id, id), eq(acts.companyId, companyId), eq(acts.mail, from))).returning({ id: acts.id });
    return done.length === 1;
  }

  /** The agents with something for a daily e-mail. */
  async withDaily(since: Date) {
    return db.selectDistinct({ companyId: acts.companyId, agentCustomerId: services.handlingAgentId }).from(acts).innerJoin(services, told).where(and(eq(acts.mail, "daily"), gte(acts.at, since)));
  }

  /** What the daily e-mail of this person holds: not taken off their news, and in no daily e-mail before. The oldest first, one more than `limit` when there are more. */
  async dailyFor(agentCustomerId: string, userId: string, companyId: string, since: Date, limit: number) {
    return db
      .select(line)
      .from(acts)
      .innerJoin(services, told)
      .where(and(eq(acts.companyId, companyId), eq(acts.agentCustomerId, agentCustomerId), eq(acts.mail, "daily"), eq(acts.side, "ours"), ne(acts.agentText, ""), gte(acts.at, since), sql`NOT (${acts.seenBy} ? ${userId})`))
      .orderBy(asc(acts.at))
      .limit(limit);
  }

  async person(userId: string, companyId: string): Promise<Person | null> {
    const [row] = await db.select().from(people).where(and(eq(people.userId, userId), eq(people.companyId, companyId)));
    return row ?? null;
  }

  /** Takes this person's daily e-mail of the day, once; false when they had it, or switched the e-mails off. */
  async takeDay(userId: string, companyId: string, day: string, until: Date): Promise<boolean> {
    const set = { digestDay: day, digestUntil: until };
    const done = await db
      .insert(people)
      .values({ userId, companyId, ...set })
      .onConflictDoUpdate({ target: people.userId, set, setWhere: and(eq(people.companyId, companyId), eq(people.off, false), sql`${people.digestDay} IS DISTINCT FROM ${day}`) })
      .returning({ userId: people.userId });
    return done.length === 1;
  }

  /** The day's e-mail did not go: what was in it goes with the next one. */
  async putBack(userId: string, companyId: string, until: Date | null): Promise<void> {
    await db.update(people).set({ digestUntil: until }).where(and(eq(people.userId, userId), eq(people.companyId, companyId)));
  }

  /** On again: from now on, not what came while they were off. */
  async setOff(userId: string, companyId: string, off: boolean, now: Date): Promise<void> {
    await db
      .insert(people)
      .values({ userId, companyId, off })
      .onConflictDoUpdate({ target: people.userId, set: { off, digestUntil: sql`CASE WHEN ${people.off} AND NOT ${off}::boolean THEN ${now.toISOString()}::timestamptz ELSE ${people.digestUntil} END` }, setWhere: eq(people.companyId, companyId) });
  }

  /** When our people reminded the service's agent, of what, the latest first. */
  async reminders(serviceId: string, agentCustomerId: string, companyId: string, since: Date) {
    return db
      .select({ at: acts.at, byName: acts.byName, shipmentIds: acts.shipmentIds })
      .from(acts)
      .where(and(eq(acts.companyId, companyId), eq(acts.serviceId, serviceId), eq(acts.agentCustomerId, agentCustomerId), eq(acts.did, "reminded"), gte(acts.at, since)))
      .orderBy(desc(acts.at))
      .limit(100);
  }
}

export const coLoadingAgentMailRepository = new CoLoadingAgentMailRepository();
