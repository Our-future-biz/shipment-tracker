import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const userLookup = vi.hoisted(() => vi.fn());
const termsSet = vi.hoisted(() => vi.fn());
const termsList = vi.hoisted(() => vi.fn());
const termsGet = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({
  auth: { userLookup },
  trucking: { _internalHaulierTermsSet: termsSet, _internalHaulierTermsList: termsList, _internalHaulierTermsGet: termsGet },
}));
const repo = vi.hoisted(() => ({ updateForCompany: vi.fn(), getByIdForCompany: vi.fn(), updateLocked: vi.fn() }));
vi.mock("../repositories/customer.repository", () => ({ customerRepository: repo }));

import { MAX_CONFIRMATION, MAX_CONFIRMED_BY, supplierTermsService } from "../services/supplierTerms.service";

const MANAGER = { userID: "u1", role: "manager" };
// Who changes a supplier's roles, as customerService.update reads them before the row is locked.
const JANA = { userId: "u1", by: "jana@ourfuture.biz" };
const input = (over = {}) => ({
  paymentDays: 30,
  currency: "eur",
  vatUnreliable: false,
  bankAccountPublished: true,
  vatCheckedAt: "2026-11-01",
  bankAccounts: ["CZ65 0800 0000 1920 0014 5399"],
  // How the added account was confirmed, and by whom (Owl Council 3, F2·H1·C6).
  bankAccountConfirmation: "Called back +420 601 222 333, the number on our framework agreement",
  bankAccountConfirmedBy: "Jana Nováková",
  ...over,
});
// A company whose terms were never set: every one as a new company has it.
const company = (over: Record<string, unknown> = {}) => ({
  ...fullRow(), id: "c1", roles: ["haulier"], supplierPaymentDays: null, supplierCurrency: null, supplierVatUnreliable: false,
  supplierBankAccountPublished: false, supplierVatCheckedAt: null, supplierBankAccounts: [] as string[], ...over,
});

// The row the locked save reads, and what it wrote (undefined when nothing).
let current: ReturnType<typeof company>;
let written: Record<string, unknown> | null | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  userLookup.mockResolvedValue({ users: [{ id: "u1", email: "Jana@OurFuture.biz" }] });
  current = company();
  written = undefined;
  termsSet.mockResolvedValue(undefined);
  termsGet.mockResolvedValue({ haulier: null });
  repo.updateForCompany.mockImplementation(async () => ({ ...fullRow() }));
  // The row read before the lock: the same as the lock reads it, unless a test changes it in between.
  repo.getByIdForCompany.mockImplementation(async () => current);
  repo.updateLocked.mockImplementation(async (_id: string, _company: string, work: (row: unknown) => Promise<Record<string, unknown> | null>) => {
    written = await work(current);
    return { ...fullRow(), ...(written ?? {}) };
  });
});

// A stored customer as the update returns it (the mapper reads every column).
const fullRow = () => ({
  id: "c1", companyId: "co", ico: "", dic: "", companyName: "Kovo", legalForm: "", registeredAddress: "", city: "", country: "CZ", companyStatus: "",
  registrationDate: null, nace: "", industry: "", typicalCargo: "", stability: "", riskLevel: "", dataSource: "ARES", lastRegistryUpdate: "",
  status: "Prospect", salesOwner: "", salesOwnerUserId: null, label: "TARGET CUSTOMER", creditLimit: 0, currency: "EUR", secondaryCurrencies: [],
  paymentTerms: "", freightPaymentTerms: "", dutyPaymentTerms: "", roles: ["haulier"], companyWebsite: "", logoData: "", logoSource: "", logoUpdatedAt: "",
  totalRevenue: 0, totalProfit: 0, totalShipments: 0, lastActivityDate: null, supplierRating: null, supplierRatingReason: "", supplierRatingBy: "",
  supplierRatingByUserId: null, supplierRatingAt: null, supplierPaymentDays: 30, supplierCurrency: "EUR", supplierVatUnreliable: false,
  supplierBankAccountPublished: true, supplierVatCheckedAt: "2026-11-01", supplierBankAccounts: ["19-2000145399/0800"], supplierBankAccountsChangedAt: null,
  supplierBankAccountsChangedByUserId: null, supplierBankAccountsChangedBy: "", supplierBankAccountsConfirmation: "", supplierBankAccountsConfirmedBy: "",
  createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
});

describe("a supplier's terms and checks", () => {
  // Mock test TRC-1486: two editors open the terms; the second save, made from the older terms, would drop the account
  // the first one added. Sent with the company's updatedAt as read, it is refused when the company changed since.
  it("refuse a save made from terms someone changed meanwhile, before Trucking gets anything", async () => {
    const read = new Date("2026-12-15T10:40:00.123Z");
    current = company({ supplierPaymentDays: 30, supplierCurrency: "CZK", supplierBankAccounts: ["19-2000145399/0800", "5000000003/0800"], updatedAt: new Date("2026-12-15T10:41:00.456Z") });
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ paymentDays: 20, currency: "CZK", bankAccounts: ["19-2000145399/0800"], updatedAt: read.toISOString() }))).rejects.toMatchObject({
      code: "aborted",
      message: "These terms were changed by someone else. Reload and try again.",
    });
    expect(termsSet).not.toHaveBeenCalled();
    expect(written).toBeUndefined();
    // Read after that save: it goes through.
    current = { ...current, updatedAt: read };
    await supplierTermsService.set("co", "c1", MANAGER, input({ paymentDays: 20, currency: "CZK", bankAccounts: ["19-2000145399/0800", "5000000003/0800"], updatedAt: read.toISOString() }));
    expect(written).toMatchObject({ supplierPaymentDays: 20, supplierBankAccounts: ["19-2000145399/0800", "5000000003/0800"] });
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ updatedAt: "yesterday" }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("are a manager's to change, before anything is read", async () => {
    for (const role of ["user", ""]) {
      await expect(supplierTermsService.set("co", "c1", { userID: "u2", role }, input())).rejects.toThrow(/Only a manager/);
    }
    expect(repo.updateLocked).not.toHaveBeenCalled();
  });

  it("are stored clean: whole days 0–365, a currency code, a real date, valid accounts normalised and each once", async () => {
    for (const bad of [{ paymentDays: 30.5 }, { paymentDays: 400 }, { currency: "euro" }, { vatCheckedAt: "1.11.2026" }, { bankAccounts: ["123/45"] }]) {
      await expect(supplierTermsService.set("co", "c1", MANAGER, input(bad))).rejects.toThrow();
    }
    await supplierTermsService.set("co", "c1", MANAGER, input({ bankAccounts: ["CZ65 0800 0000 1920 0014 5399", "19-2000145399/0800"] }));
    expect(written).toEqual(expect.objectContaining({ supplierCurrency: "EUR", supplierVatCheckedAt: "2026-11-01", supplierBankAccounts: ["19-2000145399/0800"] }));
  });

  it("are only a supplier's, and a haulier is paid in CZK or EUR by days set", async () => {
    current = company({ roles: ["customer"] });
    await expect(supplierTermsService.set("co", "c1", MANAGER, input())).rejects.toThrow(/Only a supplier/);
    current = company();
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ currency: "USD" }))).rejects.toThrow(/CZK or EUR/);
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ currency: "" }))).rejects.toThrow(/CZK or EUR/);
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ paymentDays: null }))).rejects.toThrow(/needs its payment days/);
    expect(termsSet).not.toHaveBeenCalled();
    current = company({ roles: ["shipping_line"] });
    await supplierTermsService.set("co", "c1", MANAGER, input({ currency: "USD" }));
    expect(written).toEqual(expect.objectContaining({ supplierCurrency: "USD" }));
  });

  it("of another supplier may leave the payment days and currency unset (K7)", async () => {
    current = company({ roles: ["rail_operator"] });
    await supplierTermsService.set("co", "c1", MANAGER, input({ paymentDays: null, currency: "" }));
    expect(written).toEqual(expect.objectContaining({ supplierPaymentDays: null, supplierCurrency: null }));
  });

  it("refuse a VAT register check after today (Prague's day)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 23:30 UTC on 3 Nov is already 4 Nov in Prague.
    vi.setSystemTime(new Date("2026-11-03T23:30:00Z"));
    await supplierTermsService.set("co", "c1", MANAGER, input({ vatCheckedAt: "2026-11-04" }));
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ vatCheckedAt: "2026-11-05" }))).rejects.toThrow(/after today/);
  });

  it("of a haulier go to Trucking first, with an added account stamped by who and when; nothing is kept if Trucking cannot take them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-04T09:00:00Z"));
    await supplierTermsService.set("co", "c1", MANAGER, input());
    expect(termsSet).toHaveBeenCalledWith({
      customerId: "c1",
      terms: { paymentDays: 30, currency: "EUR", vatUnreliable: false, bankAccountPublished: true, vatCheckedAt: "2026-11-01", bankAccounts: ["19-2000145399/0800"] },
      bankAccountsChange: {
        at: "2026-11-04T09:00:00.000Z",
        byUserId: "u1",
        by: "jana@ourfuture.biz",
        how: "Called back +420 601 222 333, the number on our framework agreement",
        confirmedBy: "Jana Nováková",
      },
      byName: "jana@ourfuture.biz",
    });
    expect(written).toEqual(expect.objectContaining({
      supplierBankAccountsChangedBy: "jana@ourfuture.biz",
      supplierBankAccountsChangedAt: new Date("2026-11-04T09:00:00Z"),
      supplierBankAccountsConfirmation: "Called back +420 601 222 333, the number on our framework agreement",
      supplierBankAccountsConfirmedBy: "Jana Nováková",
    }));

    written = undefined;
    termsSet.mockRejectedValue(new Error("trucking down"));
    await expect(supplierTermsService.set("co", "c1", MANAGER, input())).rejects.toThrow("trucking down");
    expect(written).toBeUndefined();
  });

  it("do not start the hold when no account is added, and do not go to Trucking for a supplier that is no haulier", async () => {
    current = company({ roles: ["rail_operator"], supplierBankAccounts: ["19-2000145399/0800"] });
    await supplierTermsService.set("co", "c1", MANAGER, input({ bankAccounts: [] }));
    expect(termsSet).not.toHaveBeenCalled();
    expect(termsGet).not.toHaveBeenCalled();
    expect(written).not.toHaveProperty("supplierBankAccountsChangedAt");
  });
});

describe("a new bank account's confirmation (Owl Council 3, F2·H1·C6)", () => {
  it("is needed whenever a save adds an account, for a haulier and for any other supplier: nothing is sent or kept without it", async () => {
    for (const roles of [["haulier"], ["rail_operator"]]) {
      current = company({ roles });
      for (const missing of [{ bankAccountConfirmation: "" }, { bankAccountConfirmedBy: "   " }, { bankAccountConfirmation: undefined, bankAccountConfirmedBy: undefined }]) {
        await expect(supplierTermsService.set("co", "c1", MANAGER, input(missing))).rejects.toThrow(/needs its confirmation: say how it was confirmed .* and who confirmed it/);
      }
    }
    expect(termsSet).not.toHaveBeenCalled();
    expect(written).toBeUndefined();
  });

  it("is not asked when no account is added: the same accounts, or one taken off", async () => {
    current = company({ supplierPaymentDays: 30, supplierBankAccounts: ["19-2000145399/0800", "DE89370400440532013000"] });
    await supplierTermsService.set("co", "c1", MANAGER, input({ bankAccountConfirmation: undefined, bankAccountConfirmedBy: undefined, bankAccounts: ["19-2000145399/0800"] }));
    expect(termsSet).toHaveBeenCalledWith(expect.objectContaining({ bankAccountsChange: null }));
    expect(written).not.toHaveProperty("supplierBankAccountsConfirmation");
  });

  it("is kept trimmed, at most 300 characters for how and 120 for who", async () => {
    await supplierTermsService.set("co", "c1", MANAGER, input({ bankAccountConfirmation: "  Called back the known number  ", bankAccountConfirmedBy: " Eva " }));
    expect(written).toEqual(expect.objectContaining({ supplierBankAccountsConfirmation: "Called back the known number", supplierBankAccountsConfirmedBy: "Eva" }));
    expect(termsSet.mock.calls[0][0].bankAccountsChange).toMatchObject({ how: "Called back the known number", confirmedBy: "Eva" });
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ bankAccountConfirmation: "x".repeat(301) }))).rejects.toThrow(/at most 300/);
    await expect(supplierTermsService.set("co", "c1", MANAGER, input({ bankAccountConfirmedBy: "x".repeat(121) }))).rejects.toThrow(/at most 120/);
  });
});

describe("a haulier whose terms were never saved here (K1)", () => {
  const truckingCopy = {
    paymentDays: 14, currency: "EUR", vatUnreliable: true, bankAccountPublished: true, vatCheckedAt: "2026-09-01",
    bankAccounts: ["19-2000145399/0800"],
    bankAccountsChange: { at: "2026-10-01T08:00:00.000Z", byUserId: "u9", by: "petr@ourfuture.biz", how: "Called back the dispatcher we know", confirmedBy: "Petr" },
  };

  it("starts from Trucking's copy on the first save: an account Trucking lists is not new, and when it was added there stays", async () => {
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    await supplierTermsService.set("co", "c1", MANAGER, input({ paymentDays: 21, vatUnreliable: true, fromTrucking: true }));
    expect(termsGet).toHaveBeenCalledWith({ customerId: "c1" });
    expect(termsSet).toHaveBeenCalledWith(expect.objectContaining({ bankAccountsChange: null }));
    expect(written).toEqual(expect.objectContaining({
      supplierPaymentDays: 21,
      supplierVatUnreliable: true,
      supplierBankAccountsChangedAt: new Date("2026-10-01T08:00:00.000Z"),
      supplierBankAccountsChangedBy: "petr@ourfuture.biz",
      // How Trucking's account was confirmed is kept too: no account is new, so none is asked.
      supplierBankAccountsConfirmation: "Called back the dispatcher we know",
      supplierBankAccountsConfirmedBy: "Petr",
    }));
  });

  it("reads Trucking's copy before the row is locked, never while the lock is held", async () => {
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    let locked = false;
    repo.updateLocked.mockImplementation(async (_id: string, _company: string, work: (row: unknown) => Promise<Record<string, unknown> | null>) => {
      locked = true;
      written = await work(current);
      locked = false;
      return { ...fullRow(), ...(written ?? {}) };
    });
    termsGet.mockImplementation(async () => {
      expect(locked).toBe(false);
      return { haulier: truckingCopy };
    });
    await supplierTermsService.set("co", "c1", MANAGER, input({ fromTrucking: true }));
    expect(termsGet).toHaveBeenCalledTimes(1);
    expect(written).toEqual(expect.objectContaining({ supplierBankAccountsChangedBy: "petr@ourfuture.biz" }));
  });

  it("re-checks under the lock: saved meanwhile it no longer starts from Trucking's copy; made a haulier meanwhile it is tried again", async () => {
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    // Read with nothing saved; by the time the row is locked another manager saved its terms.
    repo.getByIdForCompany.mockResolvedValueOnce(company());
    current = company({ supplierPaymentDays: 30, supplierBankAccounts: ["19-2000145399/0800"] });
    await supplierTermsService.set("co", "c1", MANAGER, input({ fromTrucking: true }));
    expect(written).not.toHaveProperty("supplierBankAccountsChangedBy", "petr@ourfuture.biz");

    // Read as a rail operator; a haulier with nothing saved when the row is locked: Trucking's copy was never read.
    written = undefined;
    termsGet.mockClear();
    repo.getByIdForCompany.mockResolvedValueOnce(company({ roles: ["rail_operator"] }));
    current = company();
    await expect(supplierTermsService.set("co", "c1", MANAGER, input())).rejects.toMatchObject({ code: "aborted" });
    expect(termsSet).toHaveBeenCalledTimes(1);
    expect(written).toBeUndefined();
  });

  it("says a supplier that is gone is not found, before Trucking is asked", async () => {
    repo.getByIdForCompany.mockResolvedValueOnce(null);
    await expect(supplierTermsService.set("co", "c1", MANAGER, input())).rejects.toMatchObject({ code: "not_found" });
    expect(termsGet).not.toHaveBeenCalled();
    expect(repo.updateLocked).not.toHaveBeenCalled();
  });

  it("refuses a first save made from values the page did not show: Trucking holds terms it could not read then", async () => {
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    await expect(supplierTermsService.set("co", "c1", MANAGER, input())).rejects.toMatchObject({ code: "failed_precondition" });
    expect(termsSet).not.toHaveBeenCalled();
    expect(written).toBeUndefined();
  });

  it("counts terms as saved here once any of them is set, not only the payment days (K7)", async () => {
    current = company({ supplierVatUnreliable: true, supplierBankAccounts: ["19-2000145399/0800"] });
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    await supplierTermsService.set("co", "c1", MANAGER, input());
    expect(termsGet).not.toHaveBeenCalled();
  });

  it("asks Trucking only while nothing was saved here", async () => {
    current = company({ supplierPaymentDays: 30, supplierBankAccounts: ["19-2000145399/0800"] });
    await supplierTermsService.set("co", "c1", MANAGER, input());
    expect(termsGet).not.toHaveBeenCalled();
    expect(termsSet).toHaveBeenCalledWith(expect.objectContaining({ bankAccountsChange: null }));
  });

  it("are shown as Trucking holds them, until they are saved here", async () => {
    const item = (over: Record<string, unknown> = {}) => ({ id: "c1", roles: ["haulier"], supplierTerms: { paymentDays: null, currency: null, vatUnreliable: false, bankAccountPublished: false, vatCheckedAt: "", bankAccounts: [], bankAccountsChangedAt: null, bankAccountsChangedBy: "", bankAccountsConfirmation: "", bankAccountsConfirmedBy: "" }, ...over }) as never;
    termsGet.mockResolvedValue({ haulier: truckingCopy });
    expect(await supplierTermsService.shown(item())).toEqual({
      fromTrucking: true,
      truckingUnavailable: false,
      terms: {
        paymentDays: 14, currency: "EUR", vatUnreliable: true, bankAccountPublished: true, vatCheckedAt: "2026-09-01",
        bankAccounts: ["19-2000145399/0800"], bankAccountsChangedAt: "2026-10-01T08:00:00.000Z", bankAccountsChangedBy: "petr@ourfuture.biz",
        bankAccountsConfirmation: "Called back the dispatcher we know", bankAccountsConfirmedBy: "Petr",
      },
    });
    // No Trucking profile, Trucking out of reach, another supplier: the Customer Database's own.
    termsGet.mockResolvedValue({ haulier: null });
    expect((await supplierTermsService.shown(item())).fromTrucking).toBe(false);
    termsGet.mockRejectedValue(new Error("down"));
    expect(await supplierTermsService.shown(item())).toMatchObject({ fromTrucking: false, truckingUnavailable: true });
    termsGet.mockClear();
    expect((await supplierTermsService.shown(item({ roles: ["rail_operator"] }))).fromTrucking).toBe(false);
    // Saved here (an unreliable payer, no days yet): its own, whatever Trucking holds.
    const saved = item({ supplierTerms: { paymentDays: null, currency: null, vatUnreliable: true, bankAccountPublished: false, vatCheckedAt: "", bankAccounts: [], bankAccountsChangedAt: null, bankAccountsChangedBy: "" } });
    expect(await supplierTermsService.shown(saved)).toMatchObject({ fromTrucking: false, truckingUnavailable: false, terms: { vatUnreliable: true } });
    expect(termsGet).not.toHaveBeenCalled();
  });
});

describe("a supplier that becomes a haulier (K3)", () => {
  const railOperator = (over: Record<string, unknown> = {}) =>
    company({
      roles: ["rail_operator"], supplierPaymentDays: 45, supplierCurrency: "EUR", supplierBankAccountPublished: true, supplierVatCheckedAt: "2026-10-10",
      supplierBankAccounts: ["19-2000145399/0800"], supplierBankAccountsConfirmation: "Called back the number we had", supplierBankAccountsConfirmedBy: "Eva", ...over,
    }) as never;

  it("sends its terms to Trucking first, every account on the 30-day hold, with how the account was confirmed here", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-04T09:00:00Z"));
    const stamp = await supplierTermsService.beforeRolesChange(railOperator(), ["rail_operator", "haulier"], JANA);
    expect(termsSet).toHaveBeenCalledWith({
      customerId: "c1",
      terms: { paymentDays: 45, currency: "EUR", vatUnreliable: false, bankAccountPublished: true, vatCheckedAt: "2026-10-10", bankAccounts: ["19-2000145399/0800"] },
      bankAccountsChange: { at: "2026-11-04T09:00:00.000Z", byUserId: "u1", by: "jana@ourfuture.biz", how: "Called back the number we had", confirmedBy: "Eva" },
      byName: "jana@ourfuture.biz",
    });
    expect(stamp).toEqual({
      supplierBankAccountsChangedAt: new Date("2026-11-04T09:00:00Z"),
      supplierBankAccountsChangedByUserId: "u1",
      supplierBankAccountsChangedBy: "jana@ourfuture.biz",
      supplierBankAccountsConfirmation: "Called back the number we had",
      supplierBankAccountsConfirmedBy: "Eva",
    });
  });

  it("is refused while its currency is not one Trucking pays in", async () => {
    await expect(supplierTermsService.beforeRolesChange(railOperator({ supplierCurrency: "USD" }), ["haulier"], JANA)).rejects.toThrow(/CZK or EUR.*Terms and checks first/);
    expect(termsSet).not.toHaveBeenCalled();
  });

  it("changes nothing for one already a haulier, one losing the role, or one with no terms here", async () => {
    expect(await supplierTermsService.beforeRolesChange(company({ supplierPaymentDays: 30 }) as never, ["haulier", "customer"], JANA)).toEqual({});
    expect(await supplierTermsService.beforeRolesChange(railOperator(), ["rail_operator"], JANA)).toEqual({});
    expect(await supplierTermsService.beforeRolesChange(company({ roles: ["rail_operator"] }) as never, ["haulier"], JANA)).toEqual({});
    expect(termsSet).not.toHaveBeenCalled();
  });

  it("is refused for terms set here without what a haulier needs: Trucking would start from its defaults and hide them", async () => {
    await expect(supplierTermsService.beforeRolesChange(railOperator({ supplierPaymentDays: null, supplierVatUnreliable: true }), ["haulier"], JANA)).rejects.toThrow(/payment days.*Terms and checks first/);
    expect(termsSet).not.toHaveBeenCalled();
  });
});

describe("the one-off copy from Trucking", () => {
  it("copies onto companies whose terms were never set here, and leaves the others and unknown ones", async () => {
    const terms = { paymentDays: 14, currency: "CZK", vatUnreliable: true, bankAccountPublished: false, vatCheckedAt: "2026-09-01", bankAccounts: ["19-2000145399/0800"] };
    termsList.mockResolvedValue({
      hauliers: [
        { customerId: "new", ...terms, bankAccountsChange: { at: "2026-10-01T08:00:00.000Z", byUserId: "u9", by: "Petr", how: "Called back", confirmedBy: "Jana" } },
        { customerId: "set", ...terms, bankAccountsChange: null },
        { customerId: "gone", ...terms, bankAccountsChange: null },
      ],
    });
    const rows: Record<string, ReturnType<typeof company>> = {
      new: company({ id: "new" }),
      set: company({ id: "set", supplierPaymentDays: 30 }),
      notHaulier: company({ id: "notHaulier", roles: ["rail_operator"] }),
    };
    const writes: [string, string, Record<string, unknown>][] = [];
    repo.updateLocked.mockImplementation(async (id: string, co: string, work: (row: unknown) => Promise<Record<string, unknown> | null>) => {
      if (!rows[id]) return null;
      const values = await work(rows[id]);
      if (values) writes.push([id, co, values]);
      return rows[id];
    });
    termsList.mockResolvedValue({
      hauliers: [...(await termsList()).hauliers, { customerId: "notHaulier", ...terms, bankAccountsChange: null }],
    });
    const TENANT = "7f9b6c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e";
    expect(await supplierTermsService.copyFromTrucking(TENANT)).toEqual({ copied: 1, skipped: 3 });
    // Trucking is asked for the hauliers of the company named, not the superadmin's own.
    expect(termsList).toHaveBeenLastCalledWith({ companyId: TENANT });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual(["new", TENANT, expect.objectContaining({
      supplierPaymentDays: 14,
      supplierVatUnreliable: true,
      supplierBankAccounts: ["19-2000145399/0800"],
      supplierBankAccountsChangedAt: new Date("2026-10-01T08:00:00.000Z"),
      supplierBankAccountsChangedBy: "Petr",
      supplierBankAccountsConfirmation: "Called back",
      supplierBankAccountsConfirmedBy: "Jana",
    })]);
  });

  it("needs the id of a company", async () => {
    await expect(supplierTermsService.copyFromTrucking("platform")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(termsList).not.toHaveBeenCalled();
  });
});

describe("the VAT register read automatically (Owl Council 3, D14 (b))", () => {
  const C1 = "00000000-0000-4000-8000-0000000000c1";
  const by = { userId: "u1", name: "jana@ourfuture.biz" };
  const haulier = (over: Record<string, unknown> = {}) =>
    company({ id: C1, dic: "CZ12345678", supplierPaymentDays: 30, supplierCurrency: "CZK", supplierBankAccounts: ["19-2000145399/0800"], supplierBankAccountPublished: true, supplierVatCheckedAt: "2026-11-01", ...over });

  it("writes the register's answer as a save: today's check, the published accounts, an added one confirmed by the register; a haulier's go to Trucking", async () => {
    current = haulier();
    const read = vi.fn(async () => [{ dic: "CZ12345678", status: "reliable" as const, accounts: ["19-2000145399/0800", "2235210247/0100"], unreliableSince: null }]);
    const [check] = await supplierTermsService.checkRegister("co", [C1], by, read);
    expect(read).toHaveBeenCalledWith(["CZ12345678"]);
    expect(check).toMatchObject({ customerId: C1, result: "reliable", checkedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(written).toMatchObject({
      supplierVatUnreliable: false,
      supplierBankAccountPublished: true,
      supplierBankAccounts: ["19-2000145399/0800", "2235210247/0100"],
      supplierBankAccountsConfirmation: "Published in the Czech VAT register (read automatically)",
      supplierBankAccountsConfirmedBy: "Czech VAT register",
      // The register's own change is nobody's (Test Council S7-07): not the manager's who happened to run the check, who
      // was then refused as "who last changed the haulier's bank accounts".
      supplierBankAccountsChangedByUserId: null,
      supplierBankAccountsChangedBy: "Czech VAT register",
    });
    expect(termsSet).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: C1,
        terms: expect.objectContaining({ vatUnreliable: false, bankAccounts: ["19-2000145399/0800", "2235210247/0100"] }),
        bankAccountsChange: expect.objectContaining({ how: "Published in the Czech VAT register (read automatically)", byUserId: null, by: "Czech VAT register" }),
      }),
    );
  });

  it("marks an unreliable payer, adds no stamp when no account is new, and leaves a haulier whose terms are Trucking's alone", async () => {
    current = haulier();
    await supplierTermsService.checkRegister("co", [C1], by, async () => [{ dic: "CZ12345678", status: "unreliable", accounts: ["19-2000145399/0800"], unreliableSince: "2026-10-01" }]);
    expect(written).toMatchObject({ supplierVatUnreliable: true, supplierBankAccounts: ["19-2000145399/0800"] });
    expect(written).not.toHaveProperty("supplierBankAccountsChangedAt");
    current = haulier({ supplierPaymentDays: null, supplierCurrency: null, supplierBankAccounts: [], supplierBankAccountPublished: false, supplierVatCheckedAt: null });
    written = undefined;
    const [check] = await supplierTermsService.checkRegister("co", [C1], by, async () => [{ dic: "CZ12345678", status: "reliable", accounts: [], unreliableSince: null }]);
    expect(check!.result).toBe("terms_not_set");
    expect(written).toBeUndefined();
  });

  // Review 4, minor 1: a payer the answer does not name was reported with today as the day of its check.
  it("reports no day of a check for a payer the register's answer does not name: nothing was written", async () => {
    current = haulier();
    written = undefined;
    const [check] = await supplierTermsService.checkRegister("co", [C1], by, async () => []);
    expect(check).toMatchObject({ result: "not_found", checkedOn: null });
    expect(written).toBeUndefined();
  });

  it("asks nothing for a supplier without a Czech DIČ, and says unavailable when the register cannot be read", async () => {
    current = haulier({ dic: "SK2020123456" });
    const read = vi.fn();
    expect(await supplierTermsService.checkRegister("co", [C1], by, read)).toEqual([expect.objectContaining({ result: "no_czech_dic" })]);
    expect(read).not.toHaveBeenCalled();
    current = haulier();
    await expect(supplierTermsService.checkRegister("co", [C1], by, async () => Promise.reject(new Error("timeout")))).rejects.toMatchObject({ code: "unavailable" });
  });
});

// Encore's MaxLen counts bytes, the service's limits characters: the request must let through as many letters as the
// service allows, a Czech one taking two bytes (up to four for any other).
describe("the request's byte limits on the confirmation", () => {
  const controller = readFileSync(new URL("../controllers/supplierTerms.controller.ts", import.meta.url), "utf8");
  const bytesOf = (field: string) => Number(controller.match(new RegExp(`${field}\\?: string & MaxLen<(\\d+)>`))?.[1]);

  it("take the longest text the service takes, in any letters", () => {
    expect(bytesOf("bankAccountConfirmation")).toBeGreaterThanOrEqual(MAX_CONFIRMATION * 4);
    expect(bytesOf("bankAccountConfirmedBy")).toBeGreaterThanOrEqual(MAX_CONFIRMED_BY * 4);
  });
});
