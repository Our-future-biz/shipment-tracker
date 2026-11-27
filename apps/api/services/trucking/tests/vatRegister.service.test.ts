import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const check = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ customers: { _internalVatRegisterCheck: check } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ userID: "svc", companyID: companyId, role: "user" })) }));
vi.mock("../repositories/haulierInvoice.repository", () => ({
  haulierInvoiceRepository: { hauliersOwed: vi.fn(async () => new Map([["co1", ["h1", "h2"]], ["co2", ["h3"]]])) },
}));

import { checkHaulierVatNow, dailyVatCheck, refreshHaulierVat } from "../services/vatRegister.service";

// The Czech VAT register for hauliers, from Trucking (Owl Council 3, D14 (b)).

beforeEach(() => {
  check.mockReset();
  check.mockResolvedValue({ checks: [] });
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
