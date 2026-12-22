import { beforeEach, describe, expect, it, vi } from "vitest";

// When a contact edit or delete tells the services that copy the contact (a shipment's Customer's PIC, open
// quotes, …). The service runs for real against stand-ins for the repository, which writes the event with the
// change (../repositories/customerEventOutbox.repository.test.ts), and for the publishing of what is owed.
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../db/db", () => ({ db: {} }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { userLookup: vi.fn() } }));
vi.mock("../../services/ares.service", () => ({ aresService: { lookup: vi.fn() } }));
const contacts = vi.hoisted(() => ({
  getByIdForCompany: vi.fn(),
  updateInCustomer: vi.fn(),
  softDeleteForCompany: vi.fn(),
}));
vi.mock("../../repositories/contact.repository", () => ({ contactRepository: contacts }));
vi.mock("../../repositories/customer.repository", () => ({ customerRepository: {} }));
const publishOwed = vi.hoisted(() => vi.fn());
vi.mock("../../services/customerEvents.service", () => ({ deliverCustomerEvents: publishOwed }));

import { contactService } from "../../services/contact.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const now = new Date("2026-10-26T08:00:00Z");
const contactRow = (over: Record<string, unknown> = {}) => ({
  id: "k1", customerId: "c1", companyId: COMPANY, name: "Petr", firstName: "Petr", lastName: "", email: "petr@alfa.cz", phone: "+420 777 123 456",
  role: "Logistics Manager", isMain: true, createdAt: now, updatedAt: now, deletedAt: null, ...over,
});

beforeEach(() => vi.resetAllMocks());

describe("a contact's change event", () => {
  it("is published for its customer after the write of any edit, a new e-mail as much as a new name", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    contacts.updateInCustomer.mockResolvedValue(contactRow({ name: "Petr Masák", lastName: "Masák" }));
    await contactService.update("k1", COMPANY, { lastName: "Masák" });
    await contactService.update("k1", COMPANY, { email: "petr.masak@alfa.cz" });
    expect(publishOwed.mock.calls).toEqual([["c1"], ["c1"]]);
    expect(contacts.updateInCustomer.mock.invocationCallOrder[0]).toBeLessThan(publishOwed.mock.invocationCallOrder[0]!);
  });

  it("is published after a delete too", async () => {
    contacts.softDeleteForCompany.mockResolvedValue(contactRow({ deletedAt: now }));
    await contactService.softDelete("k1", COMPANY);
    expect(contacts.softDeleteForCompany).toHaveBeenCalledWith("k1", COMPANY);
    expect(publishOwed).toHaveBeenCalledWith("c1");
  });

  it("nothing is sent for a contact that isn't there, or for an edit that is refused", async () => {
    contacts.getByIdForCompany.mockResolvedValue(null);
    await expect(contactService.update("x", COMPANY, { firstName: "Jan" })).rejects.toThrow("Contact not found");
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    contacts.updateInCustomer.mockResolvedValue(null);
    await expect(contactService.update("k1", COMPANY, { firstName: "Jan", lastName: "Masák" })).rejects.toThrow("Contact not found");
    await expect(contactService.update("k1", COMPANY, { phone: "+420 12" })).rejects.toThrow("exactly 9 digits");
    // The event never carries a blank or half name.
    await expect(contactService.update("k1", COMPANY, { firstName: " ", lastName: "Masák" })).rejects.toMatchObject({ code: "invalid_argument" });
    contacts.softDeleteForCompany.mockResolvedValue(null);
    await expect(contactService.softDelete("x", COMPANY)).rejects.toThrow("Contact not found");
    expect(publishOwed).not.toHaveBeenCalled();
  });
});
