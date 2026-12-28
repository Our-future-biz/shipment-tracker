import { beforeEach, describe, expect, it, vi } from "vitest";

// Publishing the change events the Customer Database owes (customer_event_outbox), against stand-ins for the
// topics and the outbox table.
const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: logger }));
const topics = vi.hoisted(() => ({ customerChanged: { publish: vi.fn() }, contactChanged: { publish: vi.fn() } }));
vi.mock("../../topics", () => topics);
const outbox = vi.hoisted(() => ({ claimDue: vi.fn(), markSent: vi.fn(), markRetry: vi.fn(), markFailed: vi.fn(), unsentHealth: vi.fn(), supersedeFailedBy: vi.fn() }));
vi.mock("../../repositories/customerEventOutbox.repository", () => ({ customerEventOutboxRepository: outbox }));

import { deliverCustomerEvents, timerWarns, warnStaleCustomerEvents } from "../../services/customerEvents.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const row = (over: Record<string, unknown> = {}) => ({ id: "o1", companyId: COMPANY, attempts: 1, topic: "customer-changed", event: { customerId: "c1", companyName: "Alfa Group s.r.o.", deleted: false }, ...over });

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

  // Re-review of system-30: an older failure stayed failed after a newer change of the same record went out,
  // and was warned about every minute although the copies were current.
  it("a change sent makes the same record's older failures obsolete, in its company", async () => {
    outbox.claimDue.mockResolvedValueOnce([row()]);
    outbox.markSent.mockResolvedValueOnce("pending");
    outbox.supersedeFailedBy.mockResolvedValueOnce(2);
    await expect(deliverCustomerEvents("c1")).resolves.toEqual({ sent: 1, retry: 0, failed: 0 });
    expect(outbox.supersedeFailedBy).toHaveBeenCalledWith(COMPANY, "o1");
    expect(outbox.markSent.mock.invocationCallOrder[0]).toBeLessThan(outbox.supersedeFailedBy.mock.invocationCallOrder[0]!);
    expect(logger.info).toHaveBeenCalledWith("customers: older changes not published are superseded", { outboxId: "o1", topic: "customer-changed", superseded: 2 });
  });

  it("a delivery that lost its claim leaves the older failures to the run that settles it", async () => {
    outbox.claimDue.mockResolvedValueOnce([row()]);
    outbox.markSent.mockResolvedValueOnce(null);
    await deliverCustomerEvents("c1");
    expect(outbox.supersedeFailedBy).not.toHaveBeenCalled();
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

// The cron and the minute timer run in the same process in the cloud: one warning a minute, from the cron.
describe("the minute timer", () => {
  it("warns only where the cron does not fire", () => {
    expect([timerWarns({ cloud: "local" }), timerWarns({ cloud: "encore" }), timerWarns({ cloud: "gcp" })]).toEqual([true, false, false]);
  });
});
