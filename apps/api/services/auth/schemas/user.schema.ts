import { sql } from "drizzle-orm";
import { pgTable, text, uuid, boolean, integer, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantIndex } from "../../../lib/db/defaults";
import { companyTable } from "./company.schema";
import { departmentTable, branchTable } from "./orgUnit.schema";

export const userTable = pgTable(
  "app_user",
  {
    ...defaultTableColumns,
    // Which company this user belongs to. FK to company.id (same auth DB).
    companyId: uuid("company_id").notNull().references(() => companyTable.id),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull().default(""),
    role: text("role").notNull().default("user"),
    // Where the user sits in the company; both optional. Decides which noticeboards they see.
    departmentId: uuid("department_id").references(() => departmentTable.id),
    branchId: uuid("branch_id").references(() => branchTable.id),
    // The manager the user reports to (a manager or admin of the same company); optional. Sales
    // sends a quote's discount inquiries to its owner's manager (Council Outlay 6, D14).
    reportsToUserId: uuid("reports_to_user_id"),
    // The company in the Customer Database a handling agent's account (role "agent", lib/agentRole) works for: what
    // the agent portal shows it goes by this. A bare uuid (another service's database); null for everybody else.
    agentCustomerId: uuid("agent_customer_id"),
    // A service identity (one per company, "Trucking (system)"): what the system or a haulier
    // causes in other services is sent as this user. It has no password and can never sign in,
    // and it is not shown in user lists or pickers.
    isSystem: boolean("is_system").notNull().default(false),
    // Carried in every token as "tv"; a token with another number is refused. Raised when the
    // password changes or the user is deactivated, which signs them out everywhere.
    tokenVersion: integer("token_version").notNull().default(0),
    // A handling agent's account only: when its owner last set the password themselves (null: one of us typed it, or
    // there is none yet), and when it last signed in. Nothing of the kind is kept of the company's own people.
    passwordOwnAt: timestamp("password_own_at", { withTimezone: true }),
    lastSignedInAt: timestamp("last_signed_in_at", { withTimezone: true }),
  },
  (table) => [
    ...defaultTableIndexes("app_user", table),
    tenantIndex("app_user", table),
    index("app_user_department_id_idx").on(table.departmentId),
    index("app_user_branch_id_idx").on(table.branchId),
    // Login is by email alone (no company context on the login form), so an address
    // maps to exactly one live user. One person = one account = one company; a soft
    // deleted user frees their address for reuse.
    uniqueIndex("app_user_email_unique")
      .on(sql`lower(${table.email})`)
      .where(sql`deleted_at IS NULL`),
    // At most one live service identity per company (created on demand, see ensureSystemUser).
    uniqueIndex("app_user_system_unique")
      .on(table.companyId)
      .where(sql`is_system AND deleted_at IS NULL`),
    // Roles are a fixed set; reject anything else at the DB level too.
    check("app_user_role_check", sql`${table.role} IN ('superadmin', 'admin', 'manager', 'user', 'warehouse', 'agent')`),
    // An agent's account always has its company, and nobody else has one.
    check("app_user_agent_company_check", sql`(${table.role} = 'agent') = (${table.agentCustomerId} IS NOT NULL)`),
  ],
);
