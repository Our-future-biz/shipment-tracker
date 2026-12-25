import { sql } from "drizzle-orm";
import { pgTable, text, uuid, bigint, boolean, timestamp, index, uniqueIndex, check, primaryKey } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantIndex } from "../../../lib/db/defaults";
import { companyTable } from "./company.schema";
import { userTable } from "./user.schema";
import { departmentTable, branchTable } from "./orgUnit.schema";

// A noticeboard post. `scope` picks who it is for: "company" is everyone; "audience" is the
// people matching every filled one of country_codes, branch_ids and department_ids - each a list
// of the company's own, a person matching any one entry of a list (an empty list means all of
// them; several may be chosen, owner's answer 22 Nov). Audience posts from before the lists
// were filled in from country_code, branch_id and department_id (auth migration 0025). The older
// "department", "branch" and "country" scopes fill exactly their one single column. The service
// enforces this.
export const announcementTable = pgTable(
  "announcement",
  {
    ...defaultTableColumns,
    companyId: uuid("company_id").notNull().references(() => companyTable.id),
    scope: text("scope").notNull(),
    departmentId: uuid("department_id").references(() => departmentTable.id),
    branchId: uuid("branch_id").references(() => branchTable.id),
    // The country's name; for "audience" posts it is shown, country_code is matched.
    country: text("country"),
    countryCode: text("country_code"),
    // "audience" posts: the countries (codes), branches and departments chosen, each empty for all.
    countryCodes: text("country_codes").array().notNull().default(sql`'{}'::text[]`),
    branchIds: uuid("branch_ids").array().notNull().default(sql`'{}'::uuid[]`),
    departmentIds: uuid("department_ids").array().notNull().default(sql`'{}'::uuid[]`),
    severity: text("severity").notNull().default("info"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    authorId: uuid("author_id").notNull().references(() => userTable.id),
    // When it was last announced: when posted, or when an edit asked everyone to read it again.
    announcedAt: timestamp("announced_at", { withTimezone: true }).notNull().defaultNow(),
    // Who last changed its text or priority after it was posted, and when; null when nobody did.
    editedAt: timestamp("edited_at", { withTimezone: true }),
    editedById: uuid("edited_by_id").references(() => userTable.id),
    // Made by the page for one press of Post: the same press sent twice (its answer lost) stores one notice.
    postKey: uuid("post_key"),
  },
  (table) => [
    ...defaultTableIndexes("announcement", table),
    tenantIndex("announcement", table),
    index("announcement_company_scope_idx").on(table.companyId, table.scope),
    index("announcement_author_id_idx").on(table.authorId),
    index("announcement_department_id_idx").on(table.departmentId),
    index("announcement_branch_id_idx").on(table.branchId),
    index("announcement_edited_by_id_idx").on(table.editedById),
    uniqueIndex("announcement_post_key_unique").on(table.companyId, table.authorId, table.postKey),
    check("announcement_scope_check", sql`${table.scope} IN ('company', 'audience', 'department', 'branch', 'country')`),
    check("announcement_severity_check", sql`${table.severity} IN ('info', 'warning', 'critical')`),
  ],
);

// One row per (post, reader) once the reader has confirmed the post, or need not (`waived`); no row means unread.
export const announcementReadTable = pgTable(
  "announcement_read",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcementTable.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
    // An old post the reader only came to see by joining the company or moving within it: not asked to
    // confirm it, and in nobody's count.
    waived: boolean("waived").notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.announcementId, table.userId] }),
    index("announcement_read_user_id_idx").on(table.userId),
  ],
);

// Documents attached to a post.
export const announcementAttachmentTable = pgTable(
  "announcement_attachment",
  {
    ...defaultTableColumns,
    companyId: uuid("company_id").notNull().references(() => companyTable.id),
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcementTable.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull().default(""),
    fileSize: bigint("file_size", { mode: "number" }).notNull().default(0),
    // File bytes stored as a base64 data URL in Postgres, as customer documents are.
    fileData: text("file_data").notNull(),
  },
  (table) => [
    ...defaultTableIndexes("announcement_attachment", table),
    tenantIndex("announcement_attachment", table),
    index("announcement_attachment_announcement_id_idx").on(table.announcementId),
  ],
);

export type AnnouncementRecord = typeof announcementTable.$inferSelect;
