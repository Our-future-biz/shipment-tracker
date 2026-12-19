import { sql } from "drizzle-orm";
import { pgTable, text, uuid, timestamp, uniqueIndex, check } from "drizzle-orm/pg-core";
import { tenantColumns } from "../../../lib/db/defaults";

// The Trucking bell (Owl Council 3, M7): a transport order the haulier rejected on its link, or one
// not confirmed by 14:00 the working day before the pick-up, is a bell line for the user who sent it and
// for the managers. The lines are worked out from the trips each time; only who has seen which
// line and when is kept: a line read stays read until a new event of its kind (a second rejection,
// the pick-up day itself) makes it ring again (Test Council S8-05).
export const truckingBellSeenTable = pgTable(
  "trucking_bell_seen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    userId: uuid("user_id").notNull(),
    tripId: uuid("trip_id").notNull(),
    kind: text("kind").$type<TruckingBellKind>().notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("trucking_bell_seen_unique").on(table.companyId, table.userId, table.tripId, table.kind),
    check("trucking_bell_seen_kind_check", sql`${table.kind} IN ('REJECTED', 'NOT_CONFIRMED', 'SELL_LIST_ENDING', 'ANSWERED')`),
  ],
);

// The mobile a dispatcher gives the hauliers (M7): printed on the transport order with the
// sender's name and e-mail. Our user accounts have no phone number, so Trucking keeps it.
export const truckingDispatcherContactTable = pgTable(
  "trucking_dispatcher_contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ...tenantColumns,
    userId: uuid("user_id").notNull(),
    mobile: text("mobile").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("trucking_dispatcher_contact_unique").on(table.companyId, table.userId)],
);

export type TruckingBellKind = "REJECTED" | "NOT_CONFIRMED" | "SELL_LIST_ENDING" | "ANSWERED";
export type TruckingBellSeenRecord = typeof truckingBellSeenTable.$inferSelect;
