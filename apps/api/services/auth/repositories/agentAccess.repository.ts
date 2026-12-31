import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "../db/db";
import { agentPasswordLinkTable as links, agentSignInCodeTable as codes, type AgentPasswordLinkRecord, type AgentSignInCodeRecord } from "../schemas/agentAccess.schema";
import { userTable as users } from "../schemas/user.schema";
import { UserRepository } from "./user.repository";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type UserRow = typeof users.$inferSelect;
interface NewLink {
  tokenHash: string;
  expiresAt: Date;
  createdBy: string;
}

const usable = (now: Date) => and(isNull(links.usedAt), isNull(links.endedAt), gt(links.expiresAt, now));

// A handling agent's password links and sign-in codes (see agentAccess.schema). Whatever writes an account and its
// links takes the account's row first, so two of them never wait for each other.
class AgentAccessRepository {
  async #addLink(tx: Tx, user: { id: string; companyId: string }, link: NewLink): Promise<void> {
    await tx.update(links).set({ endedAt: new Date() }).where(and(eq(links.companyId, user.companyId), eq(links.userId, user.id), isNull(links.usedAt), isNull(links.endedAt)));
    await tx.insert(links).values({ ...link, companyId: user.companyId, userId: user.id });
  }

  /** A new agent's account, with no password, and the link that sets it: both or neither. */
  async createWithLink(values: typeof users.$inferInsert, link: NewLink): Promise<UserRow> {
    return db.transaction(async (tx) => {
      const user = await new UserRepository(tx).create(values);
      await this.#addLink(tx, user, link);
      return user;
    });
  }

  /** A new link for an account: its password stops working and it is signed out everywhere. Null: no such agent. */
  async resetWithLink(userId: string, companyId: string, link: NewLink): Promise<UserRow | null> {
    return db.transaction(async (tx) => {
      const user = await new UserRepository(tx).updateInCompany(userId, companyId, { passwordHash: "", passwordOwnAt: null });
      if (user) await this.#addLink(tx, user, link);
      return user;
    });
  }

  /** The link that can still be used, with its live account. */
  async usableLink(tokenHash: string, now: Date): Promise<{ link: AgentPasswordLinkRecord; user: UserRow } | null> {
    const [row] = await db
      .select({ link: links, user: users })
      .from(links)
      .innerJoin(users, and(eq(users.id, links.userId), eq(users.companyId, links.companyId), isNull(users.deletedAt), eq(users.role, "agent")))
      .where(and(eq(links.tokenHash, tokenHash), usable(now)))
      .limit(1);
    return row ?? null;
  }

  /** Sets the password through a link, once; false when the link was used, replaced or its account deactivated meanwhile. */
  async setByLink(link: AgentPasswordLinkRecord, passwordHash: string, now: Date): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [live] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, link.userId), eq(users.companyId, link.companyId), isNull(users.deletedAt))).for("update");
      if (!live) return false;
      const used = await tx.update(links).set({ usedAt: now }).where(and(eq(links.id, link.id), usable(now))).returning({ id: links.id });
      if (used.length === 0) return false;
      return (await new UserRepository(tx).updateInCompany(link.userId, link.companyId, { passwordHash, passwordOwnAt: now })) !== null;
    });
  }

  /** Until when each of these accounts has a link that can still be used. */
  async liveLinks(companyId: string, userIds: string[], now: Date): Promise<Map<string, Date>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.select({ userId: links.userId, expiresAt: links.expiresAt }).from(links).where(and(eq(links.companyId, companyId), inArray(links.userId, userIds), usable(now)));
    return new Map(rows.map((r) => [r.userId, r.expiresAt]));
  }

  /** The account's code from now on, in place of the one before. */
  async putCode(code: Omit<AgentSignInCodeRecord, "tries">): Promise<void> {
    const { userId, ...values } = code;
    await db.insert(codes).values(code).onConflictDoUpdate({ target: codes.userId, set: { ...values, tries: 0 } });
  }

  /** One try at the code of this page, counted before it is judged, so that parallel tries cannot pass the limit; null when there is none to try. */
  async tryCode(tokenHash: string, maxTries: number, now: Date): Promise<AgentSignInCodeRecord | null> {
    const [row] = await db
      .update(codes)
      .set({ tries: sql`${codes.tries} + 1` })
      .where(and(eq(codes.tokenHash, tokenHash), lt(codes.tries, maxTries), gt(codes.expiresAt, now)))
      .returning();
    return row ?? null;
  }

  /** Uses the code up; false when another request did so first. */
  async dropCode(tokenHash: string): Promise<boolean> {
    return (await db.delete(codes).where(eq(codes.tokenHash, tokenHash)).returning({ userId: codes.userId })).length > 0;
  }
}

export const agentAccessRepository = new AgentAccessRepository();
