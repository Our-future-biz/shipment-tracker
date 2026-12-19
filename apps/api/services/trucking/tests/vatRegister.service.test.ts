import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const check = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ customers: { _internalVatRegisterCheck: check } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ userID: "svc", companyID: companyId, role: "user" })) }));
const runs = vi.hoisted(() => ({ record: vi.fn(async () => undefined) }));
vi.mock("../repositories/vatRun.repository", () => ({ vatRunRepository: runs }));
const owed = vi.hoisted(() => ({ value: new Map<string, string[]>() }));
vi.mock("../repositories/haulierInvoice.repository", () => ({
  haulierInvoiceRepository: { hauliersOwed: vi.fn(async () => owed.value) },
}));
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { checkHaulierVatNow, dailyVatCheck, refreshHaulierVat, vatCheckOutcome, VAT_CHECK_BATCH } from "../services/vatRegister.service";

// The Czech VAT register for hauliers, from Trucking (Owl Council 3, D14 (b)).

beforeEach(() => {
  runs.record.mockClear();
  check.mockReset();
  check.mockResolvedValue({ checks: [] });
  owed.value = new Map([
    ["co1", ["h1", "h2"]],
    ["co2", ["h3"]],
  ]);
});

describe("reading the register for hauliers", () => {
  it("asks the Customer Database; a failure is logged, never thrown (the manual rule then decides)", async () => {
    expect(await refreshHaulierVat(["h1", "h1"])).toBe(true);
    expect(check).toHaveBeenCalledWith({ customerIds: ["h1"] }, undefined);
    check.mockRejectedValueOnce(new Error("register down"));
    expect(await refreshHaulierVat(["h1"])).toBe(false);
    expect(await refreshHaulierVat([])).toBe(true);
  });

  it("a manager's Check now; unavailable said plainly", async () => {
    await expect(checkHaulierVatNow({ userID: "u", companyID: "co1", role: "user" } as never, "h1")).rejects.toMatchObject({ code: "permission_denied" });
    await checkHaulierVatNow({ userID: "u", companyID: "co1", role: "manager" } as never, "h1");
    check.mockRejectedValueOnce(new Error("register down"));
    await expect(checkHaulierVatNow({ userID: "u", companyID: "co1", role: "manager" } as never, "h1")).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("could not reach the VAT register") });
  });

  it("the daily run asks for every haulier we owe, company by company, as its service user", async () => {
    check.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ checks: [] });
    expect(await dailyVatCheck()).toEqual({ companies: 2, hauliers: 3, failed: 1 });
    expect(check).toHaveBeenCalledWith({ customerIds: ["h1", "h2"] }, { authData: { userID: "svc", companyID: "co1", role: "user" } });
    expect(check).toHaveBeenCalledWith({ customerIds: ["h3"] }, { authData: { userID: "svc", companyID: "co2", role: "user" } });
  });
});

// Test Council S7-09: the button said "VAT register checked" also when nothing was checked or written.
describe("what Check the VAT register now says it did", () => {
  const manager = { userID: "u", companyID: "co1", role: "manager" } as never;

  it("says checked only when the result was written, and why not otherwise", async () => {
    check.mockResolvedValueOnce({ checks: [{ customerId: "h1", dic: "CZ1", result: "reliable", accounts: [], checkedOn: "2026-11-27" }] });
    expect(await checkHaulierVatNow(manager, "h1")).toEqual({ checked: true, message: "VAT register checked: a reliable VAT payer; its published accounts are on the list" });
    check.mockResolvedValueOnce({ checks: [{ customerId: "h1", dic: "12345678", result: "no_czech_dic", accounts: [], checkedOn: null }] });
    expect(await checkHaulierVatNow(manager, "h1")).toMatchObject({ checked: false, message: expect.stringContaining("no Czech VAT id") });
    check.mockResolvedValueOnce({ checks: [{ customerId: "h1", dic: "CZ1", result: "terms_not_set", accounts: [], checkedOn: null }] });
    expect(await checkHaulierVatNow(manager, "h1")).toMatchObject({ checked: false, message: expect.stringContaining("save them in the Customer Database") });
    // No answer for it at all (not a supplier there).
    expect(await checkHaulierVatNow(manager, "h1")).toMatchObject({ checked: false });
  });

  it("tells a VAT id the register's answer did not name from one it knows as no VAT payer", () => {
    expect(vatCheckOutcome({ result: "not_found", checkedOn: null })).toMatchObject({ checked: false, message: expect.stringContaining("did not name this VAT id") });
    expect(vatCheckOutcome({ result: "not_found", checkedOn: "2026-11-27" })).toMatchObject({ checked: true });
    expect(vatCheckOutcome({ result: "unreliable", checkedOn: "2026-11-27" }).message).toContain("UNRELIABLE");
  });
});

// Test Council S7-18, S7-24: the nightly run.
describe("the daily run", () => {
  it("checks every company that owes a haulier: no switch decides it (S7-24 is gone with the switch)", async () => {
    expect(await dailyVatCheck()).toEqual({ companies: 2, hauliers: 3, failed: 0 });
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("goes on to the next company when one company's service user cannot be read (S7-18)", async () => {
    vi.mocked(serviceActor).mockRejectedValueOnce(new Error("no service user"));
    runs.record.mockRejectedValueOnce(new Error("db")); // a run that cannot be noted stops nothing
    expect(await dailyVatCheck()).toEqual({ companies: 2, hauliers: 3, failed: 1 });
    expect(runs.record.mock.calls).toEqual([["co1", true], ["co2", false]]);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({ customerIds: ["h3"] }, expect.anything());
  });

  it("asks for more than 500 hauliers of one company in batches the Customer Database takes (S7-18)", async () => {
    const many = Array.from({ length: VAT_CHECK_BATCH + 20 }, (_, i) => `h${i}`);
    owed.value = new Map([["co1", many]]);
    expect(await dailyVatCheck()).toEqual({ companies: 1, hauliers: 520, failed: 0 });
    expect(check.mock.calls.map((c) => (c[0] as { customerIds: string[] }).customerIds.length)).toEqual([500, 20]);
  });
});
