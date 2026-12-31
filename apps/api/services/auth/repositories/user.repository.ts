import { and, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { BaseRepository, type AnyDb } from "../../../lib/db/repository";
import { db } from "../db/db";
import { userTable } from "../schemas/user.schema";

export type UserPatch = Partial<typeof userTable.$inferInsert>;

// People only: the service identity (is_system) is never listed, edited or deactivated.
const person = eq(userTable.isSystem, false);

/** The service identity's name, shown wherever user names are resolved. */
export const SYSTEM_USER_NAME = "Trucking (system)";

export class UserRepository extends BaseRepository<typeof userTable> {
  constructor(conn: AnyDb = db) {
    super(conn, userTable, "app_user");
  }

  // Login is global by email (a user types only their address, not their company),
  // so email must resolve to exactly one live user across all companies.
  async findByEmail(email: string) {
    const [row] = await this.db
      .select()
      .from(userTable)
      .where(and(sql`lower(${userTable.email}) = ${email.toLowerCase()}`, isNull(userTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  // In a fixed order, by name (by e-mail without one): unordered, a user just edited jumped elsewhere in the list.
  async listByCompany(companyId: string, limit = 500) {
    return this.db
      .select()
      .from(userTable)
      .where(and(eq(userTable.companyId, companyId), isNull(userTable.deletedAt), person))
      .orderBy(sql`lower(coalesce(nullif(${userTable.displayName}, ''), ${userTable.email}))`, sql`lower(${userTable.email})`, userTable.id)
      .limit(limit);
  }

  // Live admins and superadmins across all companies, each with their company and role — recipients
  // of system alerts, which are written to each company apart.
  async listAdmins(): Promise<{ email: string; displayName: string; companyId: string; role: string }[]> {
    return this.db
      .select({ email: userTable.email, displayName: userTable.displayName, companyId: userTable.companyId, role: userTable.role })
      .from(userTable)
      .where(and(sql`${userTable.role} IN ('admin', 'superadmin')`, isNull(userTable.deletedAt)));
  }

  // Live users of one company by id (other services resolve names and roles of their records).
  async listByIdsInCompany(ids: string[], companyId: string): Promise<{ id: string; displayName: string; email: string; role: string }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: userTable.id, displayName: userTable.displayName, email: userTable.email, role: userTable.role })
      .from(userTable)
      .where(and(eq(userTable.companyId, companyId), inArray(userTable.id, ids), isNull(userTable.deletedAt)));
  }

  // Users of one company by id, deactivated ones too: the names on a record of who did something, which
  // stays theirs after they left. Never for who may do something now.
  async listEverByIdsInCompany(ids: string[], companyId: string): Promise<{ id: string; displayName: string; email: string; role: string }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: userTable.id, displayName: userTable.displayName, email: userTable.email, role: userTable.role })
      .from(userTable)
      .where(and(eq(userTable.companyId, companyId), inArray(userTable.id, ids)));
  }

  // Live superadmins by id, whatever their company: they work in every company (X-Acting-Company),
  // so a write one of them caused in another company is theirs there too (lib/outbox).
  async listLiveSuperadminsByIds(ids: string[]): Promise<{ id: string; displayName: string; email: string; role: string; companyId: string }[]> {
    if (!ids.length) return [];
    return this.db
      .select({ id: userTable.id, displayName: userTable.displayName, email: userTable.email, role: userTable.role, companyId: userTable.companyId })
      .from(userTable)
      .where(and(inArray(userTable.id, ids), eq(userTable.role, "superadmin"), isNull(userTable.deletedAt), person));
  }

  // The live accounts of one company that work for this handling agent: each can sign in.
  async countAgentAccounts(agentCustomerId: string, companyId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(userTable)
      .where(and(eq(userTable.companyId, companyId), eq(userTable.agentCustomerId, agentCustomerId), isNull(userTable.deletedAt)));
    return row?.n ?? 0;
  }

  /** The agent's accounts with a password: one whose link is not used yet cannot open the portal. */
  async agentAddresses(agentCustomerId: string, companyId: string): Promise<{ id: string; email: string }[]> {
    return this.db
      .select({ id: userTable.id, email: userTable.email })
      .from(userTable)
      .where(and(eq(userTable.companyId, companyId), eq(userTable.agentCustomerId, agentCustomerId), eq(userTable.role, "agent"), ne(userTable.passwordHash, ""), isNull(userTable.deletedAt)))
      .orderBy(userTable.email);
  }

  // User-management writes are always scoped to the admin's own company.
  async getByIdInCompany(id: string, companyId: string) {
    const [row] = await this.db
      .select()
      .from(userTable)
      .where(and(eq(userTable.id, id), eq(userTable.companyId, companyId), isNull(userTable.deletedAt), person))
      .limit(1);
    return row ?? null;
  }

  // What the auth handler checks on each request (through a short cache): live, its company,
  // current role and token version.
  async sessionState(id: string): Promise<{ companyId: string; role: string; tokenVersion: number; isSystem: boolean } | null> {
    const [row] = await this.db
      .select({ companyId: userTable.companyId, role: userTable.role, tokenVersion: userTable.tokenVersion, isSystem: userTable.isSystem })
      .from(userTable)
      .where(and(eq(userTable.id, id), isNull(userTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  // A new password, or its removal (an agent's reset), raises the token version: every token issued before is refused from then on.
  async updateInCompany(id: string, companyId: string, patch: UserPatch) {
    const signOut = patch.passwordHash !== undefined ? { tokenVersion: sql`${userTable.tokenVersion} + 1` } : {};
    const [row] = await this.db
      .update(userTable)
      .set({ ...patch, ...signOut, updatedAt: new Date() })
      .where(and(eq(userTable.id, id), eq(userTable.companyId, companyId), isNull(userTable.deletedAt), person))
      .returning();
    return row ?? null;
  }

  // A handling agent signed in: shown beside its account (updated_at stays: nobody changed the account).
  async signedIn(id: string, at: Date): Promise<void> {
    await this.db.update(userTable).set({ lastSignedInAt: at }).where(eq(userTable.id, id));
  }

  // A user who no longer manages (deactivated, or now a standard user) is nobody's "Reports to".
  async clearReportsTo(companyId: string, managerId: string) {
    await this.db
      .update(userTable)
      .set({ reportsToUserId: null, updatedAt: new Date() })
      .where(and(eq(userTable.companyId, companyId), eq(userTable.reportsToUserId, managerId)));
  }

  // A removed department/branch must not stay assigned to anyone.
  async clearDepartment(companyId: string, departmentId: string) {
    await this.db
      .update(userTable)
      .set({ departmentId: null, updatedAt: new Date() })
      .where(and(eq(userTable.companyId, companyId), eq(userTable.departmentId, departmentId)));
  }

  async clearBranch(companyId: string, branchId: string) {
    await this.db
      .update(userTable)
      .set({ branchId: null, updatedAt: new Date() })
      .where(and(eq(userTable.companyId, companyId), eq(userTable.branchId, branchId)));
  }

  async softDeleteInCompany(id: string, companyId: string) {
    const [row] = await this.db
      .update(userTable)
      .set({ deletedAt: new Date(), tokenVersion: sql`${userTable.tokenVersion} + 1`, updatedAt: new Date() })
      .where(and(eq(userTable.id, id), eq(userTable.companyId, companyId), isNull(userTable.deletedAt), person))
      .returning();
    return row ?? null;
  }

  // The company's service identity, created on first use. Idempotent under concurrent calls: the
  // partial unique index (one live system user per company) makes a second insert do nothing.
  // No password hash: it can never sign in (and login refuses it anyway).
  async ensureSystemUser(companyId: string): Promise<string> {
    const live = and(eq(userTable.companyId, companyId), eq(userTable.isSystem, true), isNull(userTable.deletedAt));
    const [found] = await this.db.select({ id: userTable.id }).from(userTable).where(live).limit(1);
    if (found) return found.id;
    await this.db
      .insert(userTable)
      .values({
        companyId,
        email: `trucking-system+${companyId}@system.invalid`,
        passwordHash: "",
        displayName: SYSTEM_USER_NAME,
        role: "user",
        isSystem: true,
      })
      .onConflictDoNothing();
    const [row] = await this.db.select({ id: userTable.id }).from(userTable).where(live).limit(1);
    if (!row) throw new Error("service identity could not be created");
    return row.id;
  }
}

export const userRepository = new UserRepository();
