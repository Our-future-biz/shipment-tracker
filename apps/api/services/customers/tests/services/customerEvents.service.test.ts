import { beforeEach, describe, expect, it, vi } from "vitest";

// Publishing the change events the Customer Database owes (customer_event_outbox), against stand-ins for the
// topics and the outbox table.
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: logger }));
const topics = vi.hoisted(() => ({ customerChanged: { publish: vi.fn() }, contactChanged: { publish: vi.fn() } }));
vi.mock("../../topics", () => topics);
const outbox = vi.hoisted(() => ({ claimDue: vi.fn(), markSent: vi.fn(), markRetry: vi.fn(), markFailed: vi.fn(), unsentHealth: vi.fn() }));
vi.mock("../../repositories/customerEventOutbox.repository", () => ({ customerEventOutboxRepository: outbox }));

import { deliverCustomerEvents, warnStaleCustomerEvents } from "../../services/customerEvents.service";

const row = (over: Record<string, unknown> = {}) => ({ id: "o1", attempts: 1, topic: "customer-changed", event: { customerId: "c1", companyName: "Alfa Group s.r.o.", deleted: false }, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  outbox.claimDue.mockResolvedValue([]);
});

describe("publishing the owed change events", () => {
  it("sends each on its own topic and settles it", async () => {
    const contact = row({ id: "o2", topic: "contact-changed", event: { contactId: "k1", name: "Petr Masák" } });
    outbox.claimDue.mockResolvedValueOnce([row(), contact]);
    await expect(deliverCustomerEvents("c1")).resolves.toEqual({ sent: 2, retry: 0, failed: 0 });
    expect(outbox.claimDue).toHaveBeenCalledWith(expect.any(Number), "c1");
    expect(topics.customerChanged.publish).toHaveBeenCalledWith(row().event);
    expect(topics.contactChanged.publish).toHaveBeenCalledWith(contact.event);
    expect(outbox.markSent.mock.calls).toEqual([["o1", 1], ["o2", 1]]);
  });

  // SA30-4687: a rename was saved and the user told "Failed to save"; the quotes kept the old name.
  it("a publish that fails never fails the saved change: the event waits and is sent again", async () => {
    outbox.claimDue.mockResolvedValueOnce([row()]);
    topics.customerChanged.publish.mockRejectedValueOnce(new Error("pubsub down"));
    await expect(deliverCustomerEvents("c1")).resolves.toEqual({ sent: 0, retry: 1, failed: 0 });
    expect(outbox.markRetry).toHaveBeenCalledWith("o1", 1, "The change could not be published", expect.any(Date));
    expect(outbox.markSent).not.toHaveBeenCalled();
    // The cron's run a while later.
    outbox.claimDue.mockResolvedValueOnce([row({ attempts: 2 })]);
    await expect(deliverCustomerEvents()).resolves.toEqual({ sent: 1, retry: 0, failed: 0 });
  });

  it("never throws, even when the outbox itself can't be read", async () => {
    outbox.claimDue.mockRejectedValue(new Error("db down"));
    await expect(deliverCustomerEvents("c1")).resolves.toEqual({ sent: 0, retry: 0, failed: 0 });
    expect(logger.error).toHaveBeenCalled();
  });
});

// Review of system-30: an event that failed for good was logged once, and nothing said so after.
describe("the warning about events not published", () => {
  it("counts those failed for good and those waiting too long, and never throws", async () => {
    outbox.unsentHealth.mockResolvedValueOnce({ failed: 2, stalePending: 1, oldestPending: "2026-12-28T08:00:00.000Z" });
    await expect(warnStaleCustomerEvents()).resolves.toBe(3);
    expect(outbox.unsentHealth).toHaveBeenCalledWith(10);
    expect(logger.warn.mock.calls.map(([message, fields]) => [message, fields])).toEqual([
      ["customers: changes of customers and contacts were not published for good", { failed: 2 }],
      ["customers: changes of customers and contacts are waiting longer than expected", { count: 1, oldest: "2026-12-28T08:00:00.000Z", minutes: 10 }],
    ]);
    outbox.unsentHealth.mockRejectedValueOnce(new Error("db down"));
    await expect(warnStaleCustomerEvents()).resolves.toBe(0);
    expect(logger.error).toHaveBeenCalled();
  });
});
