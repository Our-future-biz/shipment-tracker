import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { alias, type PgColumn } from "drizzle-orm/pg-core";
import { TenantRepository } from "../../../lib/db/repository";
import { db } from "../db/db";
import { announcementTable, announcementReadTable } from "../schemas/announcement.schema";
import { userTable } from "../schemas/user.schema";
import { departmentTable, branchTable } from "../schemas/orgUnit.schema";

// Whose boards to read. `all` lifts the audience filter (company admins moderate every board).
export interface AnnouncementAudience {
  all: boolean;
  userId: string;
  departmentId: string | null;
  branchId: string | null;
  country: string | null;
  countryCode: string | null;
}

const editorTable = alias(userTable, "editor");

/** How many of the newest notices a board holds. */
export const BOARD_LIMIT = 400;

// An empty audience list means "all"; a filled one must hold the reader's own (`type`: the list's element type).
const anyOrAll = (column: PgColumn, own: string | null, type: "text" | "uuid") =>
  own
    ? sql`(cardinality(${column}) = 0 OR ${type === "uuid" ? sql`${own}::uuid` : sql`${own}::text`} = ANY(${column}))`
    : sql`cardinality(${column}) = 0`;

class AnnouncementRepository extends TenantRepository<typeof announcementTable> {
  constructor() {
    super(db, announcementTable, "announcement");
  }

  // The live posts of the boards `audience` reads.
  #onBoards(companyId: string, audience: AnnouncementAudience): SQL {
    const conditions: SQL[] = [eq(announcementTable.companyId, companyId), isNull(announcementTable.deletedAt)];
    if (!audience.all) {
      // Everyone reads the company board and the boards they belong to; authors keep
      // seeing what they posted elsewhere so they can still edit or remove it.
      const visible: SQL[] = [
        eq(announcementTable.scope, "company"),
        eq(announcementTable.authorId, audience.userId),
        and(
          eq(announcementTable.scope, "audience"),
          anyOrAll(announcementTable.countryCodes, audience.countryCode, "text"),
          anyOrAll(announcementTable.branchIds, audience.branchId, "uuid"),
          anyOrAll(announcementTable.departmentIds, audience.departmentId, "uuid"),
        )!,
      ];
      if (audience.departmentId) {
        visible.push(and(eq(announcementTable.scope, "department"), eq(announcementTable.departmentId, audience.departmentId))!);
      }
      if (audience.branchId) {
        visible.push(and(eq(announcementTable.scope, "branch"), eq(announcementTable.branchId, audience.branchId))!);
      }
      if (audience.country) {
        visible.push(
          and(eq(announcementTable.scope, "country"), sql`lower(${announcementTable.country}) = ${audience.country.toLowerCase()}`)!,
        );
      }
      conditions.push(or(...visible)!);
    }
    return and(...conditions)!;
  }

  // How many posts there are for the audience in all: a board holds only the newest of them.
  async countForAudience(companyId: string, audience: AnnouncementAudience): Promise<number> {
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(announcementTable).where(this.#onBoards(companyId, audience));
    return row?.n ?? 0;
  }

  // Newest first, with the author and target names resolved for display, and when the
  // reader (audience.userId) opened each post — null if they have not.
  async listForAudience(companyId: string, audience: AnnouncementAudience, limit = BOARD_LIMIT) {
    return this.db
      .select({
        id: announcementTable.id,
        scope: announcementTable.scope,
        departmentId: announcementTable.departmentId,
        branchId: announcementTable.branchId,
        country: announcementTable.country,
        countryCode: announcementTable.countryCode,
        countryCodes: announcementTable.countryCodes,
        branchIds: announcementTable.branchIds,
        departmentIds: announcementTable.departmentIds,
        severity: announcementTable.severity,
        title: announcementTable.title,
        body: announcementTable.body,
        authorId: announcementTable.authorId,
        createdAt: announcementTable.createdAt,
        updatedAt: announcementTable.updatedAt,
        announcedAt: announcementTable.announcedAt,
        editedAt: announcementTable.editedAt,
        editorName: editorTable.displayName,
        editorEmail: editorTable.email,
        authorName: userTable.displayName,
        authorEmail: userTable.email,
        departmentName: departmentTable.name,
        branchName: branchTable.name,
        branchCountry: branchTable.country,
        branchCountryCode: branchTable.countryCode,
        readAt: announcementReadTable.readAt,
        waived: announcementReadTable.waived,
      })
      .from(announcementTable)
      .innerJoin(userTable, eq(userTable.id, announcementTable.authorId))
      .leftJoin(editorTable, eq(editorTable.id, announcementTable.editedById))
      .leftJoin(departmentTable, eq(departmentTable.id, announcementTable.departmentId))
      .leftJoin(branchTable, eq(branchTable.id, announcementTable.branchId))
      .leftJoin(
        announcementReadTable,
        and(eq(announcementReadTable.announcementId, announcementTable.id), eq(announcementReadTable.userId, audience.userId)),
      )
      .where(this.#onBoards(companyId, audience))
      .orderBy(desc(announcementTable.createdAt))
      .limit(limit);
  }

  // The live post's text and priority as they are now, with who last changed them, named as on the board; null
  // when it is gone. Sent with the refusal of an edit made over an older version.
  async getVersion(id: string, companyId: string) {
    const [row] = await this.db
      .select({
        severity: announcementTable.severity,
        title: announcementTable.title,
        body: announcementTable.body,
        updatedAt: announcementTable.updatedAt,
        editedAt: announcementTable.editedAt,
        editorName: editorTable.displayName,
        editorEmail: editorTable.email,
      })
      .from(announcementTable)
      .leftJoin(editorTable, eq(editorTable.id, announcementTable.editedById))
      .where(and(eq(announcementTable.id, id), eq(announcementTable.companyId, companyId), isNull(announcementTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  // The post a press of Post already stored, if any (also one deleted since: it is not posted again).
  async findByPostKey(companyId: string, authorId: string, postKey: string) {
    const [row] = await this.db
      .select()
      .from(announcementTable)
      .where(and(eq(announcementTable.companyId, companyId), eq(announcementTable.authorId, authorId), eq(announcementTable.postKey, postKey)))
      .limit(1);
    return row ?? null;
  }

  /**
   * Writes an edit, unless the post was changed since `seenUpdatedAt` (the version the editor had open): null
   * then, and when it is gone. Milliseconds, as the page has them: a row's first time is the database's own,
   * finer than that. `readAgain` makes it unread for everyone and announces it anew, both or neither.
   */
  async saveEdit(id: string, companyId: string, changes: Partial<typeof announcementTable.$inferInsert>, options: { seenUpdatedAt?: Date; readAgain: boolean }) {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const [row] = await tx
        .update(announcementTable)
        .set({ ...changes, updatedAt: now, ...(options.readAgain ? { announcedAt: now } : {}) })
        .where(
          and(
            eq(announcementTable.id, id),
            eq(announcementTable.companyId, companyId),
            isNull(announcementTable.deletedAt),
            options.seenUpdatedAt ? sql`date_trunc('milliseconds', ${announcementTable.updatedAt}) = ${options.seenUpdatedAt.toISOString()}::timestamptz` : undefined,
          ),
        )
        .returning();
      if (row && options.readAgain) await tx.delete(announcementReadTable).where(eq(announcementReadTable.announcementId, id));
      return row ?? null;
    });
  }

  // The live posts announced before `before`, as their audience is judged.
  async listAnnouncedBefore(companyId: string, before: Date) {
    return this.db
      .select()
      .from(announcementTable)
      .where(and(eq(announcementTable.companyId, companyId), isNull(announcementTable.deletedAt), lt(announcementTable.announcedAt, before)));
  }

  // The user need not confirm these posts; one they already confirmed stays confirmed.
  async waive(companyId: string, userId: string, announcementIds: readonly string[]) {
    if (!announcementIds.length) return;
    const own = this.db
      .select({
        announcementId: announcementTable.id,
        userId: sql<string>`${userId}::uuid`.as("user_id"),
        readAt: sql<Date>`now()`.as("read_at"),
        waived: sql<boolean>`true`.as("waived"),
      })
      .from(announcementTable)
      .where(and(eq(announcementTable.companyId, companyId), inArray(announcementTable.id, [...announcementIds])));
    await this.db.insert(announcementReadTable).select(own).onConflictDoNothing();
  }

  // Who has opened the post, and when; `waived`: who need not.
  async listReads(announcementId: string) {
    return this.db
      .select({ userId: announcementReadTable.userId, readAt: announcementReadTable.readAt, waived: announcementReadTable.waived })
      .from(announcementReadTable)
      .where(eq(announcementReadTable.announcementId, announcementId));
  }

  async markRead(announcementId: string, userId: string) {
    await this.db.insert(announcementReadTable).values({ announcementId, userId }).onConflictDoNothing();
  }
}

export const announcementRepository = new AnnouncementRepository();
