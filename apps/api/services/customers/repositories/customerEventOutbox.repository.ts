import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/db";
import { customerEventOutboxTable, type CustomerEventOutboxRecord } from "../schemas/customerEventOutbox.schema";
import type { ContactRecord } from "../schemas/contact.schema";
import type { CustomerRecord } from "../schemas/customer.schema";
import { OutboxRepository } from "../../../lib/outbox/outboxRepository";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const o = customerEventOutboxTable;
// clock_timestamp(), not the transaction's now(): the events of one subject keep their order.
const owed = { actingUserId: "", actingRole: "", createdAt: sql`clock_timestamp()` };

// The events the subjects still wait to have sent are obsolete once a newer one is owed: the services read the
// record as it is, not the event's copy. Cancelled, so the newer one goes out at once instead of waiting for the
// older one's next try - up to an hour after messaging was down. Only the company's own rows, as every query.
async function cancelOlder(tx: Tx, companyId: string, topic: CustomerEventOutboxRecord["topic"], subjectIds: string[]): Promise<void> {
  await tx
    .update(o)
    .set({ status: "cancelled", lockedUntil: null, lastError: "Not sent: a newer change of the same record is", updatedAt: sql`now()` })
    .where(and(eq(o.companyId, companyId), inArray(o.subjectId, subjectIds), eq(o.topic, topic), eq(o.status, "pending")));
}

/** The event a customer's edit, delete (`deleted`) or restore owes the services that copy its name, in the change's own transaction. */
export async function oweCustomerChanged(tx: Tx, row: CustomerRecord, deleted: boolean): Promise<void> {
  const { companyId, id: customerId, companyName, label } = row;
  await cancelOlder(tx, companyId, "customer-changed", [customerId]);
  await tx.insert(o).values({ companyId, customerId, subjectId: customerId, topic: "customer-changed", event: { companyId, customerId, companyName, label, deleted }, ...owed });
}

/** The same for contact people: edited, deleted, or deleted and brought back with their customer. */
export async function oweContactsChanged(tx: Tx, rows: ContactRecord[], deleted: boolean): Promise<void> {
  if (!rows.length) return;
  for (const companyId of new Set(rows.map((r) => r.companyId))) {
    await cancelOlder(tx, companyId, "contact-changed", rows.filter((r) => r.companyId === companyId).map((r) => r.id));
  }
  await tx.insert(o).values(
    rows.map(({ companyId, customerId, id: contactId, name, email, phone }) => ({
      companyId, customerId, subjectId: contactId, topic: "contact-changed" as const, event: { companyId, customerId, contactId, name, email, phone, deleted }, ...owed,
    })),
  );
}

// The change events the Customer Database owes (schemas/customerEventOutbox). Claiming and settling come
// from the shared OutboxRepository; the events of one customer, and of one contact, go out in order.
// Every event is a whole value: the subscribers read the record as it is now, so a newer event of the same
// record that was sent makes an older failed one obsolete (supersedeFailedBy, and "Send again").
class CustomerEventOutboxRepository extends OutboxRepository<typeof customerEventOutboxTable> {
  constructor() {
    super(db, customerEventOutboxTable, "customer_event_outbox", {
      orderKey: "subject_id",
      sentAfterCancelNote: "published just before it was cancelled",
      kindColumn: "topic",
      wholeValueKinds: ["customer-changed", "contact-changed"] satisfies CustomerEventOutboxRecord["topic"][],
    });
  }

  // Takes up to `limit` due rows; with `customerId`, only that customer's and its contacts' (the publish straight after a change).
  async claimDue(limit: number, customerId?: string): Promise<CustomerEventOutboxRecord[]> {
    const ids = await this.claimDueRows(limit, customerId ? sql`AND x.customer_id = ${customerId}` : sql``);
    if (!ids.length) return [];
    return db.select().from(o).where(inArray(o.id, ids)).orderBy(asc(o.createdAt), asc(o.id));
  }

  /** The events of a customer and of its contacts that failed for good, oldest first ("Send again"). */
  async failedOfCustomer(companyId: string, customerId: string): Promise<CustomerEventOutboxRecord[]> {
    return this.failedWhere(companyId, eq(o.customerId, customerId));
  }

  /** Whether any of these events is still to be sent (sent again, but messaging is still down). */
  async anyWaiting(companyId: string, ids: string[]): Promise<boolean> {
    if (!ids.length) return false;
    const [row] = await db
      .select({ id: o.id })
      .from(o)
      .where(and(eq(o.companyId, companyId), inArray(o.id, ids), eq(o.status, "pending"), isNull(o.deletedAt)))
      .limit(1);
    return !!row;
  }
}

export const customerEventOutboxRepository = new CustomerEventOutboxRepository();
