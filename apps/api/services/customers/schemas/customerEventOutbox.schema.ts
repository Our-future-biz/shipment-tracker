import { sql } from "drizzle-orm";
import { pgTable, uuid, text, jsonb, index, check } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { outboxColumns, outboxStatusCheck } from "../../../lib/outbox/outbox.columns";
import type { ContactChangedEvent, CustomerChangedEvent } from "../topics";

export type CustomerEventTopic = "customer-changed" | "contact-changed";

// One `customer-changed` or `contact-changed` event owed by an edit, a delete or a restore, written in
// the change's own transaction and published after the commit (straight away, then by the
// customers-event-outbox cron with retries): the copies in quotes, sales, shipments and trucking always
// hear of it, and the user is never told that a change that was saved has failed.
export const customerEventOutboxTable = pgTable(
  "customer_event_outbox",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    // The customer changed, or the one the contact is filed under: what a change publishes right away.
    customerId: uuid("customer_id").notNull(),
    // The customer or the contact the event is about: its events go out in the order they were made.
    subjectId: uuid("subject_id").notNull(),
    topic: text("topic").$type<CustomerEventTopic>().notNull(),
    event: jsonb("event").$type<CustomerChangedEvent | ContactChangedEvent>().notNull(),
    ...outboxColumns,
  },
  (table) => [
    ...defaultTableIndexes("customer_event_outbox", table),
    tenantIndex("customer_event_outbox", table),
    index("customer_event_outbox_due_idx").on(table.nextAttemptAt).where(sql`status = 'pending'`),
    index("customer_event_outbox_subject_idx").on(table.subjectId, table.createdAt),
    check("customer_event_outbox_topic_check", sql`${table.topic} IN ('customer-changed', 'contact-changed')`),
    outboxStatusCheck("customer_event_outbox_status_check", table),
  ],
);

export type CustomerEventOutboxRecord = typeof customerEventOutboxTable.$inferSelect;
