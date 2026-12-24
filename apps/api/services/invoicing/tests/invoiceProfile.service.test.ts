import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ getByCompany: vi.fn(), save: vi.fn(), listChanges: vi.fn() }));
const users = vi.hoisted(() => ({ emailOf: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("../../../lib/companyUsers", () => ({ userEmailOf: users.emailOf }));
vi.mock("../repositories/invoiceProfile.repository", () => ({
  invoiceProfileRepository: repo,
  profileVersion: (row: { updatedAt: Date } | null) => row?.updatedAt.toISOString() ?? "",
}));

import { PROFILE_CHANGED, invoiceProfileService } from "../services/invoiceProfile.service";
import type { InvoiceProfileInput } from "../lib/invoiceProfile";

const COMPANY = "c1";
const input: InvoiceProfileInput = {
  companyName: "Test s.r.o.", street: "Dlouhá 1", city: "Praha", postalCode: "110 00", country: "CZ", ico: "27082440", dic: "CZ27082440", vatPayer: true,
  registerEntry: "", email: "", phone: "", web: "", logoData: "", bankAccounts: [{ currency: "CZK", bankName: "", accountNumber: "19-2000145399/0800", iban: "", swift: "" }],
  defaultDueDays: 14, footerNote: "",
};
const VERSION = "2026-12-01T10:00:00.000Z";
const row = { ...input, id: "p1", companyId: COMPANY, updatedAt: new Date(VERSION) };

beforeEach(() => {
  vi.clearAllMocks();
  users.emailOf.mockResolvedValue("admin@test.cz");
  repo.save.mockResolvedValue(row);
});

describe("invoiceProfileService", () => {
  it("answers with the version a save must send back; none before the first save", async () => {
    repo.getByCompany.mockResolvedValue(row);
    expect(await invoiceProfileService.get(COMPANY)).toMatchObject({ version: VERSION, accountProblems: [], missingForIssue: [] });
    repo.getByCompany.mockResolvedValue(null);
    expect((await invoiceProfileService.get(COMPANY)).version).toBe("");
  });

  it("saves with the version, who it was and what changed", async () => {
    await invoiceProfileService.save(COMPANY, "u1", { ...input, city: "Brno" }, VERSION);
    const [company, data, version, by, changesFrom] = repo.save.mock.calls[0]!;
    expect([company, data.city, version]).toEqual([COMPANY, "Brno", VERSION]);
    expect(by).toEqual({ userId: "u1", userEmail: "admin@test.cz" });
    expect(changesFrom(row)).toEqual([{ field: "City", from: "Praha", to: "Brno" }]);
  });

  it("refuses a save over someone else's change", async () => {
    repo.save.mockResolvedValue(null);
    await expect(invoiceProfileService.save(COMPANY, "u1", input, VERSION)).rejects.toThrow(PROFILE_CHANGED);
  });

  it("shows the newest changes and says whether older ones exist", async () => {
    const change = (n: number) => ({ id: `c${n}`, createdAt: new Date(VERSION), changedByName: "admin@test.cz", changes: [] });
    repo.listChanges.mockResolvedValue([change(3), change(2), change(1)]);
    const two = await invoiceProfileService.changes(COMPANY, 2);
    expect(repo.listChanges).toHaveBeenCalledWith(COMPANY, 3);
    expect([two.changes.map((c) => c.id), two.more]).toEqual([["c3", "c2"], true]);
    expect((await invoiceProfileService.changes(COMPANY)).more).toBe(false);
  });

  it("saves all the same when the user's e-mail can't be read", async () => {
    users.emailOf.mockRejectedValue(new Error("auth is down"));
    await invoiceProfileService.save(COMPANY, "u1", input, "");
    expect(repo.save.mock.calls[0]![3]).toEqual({ userId: "u1", userEmail: "" });
  });

  it("counts characters, not bytes, and refuses an account money can't arrive on", async () => {
    await invoiceProfileService.save(COMPANY, "u1", { ...input, companyName: "ř".repeat(200) }, "");
    await expect(invoiceProfileService.save(COMPANY, "u1", { ...input, companyName: "ř".repeat(201) }, "")).rejects.toThrow("The company name is too long (at most 200 characters)");
    const bankAccounts = [{ ...input.bankAccounts[0]!, accountNumber: "123456789/0800" }];
    await expect(invoiceProfileService.save(COMPANY, "u1", { ...input, bankAccounts }, "")).rejects.toThrow(/account number is not valid/);
    expect(repo.save).toHaveBeenCalledTimes(1);
  });
});
