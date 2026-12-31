import { boolean, date, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// What one person of a handling agent gets by e-mail about our Co-Loading services (Council Outlay 18, T4), by the id of
// their account; no row: they get it, and have had no daily e-mail yet.
export const coLoadingAgentMailTable = pgTable("co_loading_agent_mail", {
  userId: uuid("user_id").primaryKey(),
  ...tenantColumns,
  // They switched the e-mails off in the portal.
  off: boolean("off").notNull().default(false),
  // The day (Prague) of their last daily e-mail: one a day at most, also when two runs meet.
  digestDay: date("digest_day", { mode: "string" }),
  // What is older than this was in a daily e-mail, or was not wanted by e-mail.
  digestUntil: timestamp("digest_until", { withTimezone: true }),
});
