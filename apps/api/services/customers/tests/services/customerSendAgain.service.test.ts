import { beforeEach, describe, expect, it, vi } from "vitest";

// "Not sent — Send again" on a company's page (review of system-30): a change that failed for good was warned
// about every minute, and nothing could send it again short of editing the database.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { outbox, customers, deliver } = vi.hoisted(() => ({
  outbox: { failedOfCustomer: vi.fn(), requeueFailed: vi.fn(), anyWaiting: vi.fn() },
  customers: { getByIdForCompany: vi.fn() },
  deliver: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
}));
vi.mock("../../repositories/customerEventOutbox.repository", () => ({ customerEventOutboxRepository: outbox }));
vi.mock("../../repositories/customer.repository", () => ({ customerRepository: customers }));
vi.mock("../../services/customerEvents.service", () => ({ deliverCustomerEvents: deliver }));

import { customerUnsent, sendCustomerEventsAgain, unsentState } from "../../services/customerSendAgain.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const ALFA = "00000000-0000-0000-0000-0000000000a1";
const manager = { userID: "u1", companyID: COMPANY, role: "manager" };
const user = { ...manager, role: "user" };
const ERROR = "The change could not be published";

const failed = (id: string, over: Record<string, unknown> = {}) => ({
  id, companyId: COMPANY, customerId: ALFA, subjectId: ALFA, topic: "customer-changed", status: "failed", attempts: 15, lastError: ERROR,
  actingUserId: "", event: { companyId: COMPANY, customerId: ALFA, companyName: "Alfa s.r.o.", label: "STANDARD", deleted: false },
  updatedAt: new Date("2026-12-28T08:00:00Z"), ...over,
});
const contact = (id: string, name: string, deleted = false) =>
  failed(id, { topic: "contact-changed", subjectId: `k-${id}`, event: { companyId: COMPANY, customerId: ALFA, contactId: `k-${id}`, name, email: "", phone: "", deleted } });

beforeEach(() => {
  vi.clearAllMocks();
  customers.getByIdForCompany.mockResolvedValue({ id: ALFA, companyId: COMPANY });
  outbox.failedOfCustomer.mockResolvedValue([]);
  outbox.anyWaiting.mockResolvedValue(false);
  outbox.requeueFailed.mockImplementation(async (_c: string, ids: string[]) => ids.map((id) => ({ id })));
});

describe("what a company could not pass on", () => {
  it("names the company's change and each contact once, with the latest error", () => {
    const rows = [failed("o1"), contact("o2", "Petr Masák"), contact("o3", "Petr Masák"), contact("o4", "Jana Nová", true)];
    rows[3]!.lastError = "Later error";
    rows[3]!.updatedAt = new Date("2026-12-28T09:00:00Z");
    expect(unsentState(rows as never)).toEqual({ count: 4, what: ["company name and account type", "contact Petr Masák", "contact Jana Nová (deleted)"], lastError: "Later error" });
    expect(unsentState([])).toBeNull();
  });

  it("is on a manager's page only, read for the signed-in company and this customer", async () => {
    outbox.failedOfCustomer.mockResolvedValue([failed("o1")]);
    await expect(customerUnsent(COMPANY, ALFA, "user")).resolves.toBeNull();
    expect(outbox.failedOfCustomer).not.toHaveBeenCalled();
    await expect(customerUnsent(COMPANY, ALFA, "manager")).resolves.toEqual({ count: 1, what: ["company name and account type"], lastError: ERROR });
    expect(outbox.failedOfCustomer).toHaveBeenCalledWith(COMPANY, ALFA);
  });
});

describe("sending the failed changes again", () => {
  it("is for managers only", async () => {
    outbox.failedOfCustomer.mockResolvedValue([failed("o1")]);
    await expect(sendCustomerEventsAgain(user, ALFA)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(sendCustomerEventsAgain({ ...manager, role: "warehouse" }, ALFA)).rejects.toMatchObject({ code: "permission_denied" });
    expect(outbox.requeueFailed).not.toHaveBeenCalled();
  });

  it("requeues only this customer's failed rows of the signed-in company, then publishes them at once", async () => {
    outbox.failedOfCustomer.mockResolvedValueOnce([failed("o1"), contact("o2", "Petr Masák")]).mockResolvedValueOnce([]);
    await expect(sendCustomerEventsAgain(manager, ALFA)).resolves.toEqual({ requeued: 2, unsent: null, stillWaiting: false });
    expect(customers.getByIdForCompany).toHaveBeenCalledWith(ALFA, COMPANY);
    expect(outbox.failedOfCustomer.mock.calls).toEqual([[COMPANY, ALFA], [COMPANY, ALFA]]);
    // Published events have no acting user to replace.
    expect(outbox.requeueFailed).toHaveBeenCalledWith(COMPANY, ["o1", "o2"], null);
    expect(deliver).toHaveBeenCalledWith(ALFA);
    expect(outbox.requeueFailed.mock.invocationCallOrder[0]).toBeLessThan(deliver.mock.invocationCallOrder[0]!);
  });

  it("answers with what is still failed afterwards", async () => {
    outbox.failedOfCustomer.mockResolvedValueOnce([failed("o1")]).mockResolvedValueOnce([failed("o1")]);
    await expect(sendCustomerEventsAgain(manager, ALFA)).resolves.toEqual({ requeued: 1, unsent: { count: 1, what: ["company name and account type"], lastError: ERROR }, stillWaiting: false });
  });

  it("says when what was sent again did not go out yet (messaging still down), asked after the try", async () => {
    outbox.failedOfCustomer.mockResolvedValueOnce([failed("o1")]).mockResolvedValueOnce([]);
    outbox.anyWaiting.mockResolvedValue(true);
    await expect(sendCustomerEventsAgain(manager, ALFA)).resolves.toEqual({ requeued: 1, unsent: null, stillWaiting: true });
    expect(outbox.anyWaiting).toHaveBeenCalledWith(COMPANY, ["o1"]);
    expect(deliver.mock.invocationCallOrder[0]).toBeLessThan(outbox.anyWaiting.mock.invocationCallOrder[0]!);
  });

  it("refuses a customer of another company, and one with nothing failed", async () => {
    customers.getByIdForCompany.mockResolvedValueOnce(null);
    await expect(sendCustomerEventsAgain(manager, ALFA)).rejects.toMatchObject({ code: "not_found" });
    expect(outbox.failedOfCustomer).not.toHaveBeenCalled();
    await expect(sendCustomerEventsAgain(manager, ALFA)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(outbox.requeueFailed).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });
});
