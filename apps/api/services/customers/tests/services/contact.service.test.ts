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
  createInCustomer: vi.fn(),
  getByIdForCompany: vi.fn(),
  updateInCustomer: vi.fn(),
  softDeleteForCompany: vi.fn(),
}));
vi.mock("../../repositories/contact.repository", () => ({ contactRepository: contacts }));
vi.mock("../../repositories/customer.repository", () => ({ customerRepository: {} }));
const publishOwed = vi.hoisted(() => vi.fn());
vi.mock("../../services/customerEvents.service", () => ({ deliverCustomerEvents: publishOwed }));

import { contactService } from "../../services/contact.service";
import { customerService } from "../../services/customer.service";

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

describe("a contact's phone number", () => {
  it("of a registration sent before the check is taken with its approval; a new contact's is checked", async () => {
    vi.spyOn(customerService, "requireLive").mockResolvedValue({} as Awaited<ReturnType<typeof customerService.requireLive>>);
    contacts.createInCustomer.mockResolvedValue(contactRow({ phone: "+421 090512345" }));
    const person = { firstName: "Petr", lastName: "Masák", phone: "+421 090512345" };
    await expect(contactService.create(COMPANY, "c1", person)).rejects.toThrow("Slovak phone number");
    expect(contacts.createInCustomer).not.toHaveBeenCalled();
    await contactService.create(COMPANY, "c1", person, "+421 090512345");
    expect(contacts.createInCustomer).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ phone: "+421 090512345" }));
  });

  it("saved before the check stays through another edit; a new one is checked", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow({ phone: "+421 090512345" }));
    contacts.updateInCustomer.mockResolvedValue(contactRow());
    await contactService.update("k1", COMPANY, { email: "new@alfa.cz", phone: "+421 090512345" });
    expect(contacts.updateInCustomer).toHaveBeenCalledTimes(1);
    await expect(contactService.update("k1", COMPANY, { phone: "+421 090512346" })).rejects.toThrow("Slovak phone number");
    await expect(contactService.update("k1", COMPANY, { phone: "+420 000000000" })).rejects.toThrow("cannot be all zeros");
    expect(contacts.updateInCustomer).toHaveBeenCalledTimes(1);
  });
});

describe("a contact edited by two people", () => {
  const shown = { firstName: "Petr", lastName: "", email: "petr@alfa.cz", phone: "+420 777 123 456", role: "Logistics Manager" as const, isMain: true };
  const locks = (over: Record<string, unknown>) =>
    contacts.updateInCustomer.mockImplementationOnce(async (_id: string, _company: string, _customer: string, patch: object, check?: (stored: unknown) => void) => {
      check?.(contactRow(over));
      return contactRow({ ...over, ...patch });
    });
  beforeEach(() => contacts.getByIdForCompany.mockResolvedValue(contactRow()));

  it("refuses the later save from a stale page, and lets one through that overwrites nobody", async () => {
    locks({ email: "novy@alfa.cz" });
    await expect(contactService.update("k1", COMPANY, { ...shown, lastName: "Masák" }, shown)).rejects.toMatchObject({
      code: "aborted",
      message: "Someone else changed this contact meanwhile: reload the page and make your change again",
    });
    expect(publishOwed).not.toHaveBeenCalled();
    locks({ updatedAt: new Date() });
    await expect(contactService.update("k1", COMPANY, { ...shown, lastName: "Masák" }, shown)).resolves.toMatchObject({ lastName: "Masák" });
  });

  it("saves as before for a page that sends nothing to compare with", async () => {
    locks({ email: "novy@alfa.cz" });
    await expect(contactService.update("k1", COMPANY, { lastName: "Masák" })).resolves.toMatchObject({ lastName: "Masák" });
  });
});
