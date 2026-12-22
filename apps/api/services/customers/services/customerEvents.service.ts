import log from "encore.dev/log";
import { customerEventOutboxRepository } from "../repositories/customerEventOutbox.repository";
import type { CustomerEventOutboxRecord } from "../schemas/customerEventOutbox.schema";
import { contactChanged, customerChanged, type ContactChangedEvent, type CustomerChangedEvent } from "../topics";
import { deliverOutboxRow, runOutboxDelivery, type OutboxHandlers } from "../../../lib/outbox/outboxDelivery";

// The `customer-changed` and `contact-changed` topics, published after commit. A change writes its
// events to customer_event_outbox in its own transaction (customerEventOutbox.repository); after the
// commit they are published (deliverCustomerEvents with the customer's id). What could not be published
// then is retried by the customers-event-outbox cron, so a change that was saved is never reported as failed.

const handlers: OutboxHandlers<CustomerEventOutboxRecord> = {
  async send(row) {
    if (row.topic === "contact-changed") await contactChanged.publish(row.event as ContactChangedEvent);
    else await customerChanged.publish(row.event as CustomerChangedEvent);
  },
  errorText: () => "The change could not be published",
  async onFailed(row, error, err) {
    await customerEventOutboxRepository.markFailed(row.id, row.attempts, error);
    log.error(err, "customers: change not published for good", { outboxId: row.id, topic: row.topic, companyId: row.companyId, subjectId: row.subjectId });
  },
  async onRetry(row, error, nextAttemptAt, err) {
    await customerEventOutboxRepository.markRetry(row.id, row.attempts, error, nextAttemptAt);
    log.warn("customers: change will be published again", { outboxId: row.id, topic: row.topic, error: err instanceof Error ? err.message : String(err) });
  },
  async onSent(row) {
    await customerEventOutboxRepository.markSent(row.id, row.attempts);
  },
};

/** Publishes what is due (with a customer id, only that customer's and its contacts' events). Never throws. */
export async function deliverCustomerEvents(customerId?: string) {
  return runOutboxDelivery({
    claim: (limit) => customerEventOutboxRepository.claimDue(limit, customerId),
    deliver: (row) => deliverOutboxRow(row, handlers),
    onError: (err) => log.error(err, "customers: event publish run failed"),
  });
}

const TICK_MS = 60_000;
let started = false;

// Encore cron jobs do not fire under `encore run`, so a minute timer does the same job locally.
export function startCustomerEventTimer(): void {
  if (started || process.env.VITEST) return;
  started = true;
  setInterval(() => void deliverCustomerEvents(), TICK_MS).unref();
}
