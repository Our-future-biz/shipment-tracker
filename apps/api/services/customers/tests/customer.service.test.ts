import { beforeEach, describe, expect, it, vi } from "vitest";

const customers = vi.hoisted(() => ({
  getByIdForCompany: vi.fn(),
  updateForCompany: vi.fn(),
  setRollups: vi.fn(),
  updateLocked: vi.fn(),
  softDeleteWithChildren: vi.fn(),
  listDeleted: vi.fn(),
  getDeletedForCompany: vi.fn(),
  restoreWithChildren: vi.fn(),
  findByIco: vi.fn(),
  findDeletedByIco: vi.fn(),
  createForCompany: vi.fn(),
  createWithContact: vi.fn(),
}));
const contacts = vi.hoisted(() => ({
  createInCustomer: vi.fn(),
  getByIdForCompany: vi.fn(),
  updateInCustomer: vi.fn(),
}));
// The debts typed by hand on its Finance tab.
const typedOwedCount = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("../repositories/customerInvoice.repository", () => ({ customerInvoiceRepository: { typedOwedCount } }));
// Logo links are signed with a secret, which needs the Encore runtime.
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("../repositories/customer.repository", () => ({ customerRepository: customers }));
vi.mock("../repositories/contact.repository", () => ({ contactRepository: contacts }));
vi.mock("../services/ares.service", () => ({ aresService: { lookup: vi.fn() } }));
// Publishes what a change owes the services that copy it; the events themselves are written with the change
// (repositories/customerEventOutbox.repository.test.ts) and published in services/customerEvents.service.test.ts.
const publishOwed = vi.hoisted(() => vi.fn());
vi.mock("../services/customerEvents.service", () => ({ deliverCustomerEvents: publishOwed }));
// What failed to be passed on, on a manager's page (services/customerSendAgain.service.test.ts).
vi.mock("../services/customerSendAgain.service", () => ({ customerUnsent: vi.fn(async () => null) }));
const userLookup = vi.hoisted(() => vi.fn());
// The company's users and departments: who sits in Sales (a new customer's sales owner, mock council R12).
const usersList = vi.hoisted(() => vi.fn(async (): Promise<{ users: { id: string; departmentId: string | null }[] }> => ({ users: [] })));
const departmentList = vi.hoisted(() => vi.fn(async (): Promise<{ departments: { id: string; name: string }[] }> => ({ departments: [] })));
// What the shipments, quotes and invoicing services count of a customer before it is deleted.
const uses = vi.hoisted(() => ({
  shipments: vi.fn(async (): Promise<{ count: number; asParty?: { count: number; roles: string[] }; onMasterJobs?: { mczNumbers: string[]; roles: string[] }; asAgent?: { services: number; bookings: number } }> => ({ count: 0 })),
  // The accounts of its people in the handling agent's portal
  agentAccounts: vi.fn(async () => ({ count: 0 })),
  openQuotes: vi.fn(async () => ({ count: 0 })),
  unpaidInvoices: vi.fn(async () => ({ count: 0 })),
  // Accounts Payable: its supplier invoices not paid and not refused
  supplierInvoices: vi.fn(async () => ({ count: 0 })),
  // Trucking: its trips, partner deliveries and haulier invoices still open (mock test TRC-1496)
  trucking: vi.fn(async () => ({ openTrips: 0, openLegs: 0, unpaidInvoices: 0, notInvoiced: 0 })),
}));
vi.mock("~encore/clients", () => ({
  auth: { userLookup, usersList, departmentList, _internalAgentAccountCount: uses.agentAccounts },
  shipments: { _internalCustomerShipmentCount: uses.shipments },
  quotes: { _internalCustomerOpenQuoteCount: uses.openQuotes },
  invoicing: { _internalCustomerUnpaidCount: uses.unpaidInvoices, _internalSupplierOpenInvoiceCount: uses.supplierInvoices },
  trucking: { _internalHaulierOpenWork: uses.trucking },
}));
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: logger }));
// The Encore runtime isn't loaded under vitest; APIError only needs to carry its message here.
vi.mock("encore.dev/api", () => ({
  APIError: {
    notFound: (msg: string) => new Error(msg),
    invalidArgument: (msg: string) => new Error(msg),
    alreadyExists: (msg: string) => Object.assign(new Error(msg), { code: "already_exists" }),
    unavailable: (msg: string) => Object.assign(new Error(msg), { code: "unavailable" }),
    permissionDenied: (msg: string) => Object.assign(new Error(msg), { code: "permission_denied" }),
    failedPrecondition: (msg: string) => Object.assign(new Error(msg), { code: "failed_precondition" }),
    aborted: (msg: string) => Object.assign(new Error(msg), { code: "aborted" }),
  },
}));

import { getTableColumns } from "drizzle-orm";
import { OWNER_NOT_YOURS, assertCustomerCurrencies, customerService, isSalesDepartment, type ExpectedCustomer } from "../services/customer.service";
import { customerTable } from "../schemas/customer.schema";
import { CUSTOMER_LANGUAGES, isCustomerLanguage } from "../interfaces/interfaces";
import { contactService } from "../services/contact.service";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const now = new Date("2026-10-14T08:00:00Z");
const contactRow = (over: Record<string, unknown> = {}) => ({
  id: "k1", customerId: "c1", companyId: COMPANY, name: "Jana Nováková", firstName: "Jana", lastName: "Nováková", email: "", phone: "", role: "Sales", isMain: false,
  createdAt: now, updatedAt: now, deletedAt: null, ...over,
});

beforeEach(() => vi.clearAllMocks());

// A new name or VAT number is written with the row locked, judged against the screening on it (Test Council
// S2-14): the stand-in hands `work` the row as stored, keeps what it writes in `written`, and gives back `saved`.
let written: Record<string, unknown> | null = null;
const lockedWrite = (stored: Record<string, unknown>, saved: unknown) =>
  customers.updateLocked.mockImplementation(async (_id: string, _company: string, work: (row: unknown) => Promise<Record<string, unknown> | null>) => {
    written = await work(stored);
    return saved;
  });
const STORED = { companyName: "Alfa s.r.o.", dic: "CZ12345678", screeningResult: "", screenedDic: "", roles: ["customer"], currency: "CZK", secondaryCurrencies: [], formerNames: [] };

describe("customerService.updateRollups", () => {
  // Not an edit of the company: written so its updatedAt stays, or a supplier terms editor opened before a
  // shipment of it was saved would be refused as changed by someone else.
  it("stores the totals, an empty last activity as no date, without the edit's updatedAt", async () => {
    customers.setRollups.mockResolvedValue(true);
    await customerService.updateRollups("c1", COMPANY, { totalRevenue: 10, totalProfit: 2, totalShipments: 1, lastActivityDate: "" });
    expect(customers.setRollups).toHaveBeenCalledWith("c1", COMPANY, {
      totalRevenue: 10, totalProfit: 2, totalShipments: 1, lastActivityDate: null,
    });
    expect(customers.updateForCompany).not.toHaveBeenCalled();
  });

  it("reports a missing customer", async () => {
    customers.setRollups.mockResolvedValue(false);
    await expect(
      customerService.updateRollups("x", COMPANY, { totalRevenue: 0, totalProfit: 0, totalShipments: 0, lastActivityDate: "2026-01-01" }),
    ).rejects.toThrow("Customer not found");
  });
});

describe("contacts of a customer", () => {
  it("refuse a Czech number (+420) without exactly 9 digits, on add and on edit", async () => {
    customers.getByIdForCompany.mockResolvedValue({ id: "c1" });
    await expect(contactService.create(COMPANY, "c1", { firstName: "Aleš", lastName: "Petrák", phone: "+420 774237000000" })).rejects.toThrow(
      "A Czech phone number (+420) must have exactly 9 digits",
    );
    expect(contacts.createInCustomer).not.toHaveBeenCalled();
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    await expect(contactService.update("k1", COMPANY, { phone: "+420 774 23" })).rejects.toThrow("exactly 9 digits");
    expect(contacts.updateInCustomer).not.toHaveBeenCalled();
  });

  it("can't be added under a customer that isn't live in the company", async () => {
    customers.getByIdForCompany.mockResolvedValue(null);
    await expect(contactService.create(COMPANY, "other-company-customer", { firstName: "X", lastName: "Y" })).rejects.toThrow("Customer not found");
    expect(contacts.createInCustomer).not.toHaveBeenCalled();
  });

  it("are added with defaults, and the API item carries no company or deleted fields", async () => {
    customers.getByIdForCompany.mockResolvedValue({ id: "c1" });
    contacts.createInCustomer.mockResolvedValue(contactRow());
    const item = await contactService.create(COMPANY, "c1", { firstName: " Jana ", lastName: "Nováková", role: "Sales" });
    expect(contacts.createInCustomer).toHaveBeenCalledWith(COMPANY, {
      customerId: "c1", name: "Jana Nováková", firstName: "Jana", lastName: "Nováková", email: "", phone: "", role: "Sales", isMain: false,
    });
    expect(item).not.toHaveProperty("companyId");
    expect(item).not.toHaveProperty("deletedAt");
    expect(item.createdAt).toBe(now.toISOString());
  });

  // Changed: the flag used to be cleared by a call of its own before the write; now the repository
  // clears it in the write's transaction, on the customer the contact is stored under.
  it("making one main clears the flag on its own customer's contacts, not a client-sent one, in the write itself", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow({ customerId: "c1" }));
    contacts.updateInCustomer.mockResolvedValue(contactRow({ isMain: true }));
    await contactService.update("k1", COMPANY, { isMain: true });
    expect(contacts.updateInCustomer).toHaveBeenCalledWith("k1", COMPANY, "c1", { isMain: true });
  });

  it("a new main contact is made in one write with the old one's flag cleared", async () => {
    customers.getByIdForCompany.mockResolvedValue({ id: "c1" });
    contacts.createInCustomer.mockResolvedValue(contactRow({ isMain: true }));
    await contactService.create(COMPANY, "c1", { firstName: "Jana", lastName: "Nováková", isMain: true });
    expect(contacts.createInCustomer).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ customerId: "c1", isMain: true }));
  });

  it("two contacts made main at the same moment: the second is told to reload, never two main contacts", async () => {
    customers.getByIdForCompany.mockResolvedValue({ id: "c1" });
    const oneMain = Object.assign(new Error("duplicate key"), { cause: { code: "23505", constraint: "contact_one_main_per_customer" } });
    contacts.createInCustomer.mockRejectedValueOnce(oneMain);
    await expect(contactService.create(COMPANY, "c1", { firstName: "Jana", lastName: "Nováková", isMain: true })).rejects.toThrow(/made the main one at the same moment/);
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    contacts.updateInCustomer.mockRejectedValueOnce(oneMain);
    await expect(contactService.update("k1", COMPANY, { isMain: true })).rejects.toThrow(/made the main one at the same moment/);
  });

  it("keeps the full name in step when only one part of it changes", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    contacts.updateInCustomer.mockResolvedValue(contactRow());
    await contactService.update("k1", COMPANY, { lastName: "Svobodová" });
    expect(contacts.updateInCustomer).toHaveBeenCalledWith("k1", COMPANY, "c1", { firstName: "Jana", lastName: "Svobodová", name: "Jana Svobodová" });
  });

  it("leaves the name alone when neither part is sent", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    contacts.updateInCustomer.mockResolvedValue(contactRow());
    await contactService.update("k1", COMPANY, { email: "jana@example.cz" });
    expect(contacts.updateInCustomer).toHaveBeenCalledWith("k1", COMPANY, "c1", { email: "jana@example.cz" });
  });

  it("need a first and a last name on add, as a new customer's first contact does", async () => {
    customers.getByIdForCompany.mockResolvedValue({ id: "c1" });
    await expect(contactService.create(COMPANY, "c1", { firstName: "  ", lastName: "Nováková" })).rejects.toThrow(
      "The contact person needs a first and a last name",
    );
    await expect(contactService.create(COMPANY, "c1", { firstName: "Jana", lastName: " ", isMain: true })).rejects.toThrow(
      "The contact person needs a first and a last name",
    );
    expect(contacts.createInCustomer).not.toHaveBeenCalled();
  });

  it("a rename that blanks either part is refused before anything is written or sent", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow());
    await expect(contactService.update("k1", COMPANY, { lastName: "   ", isMain: true })).rejects.toThrow(
      "The contact person needs a first and a last name",
    );
    await expect(contactService.update("k1", COMPANY, { firstName: "", lastName: "Svobodová" })).rejects.toThrow(
      "The contact person needs a first and a last name",
    );
    expect(contacts.updateInCustomer).not.toHaveBeenCalled();
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("an old one-word contact is renamed only with a last name, and keeps its name through other edits", async () => {
    contacts.getByIdForCompany.mockResolvedValue(contactRow({ name: "Jana", lastName: "" }));
    contacts.updateInCustomer.mockResolvedValue(contactRow({ name: "Jana", lastName: "" }));
    await expect(contactService.update("k1", COMPANY, { firstName: "Janička" })).rejects.toThrow("The contact person needs a first and a last name");
    expect(contacts.updateInCustomer).not.toHaveBeenCalled();
    await contactService.update("k1", COMPANY, { email: "jana@example.cz" });
    expect(contacts.updateInCustomer).toHaveBeenCalledWith("k1", COMPANY, "c1", { email: "jana@example.cz" });
    expect(publishOwed).toHaveBeenCalledWith("c1");
  });
});

describe("sales owner", () => {
  const LUKAS = "5d1f6b0e-2c3a-4f4a-9a53-5d0d3a2b6c11";
  const USERS = [{ id: LUKAS, name: "Lukáš Novák", email: "Lukas@OurFuture.biz", role: "user" }];

  it("is a user of the company, stored with the user's e-mail", async () => {
    userLookup.mockResolvedValue({ users: USERS });
    customers.updateForCompany.mockResolvedValue({ id: "c1", createdAt: now, updatedAt: now });
    await customerService.update("c1", COMPANY, "manager", { salesOwnerUserId: LUKAS, status: "Active" });
    expect(customers.updateForCompany).toHaveBeenCalledWith("c1", COMPANY, { status: "Active", salesOwner: "lukas@ourfuture.biz", salesOwnerUserId: LUKAS });
  });

  it("can be removed", async () => {
    customers.updateForCompany.mockResolvedValue({ id: "c1", createdAt: now, updatedAt: now });
    await customerService.update("c1", COMPANY, "manager", { salesOwnerUserId: null });
    expect(customers.updateForCompany).toHaveBeenCalledWith("c1", COMPANY, { salesOwner: "", salesOwnerUserId: null });
    expect(userLookup).not.toHaveBeenCalled();
  });

  it("refuses somebody who is not a user of the company", async () => {
    userLookup.mockResolvedValue({ users: USERS });
    await expect(customerService.update("c1", COMPANY, "manager", { salesOwnerUserId: "9d1f6b0e-2c3a-4f4a-9a53-5d0d3a2b6c11" })).rejects.toThrow(
      "salesOwnerUserId must be a user of the company",
    );
    await expect(customerService.update("c1", COMPANY, "manager", { salesOwnerUserId: "Lukáš" })).rejects.toThrow("salesOwnerUserId must be the id of a user");
    expect(customers.updateForCompany).not.toHaveBeenCalled();
  });
});

// Test Council S7-03: the VAT number decides whether the VAT register's rules apply to what we pay a supplier.
describe("a supplier's VAT number", () => {
  const HAULIER = { ...STORED, roles: ["haulier"] };

  it("is a manager's to clear or change; a customer's stays anyone's", async () => {
    lockedWrite(HAULIER, { id: "c1", createdAt: now, updatedAt: now });
    await expect(customerService.update("c1", COMPANY, "user", { dic: "" })).rejects.toMatchObject({ code: "permission_denied", message: "Only a manager can change the VAT number (DIČ) of a supplier" });
    await expect(customerService.update("c1", COMPANY, "user", { dic: "SK2020123456" })).rejects.toMatchObject({ code: "permission_denied" });
    // The same number typed again (spaces, small letters) is no change.
    written = null;
    await customerService.update("c1", COMPANY, "user", { dic: " cz 12345678 " });
    expect(written).toMatchObject({ dic: " cz 12345678 " });
    for (const role of ["manager", "admin", "superadmin"]) {
      written = null;
      await customerService.update("c1", COMPANY, role, { dic: "" });
      expect(written).toMatchObject({ dic: "" });
    }
    lockedWrite(STORED, { id: "c1", createdAt: now, updatedAt: now });
    written = null;
    await customerService.update("c1", COMPANY, "user", { dic: "" });
    expect(written).toMatchObject({ dic: "" });
  });
});

describe("manager-only fields", () => {
  it("lets a plain user edit the record but not the commercial fields", async () => {
    customers.updateForCompany.mockResolvedValue({ id: "c1", createdAt: now, updatedAt: now });
    await customerService.update("c1", COMPANY, "user", { companyWebsite: "https://x.cz" });
    expect(customers.updateForCompany).toHaveBeenCalledWith("c1", COMPANY, { companyWebsite: "https://x.cz" });
    for (const patch of [{ salesOwnerUserId: null }, { creditLimit: 1000 }, { label: "KEY ACCOUNT" as const }, { paymentTerms: "30 days" }, { riskLevel: "High" as const }, { industry: "Steel" }, { companyName: "Alfa Group s.r.o." }]) {
      await expect(customerService.update("c1", COMPANY, "user", patch)).rejects.toThrow(/Only a manager can change/);
    }
    expect(customers.updateForCompany).toHaveBeenCalledTimes(1);
  });

  it("lets a manager, an admin and a superadmin rename the company, but not a plain user", async () => {
    lockedWrite(STORED, { id: "c1", companyName: "Alfa Group s.r.o.", createdAt: now, updatedAt: now });
    await expect(customerService.update("c1", COMPANY, "user", { companyName: "Alfa Group s.r.o." })).rejects.toMatchObject({ code: "permission_denied" });
    expect(customers.updateLocked).not.toHaveBeenCalled();
    for (const role of ["manager", "admin", "superadmin"]) {
      await customerService.update("c1", COMPANY, role, { companyName: "Alfa Group s.r.o." });
    }
    expect(customers.updateLocked).toHaveBeenCalledTimes(3);
    // The name it leaves is kept, for a screening that matched it (fault 4 of the system-30 run).
    expect(written).toEqual({ companyName: "Alfa Group s.r.o.", formerNames: ["Alfa s.r.o."] });
    expect(customers.updateForCompany).not.toHaveBeenCalled();
  });
});

describe("a rename or another VAT number after a clear screening (Test Council S2-14)", () => {
  const screened = { ...STORED, screeningResult: "clear" };
  const saved = { id: "c1", companyName: "ABC Holding s.r.o.", createdAt: now, updatedAt: now };

  it("takes the clear result off, judged on the row as it is stored under the lock: the company is due to be screened again", async () => {
    lockedWrite(screened, saved);
    await customerService.update("c1", COMPANY, "manager", { companyName: "ABC Holding s.r.o." });
    expect(customers.updateLocked).toHaveBeenCalledWith("c1", COMPANY, expect.any(Function), { announce: true });
    expect(written).toEqual({ companyName: "ABC Holding s.r.o.", screeningResult: "", formerNames: ["Alfa s.r.o."] });
    await customerService.update("c1", COMPANY, "user", { dic: "CZ87654321" });
    expect(written).toEqual({ dic: "CZ87654321", screeningResult: "" });
  });

  it("leaves the screening as it is for the same name written another way, a VAT number added, or a company that matched", async () => {
    lockedWrite(screened, saved);
    await customerService.update("c1", COMPANY, "manager", { companyName: "ALFA s. r. o." });
    expect(written).toEqual({ companyName: "ALFA s. r. o.", formerNames: ["Alfa s.r.o."] });
    lockedWrite({ ...screened, dic: "" }, saved);
    await customerService.update("c1", COMPANY, "user", { dic: "CZ12345678" });
    expect(written).toEqual({ dic: "CZ12345678" });
    lockedWrite({ ...screened, screeningResult: "match" }, saved);
    await customerService.update("c1", COMPANY, "manager", { companyName: "ABC Holding s.r.o." });
    expect(written).toEqual({ companyName: "ABC Holding s.r.o.", formerNames: ["Alfa s.r.o."] });
  });

  it("remembers a VAT number taken off: another one typed in later takes the clear result off, the same one does not", async () => {
    lockedWrite(screened, saved);
    await customerService.update("c1", COMPANY, "user", { dic: "" });
    expect(written).toEqual({ dic: "", screenedDic: STORED.dic });
    const cleared = { ...screened, dic: "", screenedDic: STORED.dic };
    lockedWrite(cleared, saved);
    await customerService.update("c1", COMPANY, "user", { dic: "CZ87654321" });
    expect(written).toEqual({ dic: "CZ87654321", screeningResult: "", screenedDic: "" });
    await customerService.update("c1", COMPANY, "user", { dic: STORED.dic });
    expect(written).toEqual({ dic: STORED.dic, screenedDic: "" });
    // Cleared again while there is none: what was remembered stays.
    await customerService.update("c1", COMPANY, "user", { dic: "" });
    expect(written).toEqual({ dic: "" });
  });

  it("does not lock the row for an edit that is neither the name nor the VAT number", async () => {
    customers.updateForCompany.mockResolvedValue({ id: "c1", createdAt: now, updatedAt: now });
    await customerService.update("c1", COMPANY, "user", { companyWebsite: "https://alfa.cz" });
    expect(customers.updateLocked).not.toHaveBeenCalled();
  });
});

describe("a save over a colleague's change", () => {
  const saved = { id: "c1", companyName: "Alfa s.r.o.", createdAt: now, updatedAt: now };
  const save = (patch: Parameters<typeof customerService.update>[3], expected?: ExpectedCustomer) =>
    customerService.update("c1", COMPANY, "manager", patch, "", { expected });

  it("of the roles is refused, whatever their order; without the roles the page showed it is saved as before", async () => {
    lockedWrite({ ...STORED, roles: ["customer", "haulier"] }, saved);
    await expect(save({ roles: ["haulier"] }, { roles: ["customer"] })).rejects.toMatchObject({
      code: "aborted",
      message: "Someone else changed the roles meanwhile: reload the page and make your change again",
    });
    await save({ roles: ["customer"] }, { roles: ["haulier", "customer"] });
    expect(written).toMatchObject({ roles: ["customer"] });
    // Stored already as sent: nothing of a colleague's is overwritten.
    await save({ roles: ["haulier", "customer"] }, { roles: ["customer"] });
    await save({ roles: ["customer"] });
    expect(customers.updateLocked).toHaveBeenCalledTimes(4);
  });

  it("of the credit limit is refused under the lock; another field saved meanwhile is not", async () => {
    lockedWrite({ ...STORED, creditLimit: 500000 }, saved);
    await expect(save({ creditLimit: 200000 }, { creditLimit: 100000 })).rejects.toMatchObject({
      code: "aborted",
      message: "Someone else changed the credit limit meanwhile: reload the page and make your change again",
    });
    await save({ creditLimit: 200000 }, { creditLimit: 500000 });
    expect(written).toEqual({ creditLimit: 200000 });
    customers.updateForCompany.mockResolvedValue(saved);
    await save({ companyWebsite: "https://alfa.cz" }, { creditLimit: 100000 });
    expect(customers.updateForCompany).toHaveBeenCalledWith("c1", COMPANY, { companyWebsite: "https://alfa.cz" });
  });
});

describe("the language a customer is written to in (reminders and statements)", () => {
  it("is set by a manager, an admin or a superadmin, as the payment terms are", async () => {
    customers.updateForCompany.mockResolvedValue({ id: "c1", language: "cs", createdAt: now, updatedAt: now });
    for (const role of ["manager", "admin", "superadmin"]) {
      await customerService.update("c1", COMPANY, role, { language: "cs" });
    }
    expect(customers.updateForCompany).toHaveBeenCalledTimes(3);
    expect(customers.updateForCompany).toHaveBeenLastCalledWith("c1", COMPANY, { language: "cs" });
  });

  it("is not a plain user's to change", async () => {
    await expect(customerService.update("c1", COMPANY, "user", { language: "en" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(customerService.update("c1", COMPANY, "user", { language: "cs", paymentTerms: "30 days" })).rejects.toThrow(
      "Only a manager can change: paymentTerms, language",
    );
    expect(customers.updateForCompany).not.toHaveBeenCalled();
  });

  it("is Czech or English only (German later)", async () => {
    for (const language of ["de", "CS", "", "cz"]) {
      await expect(customerService.update("c1", COMPANY, "manager", { language: language as "cs" })).rejects.toThrow("The language is Czech (cs) or English (en)");
    }
    expect(customers.updateForCompany).not.toHaveBeenCalled();
    expect(CUSTOMER_LANGUAGES).toEqual(["cs", "en"]);
    expect([isCustomerLanguage("cs"), isCustomerLanguage("en"), isCustomerLanguage("de"), isCustomerLanguage(null)]).toEqual([true, true, false, false]);
  });

  it("is English for every customer until a manager sets it, and the customer's read gives it", async () => {
    const column = getTableColumns(customerTable).language;
    expect([column.default, column.notNull]).toEqual(["en", true]);
    customers.updateForCompany.mockResolvedValue({ id: "c1", language: "en", createdAt: now, updatedAt: now });
    await expect(customerService.update("c1", COMPANY, "user", { companyWebsite: "https://x.cz" })).resolves.toMatchObject({ language: "en" });
  });
});

describe("company analysis set by hand", () => {
  it("stores the overrides trimmed and the registration date as a date, \"\" clearing it", async () => {
    customers.updateForCompany.mockResolvedValue({ id: "c1", createdAt: now, updatedAt: now });
    await customerService.update("c1", COMPANY, "manager", { industry: " Machinery ", riskLevel: "High", registrationDate: "1990-05-12" });
    expect(customers.updateForCompany).toHaveBeenCalledWith("c1", COMPANY, { industry: "Machinery", riskLevel: "High", registrationDate: "1990-05-12" });
    await customerService.update("c1", COMPANY, "manager", { registrationDate: "" });
    expect(customers.updateForCompany).toHaveBeenLastCalledWith("c1", COMPANY, { registrationDate: null });
  });

  it("refuses a registration date that is not a date", async () => {
    await expect(customerService.update("c1", COMPANY, "manager", { registrationDate: "12.5.1990" })).rejects.toThrow("registrationDate must be a date (yyyy-mm-dd)");
    expect(customers.updateForCompany).not.toHaveBeenCalled();
  });
});

describe("customerService.createManual", () => {
  const CONTACT = { firstName: " Hans ", lastName: "Müller", email: "hans.mueller@siemens.com" };
  const SIEMENS = {
    country: "de", companyName: " Siemens AG ", registrationNumber: "HRB 12345", street: "Wittelsbacherplatz 2", city: "München", postalCode: "80333",
    contact: CONTACT,
  };

  it("stores a foreign company as typed, without a VAT ID, as a new prospect with its contact as the main one", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
    await customerService.createManual(COMPANY, "user", SIEMENS);
    expect(customers.createWithContact).toHaveBeenCalledWith(
      COMPANY,
      expect.objectContaining({
        ico: "HRB 12345",
        dic: "",
        companyName: "Siemens AG",
        registeredAddress: "Wittelsbacherplatz 2, 80333 München",
        city: "München",
        country: "DE",
        dataSource: "Manual",
        status: "Prospect",
        label: "TARGET CUSTOMER",
      }),
      { name: "Hans Müller", firstName: "Hans", lastName: "Müller", email: "hans.mueller@siemens.com", phone: "", role: "Logistics Manager", isMain: true },
      { types: ["Registered"], street: "Wittelsbacherplatz 2", city: "München", postalCode: "80333", country: "DE" },
    );
  });

  it("does not look for a duplicate when there is no registration number", async () => {
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
    await customerService.createManual(COMPANY, "user", { ...SIEMENS, registrationNumber: " " });
    expect(customers.findByIco).not.toHaveBeenCalled();
    expect(customers.createWithContact).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ ico: "" }), expect.anything(), expect.anything());
  });

  it("looks for a duplicate in the company's own country only: a German HRB 12345 is no Austrian company's", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
    await customerService.createManual(COMPANY, "user", SIEMENS);
    expect(customers.findByIco).toHaveBeenCalledWith("HRB 12345", "DE", COMPANY);
  });

  it("refuses a registration number the company already has, and a Czech company", async () => {
    customers.findByIco.mockResolvedValue({ id: "c1" });
    await expect(customerService.createManual(COMPANY, "user", SIEMENS)).rejects.toThrow("A customer with this registration number already exists");
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, country: "CZ" })).rejects.toThrow("A Czech company is added from ARES by its IČO");
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });

  it("answers a create that races past the check like the check would, not with a 500", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.createWithContact.mockRejectedValueOnce(Object.assign(new Error("Failed query"), { cause: { code: "23505" } }));
    await expect(customerService.createManual(COMPANY, "user", SIEMENS)).rejects.toThrow("A customer with this registration number already exists");
  });

  it("needs a contact person with a name and an email or a phone", async () => {
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, contact: { firstName: "Hans", lastName: " " } })).rejects.toThrow(
      "The contact person needs a first and a last name",
    );
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, contact: { firstName: "Hans", lastName: "Müller", email: " " } })).rejects.toThrow(
      "The contact person needs an email or a phone number",
    );
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });
});

describe("deleted customers", () => {
  const deletedRow = (over: Record<string, unknown> = {}) => ({
    id: "c1", companyId: COMPANY, ico: "12345678", country: "CZ", companyName: "Alfa s.r.o.", roles: ["customer"], registrationDate: null,
    lastActivityDate: null, logoData: "", createdAt: now, updatedAt: now, deletedAt: now, ...over,
  });

  it("are listed with the date they were deleted", async () => {
    customers.listDeleted.mockResolvedValue([
      { id: "c1", companyName: "Alfa s.r.o.", ico: "12345678", city: "Praha", country: "CZ", label: "STANDARD", status: "Active", deletedAt: now, contactCount: 2, addressCount: 1 },
    ]);
    await expect(customerService.listDeleted(COMPANY)).resolves.toEqual([
      { id: "c1", companyName: "Alfa s.r.o.", ico: "12345678", city: "Praha", country: "CZ", label: "STANDARD", status: "Active", deletedAt: now.toISOString(), contactCount: 2, addressCount: 1 },
    ]);
    expect(customers.listDeleted).toHaveBeenCalledWith(COMPANY);
  });

  it("are restored with what was deleted together with them", async () => {
    customers.getDeletedForCompany.mockResolvedValue(deletedRow());
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockResolvedValue(deletedRow({ deletedAt: null }));
    const item = await customerService.restore("c1", COMPANY);
    // Compared in its own country's register.
    expect(customers.findByIco).toHaveBeenCalledWith("12345678", "CZ", COMPANY);
    expect(customers.restoreWithChildren).toHaveBeenCalledWith("c1", COMPANY, "restore");
    expect(item.id).toBe("c1");
  });

  it("can't be restored when they are not deleted (or of another company)", async () => {
    customers.getDeletedForCompany.mockResolvedValue(null);
    await expect(customerService.restore("c1", COMPANY)).rejects.toThrow("Deleted customer not found");
    expect(customers.restoreWithChildren).not.toHaveBeenCalled();
  });

  it("can't be restored while a live customer has the same registration number", async () => {
    customers.getDeletedForCompany.mockResolvedValue(deletedRow());
    customers.findByIco.mockResolvedValue({ id: "c2", companyName: "Alfa nová s.r.o." });
    await expect(customerService.restore("c1", COMPANY)).rejects.toThrow(
      "Alfa nová s.r.o. already has the registration number 12345678, so Alfa s.r.o. can't be restored",
    );
    expect(customers.restoreWithChildren).not.toHaveBeenCalled();
  });

  it("without a registration number are not compared with anyone", async () => {
    customers.getDeletedForCompany.mockResolvedValue(deletedRow({ ico: "" }));
    customers.restoreWithChildren.mockResolvedValue(deletedRow({ ico: "", deletedAt: null }));
    await customerService.restore("c1", COMPANY);
    expect(customers.findByIco).not.toHaveBeenCalled();
  });
});

describe("deleting a customer that shipments or quotes still name", () => {
  const live = (over: Record<string, unknown> = {}) => ({
    id: "c1", companyId: COMPANY, companyName: "Alfa s.r.o.", label: "STANDARD", roles: ["customer"], registrationDate: null,
    lastActivityDate: null, logoData: "", createdAt: now, updatedAt: now, deletedAt: null, ...over,
  });

  it("is refused while it has live shipments or open quotes, saying how many and what to do; nothing is deleted", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.shipments.mockResolvedValueOnce({ count: 3 });
    uses.openQuotes.mockResolvedValueOnce({ count: 1 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it has 3 shipments and 1 open quote: set it Inactive instead, or first give the shipments another customer and mark the quote Lost",
    });
    expect(uses.shipments).toHaveBeenCalledWith({ customerId: "c1" });
    expect(uses.openQuotes).toHaveBeenCalledWith({ customerId: "c1" });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("is brought back when a colleague picked it while it was being deleted (MJ32)", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    customers.softDeleteWithChildren.mockResolvedValueOnce(live());
    uses.shipments.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("while it has 1 shipment") });
    expect(customers.restoreWithChildren).toHaveBeenCalledWith("c1", COMPANY);
  });

  it("is refused while it is only the Consignee of a live shipment (fault 217)", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.shipments.mockResolvedValueOnce({ count: 0, asParty: { count: 1, roles: ["Consignee"] } });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it is Consignee on 1 shipment: set it Inactive instead, or first name another company as Consignee there",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused while it is only the Consignee of a live master job (MJ31 fault 89)", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.shipments.mockResolvedValueOnce({ count: 0, onMasterJobs: { mczNumbers: ["MCZLCL00000001"], roles: ["Consignee"] } });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it is Consignee on master job MCZLCL00000001: set it Inactive instead, or first name another company as Consignee on the master job",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused while it is a handling agent in Co-Loading, whose people sign in for it", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.shipments.mockResolvedValueOnce({ count: 0, asAgent: { services: 1, bookings: 2 } });
    uses.agentAccounts.mockResolvedValueOnce({ count: 1 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "Alfa s.r.o. can't be deleted while it has 2 bookings waiting in Co-Loading and 1 agent account that can sign in and is the handling agent of 1 Co-Loading service: set it Inactive instead, or first accept or refuse the bookings and deactivate the account in Settings → Users and name another handling agent there",
    });
    expect(uses.agentAccounts).toHaveBeenCalledWith({ customerId: "c1" });
    uses.agentAccounts.mockRejectedValueOnce(new Error("down"));
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("agent accounts") });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused, not done on a guess, when the shipments or the quotes can't be asked", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.openQuotes.mockRejectedValueOnce(new Error("quotes down"));
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "unavailable",
      message: "Could not check whether Alfa s.r.o. still has shipments, open quotes or unpaid invoices, so it was not deleted: try again in a moment",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("is refused while invoicing says it still owes invoices (D24)", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.unpaidInvoices.mockResolvedValueOnce({ count: 2 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it still owes 2 invoices: set it Inactive instead",
    });
    expect(uses.unpaidInvoices).toHaveBeenCalledWith({ customerId: "c1" });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("is refused, not done on a guess, when invoicing can't be asked", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    uses.unpaidInvoices.mockRejectedValueOnce(new Error("invoicing down"));
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "unavailable",
      message: "Could not check whether Alfa s.r.o. still has shipments, open quotes or unpaid invoices, so it was not deleted: try again in a moment",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused while Trucking has open trips or unpaid haulier invoices of it (TRC-1496)", async () => {
    customers.getByIdForCompany.mockResolvedValue(live({ roles: ["haulier"] }));
    uses.trucking.mockResolvedValueOnce({ openTrips: 1, openLegs: 0, unpaidInvoices: 2, notInvoiced: 0 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it has 1 open trip in Trucking and has 2 haulier invoices not paid or rejected in Trucking: set it Inactive instead, or first finish or cancel the trip in Trucking",
    });
    expect(uses.trucking).toHaveBeenCalledWith({ customerId: "c1" });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused while its trips done in Trucking are not invoiced yet", async () => {
    customers.getByIdForCompany.mockResolvedValue(live({ roles: ["haulier"] }));
    uses.trucking.mockResolvedValueOnce({ openTrips: 0, openLegs: 0, unpaidInvoices: 0, notInvoiced: 2 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be deleted while it has 2 trips done in Trucking whose haulier invoice is not entered yet: set it Inactive instead",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("is refused, not done on a guess, when Trucking can't be asked", async () => {
    customers.getByIdForCompany.mockResolvedValue(live({ roles: ["haulier"] }));
    uses.trucking.mockRejectedValueOnce(new Error("trucking down"));
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({
      code: "unavailable",
      message: "Could not check whether Alfa s.r.o. still has open trips or haulier invoices in Trucking, so it was not deleted: try again in a moment",
    });
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("is refused while a supplier invoice of it waits in Accounts Payable, or a debt typed by hand is unpaid", async () => {
    customers.getByIdForCompany.mockResolvedValue(live({ roles: ["supplier"] }));
    uses.supplierInvoices.mockResolvedValueOnce({ count: 1 });
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("1 supplier invoice not paid or refused in Accounts Payable") });
    expect(uses.supplierInvoices).toHaveBeenCalledWith({ customerId: "c1" });
    typedOwedCount.mockResolvedValueOnce(1);
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("1 unpaid invoice entered by hand") });
    expect(typedOwedCount).toHaveBeenCalledWith(COMPANY, "c1");
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });

  it("holds the decline of a new company too, while it waits for approval; an answered one is not asked about", async () => {
    customers.getByIdForCompany.mockResolvedValue(live({ approvalStatus: "pending" }));
    await expect(customerService.assertMayDecline("c1", COMPANY)).resolves.toBeUndefined();
    uses.shipments.mockResolvedValueOnce({ count: 1 });
    await expect(customerService.assertMayDecline("c1", COMPANY)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa s.r.o. can't be declined while it has 1 shipment: approve it instead, or first give the shipment another customer",
    });
    uses.trucking.mockRejectedValueOnce(new Error("trucking down"));
    await expect(customerService.assertMayDecline("c1", COMPANY)).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("so it was not declined") });
    uses.shipments.mockClear();
    for (const over of [{ approvalStatus: "" }, { approvalStatus: "declined", deletedAt: now }]) {
      customers.getByIdForCompany.mockResolvedValue(live(over));
      await expect(customerService.assertMayDecline("c1", COMPANY)).resolves.toBeUndefined();
    }
    expect(uses.shipments).not.toHaveBeenCalled();
  });

  it("goes ahead when nothing names it any more", async () => {
    customers.getByIdForCompany.mockResolvedValue(live());
    customers.softDeleteWithChildren.mockResolvedValue(live({ deletedAt: now }));
    await customerService.softDelete("c1", COMPANY);
    expect(customers.softDeleteWithChildren).toHaveBeenCalledWith("c1", COMPANY);
  });

  it("asks no other service about a customer that isn't live in the company", async () => {
    customers.getByIdForCompany.mockResolvedValue(null);
    await expect(customerService.softDelete("c1", COMPANY)).rejects.toThrow("Customer not found");
    expect(uses.shipments).not.toHaveBeenCalled();
    expect(customers.softDeleteWithChildren).not.toHaveBeenCalled();
  });
});

describe("adding a company the Customer Database has as deleted", () => {
  const CONTACT = { firstName: "Hans", lastName: "Müller", email: "hans@example.de" };
  const SIEMENS = { country: "DE", companyName: "Siemens AG", registrationNumber: "HRB 12345", street: "Wittelsbacherplatz 2", city: "München", postalCode: "80333", contact: CONTACT };

  it("is refused with a pointer to the restore, from ARES by its IČO, before ARES is asked; no duplicate is made", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue({ id: "c1", companyName: "Alfa s.r.o.", approvalDecision: "" });
    await expect(customerService.createFromAres(COMPANY, "user", "12345678", CONTACT)).rejects.toMatchObject({
      code: "already_exists",
      message: "Alfa s.r.o. is in the Customer Database as deleted: a superadmin can restore it under Customer Database → Deleted instead of adding it again",
    });
    expect(customers.findDeletedByIco).toHaveBeenCalledWith("12345678", "CZ", COMPANY);
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });

  it("is refused for a foreign company by its number in its own country's register", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue({ id: "c1", companyName: "Siemens AG", approvalDecision: "" });
    await expect(customerService.createManual(COMPANY, "user", SIEMENS)).rejects.toThrow("Siemens AG is in the Customer Database as deleted");
    expect(customers.findDeletedByIco).toHaveBeenCalledWith("HRB 12345", "DE", COMPANY);
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });

  it("points a declined new supplier to its undo too, and tells a company registering by link only to ask the sender", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue({ id: "c1", companyName: "DANGO s.r.o.", approvalDecision: "declined" });
    await expect(customerService.createFromAres(COMPANY, "user", "12345678", CONTACT)).rejects.toThrow(
      "or a manager can undo its decline under Sales → Managers → Company approval",
    );
    const viaLink = { userId: "u1", quoteNumber: "", viaLink: { requestedBy: "rep@firm.cz" } };
    await expect(customerService.createManual(COMPANY, "", SIEMENS, viaLink)).rejects.toThrow(
      "This company can't be registered through this link: please contact whoever sent it to you",
    );
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });

  it("gives a customer registered by link the link's creator as its sales owner; a supplier none (E13)", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue(null);
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
    const viaLink = { userId: "u1", quoteNumber: "", viaLink: { requestedBy: "rep@firm.cz" } };
    await customerService.createManual(COMPANY, "", { ...SIEMENS, roles: ["customer"] }, viaLink);
    expect(customers.createWithContact).toHaveBeenLastCalledWith(
      COMPANY,
      expect.objectContaining({ salesOwner: "rep@firm.cz", salesOwnerUserId: "u1", approvalStatus: "pending" }),
      expect.anything(),
      expect.anything(),
    );
    await customerService.createManual(COMPANY, "", { ...SIEMENS, roles: ["haulier"] }, viaLink);
    expect(customers.createWithContact.mock.lastCall?.[1]).not.toHaveProperty("salesOwner");
  });

  it("goes ahead when only another country's register has the number deleted", async () => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue(null);
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
    await customerService.createManual(COMPANY, "user", SIEMENS);
    expect(customers.createWithContact).toHaveBeenCalled();
  });
});

describe("a new customer's sales owner (S16)", () => {
  const ME = "7a1f6b0e-2c3a-4f4a-9a53-5d0d3a2b6c11";
  const CONTACT = { firstName: "Hans", lastName: "Müller", email: "hans@example.de" };
  const SIEMENS = { country: "DE", companyName: "Siemens AG", street: "Wittelsbacherplatz 2", city: "München", postalCode: "80333", contact: CONTACT };
  const created = () => customers.createWithContact.mock.lastCall?.[1];

  beforeEach(() => {
    customers.findByIco.mockResolvedValue(null);
    customers.findDeletedByIco.mockResolvedValue(null);
    customers.createWithContact.mockResolvedValue({ id: "c9", createdAt: now, updatedAt: now });
  });

  const SALES = "d-sales";
  const OPERATIONS = "d-ops";
  const sitsIn = (departmentId: string | null) => {
    usersList.mockResolvedValue({ users: [{ id: ME, departmentId }] });
    departmentList.mockResolvedValue({ departments: [{ id: SALES, name: " Air Sales CZ " }, { id: OPERATIONS, name: "Sea export" }] });
  };

  it("is whoever added it when they sit in Sales, stored with their e-mail", async () => {
    sitsIn(SALES);
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "Eva@Firm.cz", role: "user" }] });
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(userLookup).toHaveBeenCalledWith({ ids: [ME] });
    expect(created()).toMatchObject({ salesOwner: "eva@firm.cz", salesOwnerUserId: ME });
  });

  it("is a manager who added it, whatever their department (mock council R12)", async () => {
    sitsIn(OPERATIONS);
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "eva@firm.cz", role: "manager" }] });
    await customerService.createManual(COMPANY, "manager", SIEMENS, undefined, ME);
    expect(created()).toMatchObject({ salesOwner: "eva@firm.cz", salesOwnerUserId: ME });
    expect(usersList).not.toHaveBeenCalled();
  });

  it("is nobody when a user outside Sales added it, or one in no department (mock council R12)", async () => {
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "eva@firm.cz", role: "user" }] });
    sitsIn(OPERATIONS);
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    sitsIn(null);
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    expect(userLookup).not.toHaveBeenCalled();
  });

  it("is nobody for a supplier, a creator who is no user of the company, or a lookup that fails — never a refusal", async () => {
    sitsIn(SALES);
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "eva@firm.cz", role: "manager" }] });
    await customerService.createManual(COMPANY, "manager", { ...SIEMENS, roles: ["haulier"] }, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    userLookup.mockResolvedValue({ users: [] });
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, "not-a-user");
    expect(created()).not.toHaveProperty("salesOwner");
    userLookup.mockRejectedValue(new Error("auth down"));
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    usersList.mockRejectedValueOnce(new Error("auth down"));
    await customerService.createManual(COMPANY, "user", SIEMENS, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
    expect(customers.createWithContact).toHaveBeenCalledTimes(5);
  });

  it("is the one picked in Add customer, or nobody when the pick is cleared (mock council R12)", async () => {
    const PICKED = "9d1f6b0e-2c3a-4f4a-9a53-5d0d3a2b6c11";
    userLookup.mockResolvedValue({ users: [{ id: PICKED, name: "Petr Rep", email: "Petr@Firm.cz", role: "user" }] });
    await customerService.createManual(COMPANY, "manager", { ...SIEMENS, salesOwnerUserId: PICKED }, undefined, ME);
    expect(userLookup).toHaveBeenCalledWith({ ids: [PICKED] });
    expect(created()).toMatchObject({ salesOwner: "petr@firm.cz", salesOwnerUserId: PICKED });
    sitsIn(SALES);
    await customerService.createManual(COMPANY, "manager", { ...SIEMENS, salesOwnerUserId: null }, undefined, ME);
    expect(created()).toMatchObject({ salesOwner: "", salesOwnerUserId: null });
  });

  // System-21 mock council review: who owns a customer is a manager's field - a user who is no manager picks only
  // themself or nobody on Add customer, a manager (or admin) anyone.
  it("lets a user who is no manager pick only themself or nobody", async () => {
    const PICKED = "9d1f6b0e-2c3a-4f4a-9a53-5d0d3a2b6c11";
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "eva@firm.cz", role: "user" }, { id: PICKED, name: "Petr Rep", email: "petr@firm.cz", role: "user" }] });
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, salesOwnerUserId: PICKED }, undefined, ME)).rejects.toMatchObject({
      code: "permission_denied",
      message: OWNER_NOT_YOURS,
    });
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, salesOwnerUserId: PICKED }, undefined, undefined)).rejects.toMatchObject({ code: "permission_denied" });
    expect(customers.createWithContact).not.toHaveBeenCalled();
    await customerService.createManual(COMPANY, "user", { ...SIEMENS, salesOwnerUserId: ME }, undefined, ME);
    expect(created()).toMatchObject({ salesOwner: "eva@firm.cz", salesOwnerUserId: ME });
    await customerService.createManual(COMPANY, "user", { ...SIEMENS, salesOwnerUserId: null }, undefined, ME);
    expect(created()).toMatchObject({ salesOwner: "", salesOwnerUserId: null });
    await customerService.createManual(COMPANY, "admin", { ...SIEMENS, salesOwnerUserId: PICKED }, undefined, ME);
    expect(created()).toMatchObject({ salesOwnerUserId: PICKED });
  });

  it("refuses a pick that is no user of the company, and gives a supplier none whatever was picked", async () => {
    userLookup.mockResolvedValue({ users: [] });
    await expect(customerService.createManual(COMPANY, "user", { ...SIEMENS, salesOwnerUserId: ME }, undefined, ME)).rejects.toThrow(
      "salesOwnerUserId must be a user of the company",
    );
    expect(customers.createWithContact).not.toHaveBeenCalled();
    await customerService.createManual(COMPANY, "manager", { ...SIEMENS, roles: ["haulier"], salesOwnerUserId: ME }, undefined, ME);
    expect(created()).not.toHaveProperty("salesOwner");
  });

  it("tells a Sales department by its name", () => {
    for (const name of ["Sales", " sales CZ ", "Air Sales", "Sales & Marketing"]) expect(isSalesDepartment(name)).toBe(true);
    for (const name of ["Salesforce admin", "Wholesales", "Sea export", "", null, undefined]) expect(isSalesDepartment(name)).toBe(false);
  });

  it("keeps the link's creator for a customer registered by link", async () => {
    userLookup.mockResolvedValue({ users: [{ id: ME, name: "Eva Malá", email: "eva@firm.cz", role: "user" }] });
    const viaLink = { userId: "u1", quoteNumber: "", viaLink: { requestedBy: "rep@firm.cz" } };
    await customerService.createManual(COMPANY, "", SIEMENS, viaLink, ME);
    expect(created()).toMatchObject({ salesOwner: "rep@firm.cz", salesOwnerUserId: "u1" });
    expect(userLookup).not.toHaveBeenCalled();
  });
});

describe("a declined new supplier taken back", () => {
  const declined = (over: Record<string, unknown> = {}) => ({
    id: "c1", companyId: COMPANY, ico: "12345678", companyName: "DANGO s.r.o.", label: "TARGET CUSTOMER", roles: ["haulier"], registrationDate: null,
    lastActivityDate: null, logoData: "", createdAt: now, updatedAt: now, deletedAt: now, approvalStatus: "declined", approvalDecision: "declined", ...over,
  });

  it("comes back with what was deleted with it, waiting again, and the copies are told", async () => {
    customers.getDeletedForCompany.mockResolvedValue(declined());
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockResolvedValue(declined({ deletedAt: null, approvalStatus: "pending", approvalDecision: "" }));
    await customerService.undoDecline("c1", COMPANY);
    expect(customers.restoreWithChildren).toHaveBeenCalledWith("c1", COMPANY, "undoDecline");
    expect(publishOwed).toHaveBeenCalledWith("c1");
  });

  it("only for a company a manager declined and still deleted; a second click is refused", async () => {
    for (const found of [null, declined({ approvalStatus: "", approvalDecision: "" })]) {
      customers.getDeletedForCompany.mockResolvedValue(found);
      await expect(customerService.undoDecline("c1", COMPANY)).rejects.toMatchObject({ code: "failed_precondition" });
    }
    expect(customers.restoreWithChildren).not.toHaveBeenCalled();
    // Taken back by another manager in this very moment: the conditional write finds nothing.
    customers.getDeletedForCompany.mockResolvedValue(declined());
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockResolvedValue(null);
    await expect(customerService.undoDecline("c1", COMPANY)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("is refused while a live company has its registration number", async () => {
    customers.getDeletedForCompany.mockResolvedValue(declined());
    customers.findByIco.mockResolvedValue({ companyName: "DANGO nová s.r.o." });
    await expect(customerService.undoDecline("c1", COMPANY)).rejects.toThrow("DANGO nová s.r.o. already has the registration number 12345678, so DANGO s.r.o. can't be restored");
    expect(customers.restoreWithChildren).not.toHaveBeenCalled();
  });
});

describe("customer change events (shipments, quotes, follow-ups and trucking keep copies of the name)", () => {
  const saved = (over: Record<string, unknown> = {}) => ({
    id: "c1", companyId: COMPANY, companyName: "Alfa s.r.o.", label: "KEY ACCOUNT", roles: ["customer"], registrationDate: null,
    lastActivityDate: null, logoData: "", createdAt: now, updatedAt: now, deletedAt: null, ...over,
  });

  it("a new name is saved with the event it owes, published after the write", async () => {
    // A new name is written with the row locked (Test Council S2-14).
    lockedWrite(STORED, saved({ companyName: "Alfa Group s.r.o." }));
    await customerService.update("c1", COMPANY, "manager", { companyName: "Alfa Group s.r.o.", label: "KEY ACCOUNT" });
    expect(customers.updateLocked).toHaveBeenCalledWith("c1", COMPANY, expect.any(Function), { announce: true });
    expect(publishOwed).toHaveBeenCalledWith("c1");
    expect(customers.updateLocked.mock.invocationCallOrder[0]).toBeLessThan(publishOwed.mock.invocationCallOrder[0]!);
  });

  it("any edit is sent, not only a new name (subscribers skip what is already current)", async () => {
    customers.updateForCompany.mockResolvedValue(saved());
    await customerService.update("c1", COMPANY, "user", { companyWebsite: "https://alfa.cz" });
    expect(publishOwed).toHaveBeenCalledTimes(1);
  });

  it("the name is stored trimmed, and a blank one is refused before anything is written or sent", async () => {
    lockedWrite(STORED, saved());
    await customerService.update("c1", COMPANY, "manager", { companyName: "  Alfa s.r.o. " });
    expect(customers.updateLocked).toHaveBeenCalledWith("c1", COMPANY, expect.any(Function), { announce: true });
    expect(written).toEqual({ companyName: "Alfa s.r.o." });
    vi.clearAllMocks();
    await expect(customerService.update("c1", COMPANY, "manager", { companyName: "   " })).rejects.toThrow("The company name can't be empty");
    expect(customers.updateLocked).not.toHaveBeenCalled();
    expect(customers.updateForCompany).not.toHaveBeenCalled();
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("nothing is sent for a customer that isn't there", async () => {
    customers.updateLocked.mockResolvedValue(null);
    await expect(customerService.update("x", COMPANY, "manager", { companyName: "Beta" })).rejects.toThrow("Customer not found");
    customers.softDeleteWithChildren.mockResolvedValue(null);
    await expect(customerService.softDelete("x", COMPANY)).rejects.toThrow("Customer not found");
    customers.getDeletedForCompany.mockResolvedValue(saved({ deletedAt: now }));
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockResolvedValue(null);
    await expect(customerService.restore("x", COMPANY)).rejects.toThrow("Deleted customer not found");
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("a delete publishes what it owes: the customer's event and one of each contact hidden with it", async () => {
    customers.getByIdForCompany.mockResolvedValue(saved());
    customers.softDeleteWithChildren.mockResolvedValue(saved({ deletedAt: now }));
    await customerService.softDelete("c1", COMPANY);
    expect(publishOwed).toHaveBeenCalledWith("c1");
  });

  it("a restore publishes what it owes; one refused for a clashing registration number is not", async () => {
    customers.getDeletedForCompany.mockResolvedValue(saved({ ico: "12345678", deletedAt: now }));
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockResolvedValue(saved({ ico: "12345678" }));
    await customerService.restore("c1", COMPANY);
    expect(publishOwed).toHaveBeenCalledWith("c1");
    vi.clearAllMocks();
    customers.getDeletedForCompany.mockResolvedValue(saved({ ico: "12345678", deletedAt: now }));
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockRejectedValue(Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "customer_company_country_ico_unique" } }));
    await expect(customerService.restore("c1", COMPANY)).rejects.toThrow("A customer with this registration number already exists");
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("a restore its addresses refuse - two of them the billing address - says so, not that the registration number clashes", async () => {
    customers.getDeletedForCompany.mockResolvedValue(saved({ ico: "12345678", deletedAt: now }));
    customers.findByIco.mockResolvedValue(null);
    customers.restoreWithChildren.mockRejectedValue(
      Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "customer_address_one_billing" } }),
    );
    await expect(customerService.restore("c1", COMPANY)).rejects.toThrow("two of its addresses are its billing address");
    expect(publishOwed).not.toHaveBeenCalled();
  });

  it("the manual form refuses a blank company name too", async () => {
    await expect(
      customerService.createManual(COMPANY, "user", {
        country: "DE", companyName: "   ", street: "Wittelsbacherplatz 2", city: "München", postalCode: "80333",
        contact: { firstName: "Hans", lastName: "Müller", email: "hans@example.de" },
      }),
    ).rejects.toThrow("The company name can't be empty");
    expect(customers.createWithContact).not.toHaveBeenCalled();
  });
});

// Customer Database run, S-09: a currency the app does not bill in is refused; one the customer already has is kept.
describe("assertCustomerCurrencies", () => {
  const had = { currency: "EUR", secondaryCurrencies: ["PLN"] };
  it("refuses an unknown currency, as default or secondary", () => {
    expect(() => assertCustomerCurrencies({ currency: "XYZ", secondaryCurrencies: [] }, had)).toThrow(/XYZ/);
    expect(() => assertCustomerCurrencies({ currency: "EUR", secondaryCurrencies: ["HUF"] }, had)).toThrow(/HUF/);
  });
  it("takes the app's currencies and keeps one the customer already has", () => {
    expect(() => assertCustomerCurrencies({ currency: "USD", secondaryCurrencies: ["CZK", "PLN"] }, had)).not.toThrow();
  });
});
