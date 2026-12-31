import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { userTable } from "./user.schema";

// How a handling agent gets its password (Council Outlay 18, S1): a one-time link, so none of us ever knows it. Only
// the SHA-256 of the token is stored. A newer link of the same account ends the older ones. Rows are kept: they say
// who of us made a link and when it was used.
export const agentPasswordLinkTable = pgTable(
  "agent_password_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ...tenantColumns,
    userId: uuid("user_id")
      .notNull()
      .references(() => userTable.id),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** The password was set through it. */
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** A newer link took its place. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
  },
  (table) => [
    tenantIndex("agent_password_link", table),
    uniqueIndex("agent_password_link_hash_unique").on(table.tokenHash),
    index("agent_password_link_user_idx").on(table.userId),
    check("agent_password_link_hash_check", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

// The code e-mailed to a handling agent after the right password (S5), asked only once the server can e-mail. One per
// account: a new one takes the place of the last. `token_hash`: what the page that typed the password holds;
// `code_hash`: the six digits hashed together with that token, so the row alone does not give them away.
export const agentSignInCodeTable = pgTable(
  "agent_sign_in_code",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => userTable.id),
    tokenHash: text("token_hash").notNull(),
    codeHash: text("code_hash").notNull(),
    /** The account's token version when the password was typed: a new password meanwhile voids the code. */
    tokenVersion: integer("token_version").notNull(),
    tries: integer("tries").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex("agent_sign_in_code_hash_unique").on(table.tokenHash)],
);

export type AgentPasswordLinkRecord = typeof agentPasswordLinkTable.$inferSelect;
export type AgentSignInCodeRecord = typeof agentSignInCodeTable.$inferSelect;
