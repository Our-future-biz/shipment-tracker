import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const userLookup = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ auth: { userLookup } }));
const repo = vi.hoisted(() => ({ record: vi.fn(), listForCustomer: vi.fn(), lastOf: vi.fn() }));
vi.mock("../repositories/customerScreening.repository", () => ({ customerScreeningRepository: repo }));
const requireLive = vi.hoisted(() => vi.fn());
vi.mock("../services/customer.service", () => ({ customerService: { requireLive } }));

import { screeningService } from "../services/screening.service";

const now = new Date("2026-11-26T08:00:00Z");
const USER = { userID: "u1", role: "user" };
const MANAGER = { userID: "u1", role: "manager" };

// The customer row the repository hands back: a stored row with the screening the write set.
const rowAfter = (write: { result: string; lists: string; note: string; screenedBy: string; screenedByUserId: string | null }) => ({
  id: "c1", companyId: "co", ico: "", dic: "", companyName: "Shanghai Trading Co.", legalForm: "", registeredAddress: "", city: "", country: "CN",
  registrationDate: null, nace: "", industry: "", typicalCargo: "", stability: "", riskLevel: "", dataSource: "", lastRegistryUpdate: "",
  status: "Active", salesOwner: "", salesOwnerUserId: null, label: "STANDARD", creditLimit: 0, currency: "EUR", secondaryCurrencies: [],
  paymentTerms: "", freightPaymentTerms: "", dutyPaymentTerms: "", language: "en", roles: ["customer"], companyWebsite: "", logoData: "", logoSource: "", logoUpdatedAt: "",
  totalRevenue: 0, totalProfit: 0, totalShipments: 0, lastActivityDate: null,
  supplierRating: null, supplierRatingReason: "", supplierRatingBy: "", supplierRatingByUserId: null, supplierRatingAt: null,
  screeningResult: write.result, screeningLists: write.lists, screeningNote: write.note, screenedBy: write.screenedBy, screenedByUserId: write.screenedByUserId, screenedAt: now,
  createdAt: now, updatedAt: now, deletedAt: null,
});

let stored = "";
beforeEach(() => {
  vi.clearAllMocks();
  stored = "";
  userLookup.mockResolvedValue({ users: [{ id: "u1", email: "Petra@OurFuture.biz" }] });
  requireLive.mockResolvedValue({ id: "c1" });
  // The repository asks the judge on what is stored under its lock, then writes.
  repo.record.mockImplementation(async (_co: string, _id: string, write: Parameters<typeof rowAfter>[0], judge: (current: string) => void) => {
    judge(stored);
    return rowAfter(write);
  });
});

describe("a company's screening", () => {
  it("is recorded by anyone, stamped with their e-mail from the login, lists and note trimmed", async () => {
    const customer = await screeningService.record("co", "c1", USER, { result: "clear", lists: "  EU, UN, OFAC ", note: " Checked on the EU map " });
    expect(repo.record).toHaveBeenCalledWith("co", "c1", { result: "clear", lists: "EU, UN, OFAC", note: "Checked on the EU map", screenedBy: "petra@ourfuture.biz", screenedByUserId: "u1" }, expect.any(Function));
    expect(customer.screening).toEqual({ result: "clear", lists: "EU, UN, OFAC", note: "Checked on the EU map", by: "petra@ourfuture.biz", at: now.toISOString() });
  });

  it("refuses an input that says too little before anything is read", async () => {
    await expect(screeningService.record("co", "c1", USER, { result: "match", lists: "EU" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(requireLive).not.toHaveBeenCalled();
    expect(repo.record).not.toHaveBeenCalled();
  });

  it("is set back to clear after a match by a manager only, judged on what is stored", async () => {
    stored = "match";
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU", note: "Other company" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(screeningService.record("co", "c1", MANAGER, { result: "clear", lists: "EU" })).rejects.toMatchObject({ code: "invalid_argument" });
    const cleared = await screeningService.record("co", "c1", MANAGER, { result: "clear", lists: "EU", note: "Other company, other address" });
    expect(cleared.screening?.result).toBe("clear");
  });

  it("of a company not found says so", async () => {
    repo.record.mockResolvedValueOnce(null);
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("is read by another service by id, the unknown and the not-an-id left out", async () => {
    repo.lastOf.mockResolvedValue([{ id: "a0000000-0000-4000-8000-000000000001", companyName: "Acme", screeningResult: "clear", screenedAt: now }]);
    const parties = await screeningService.lastOf("co", ["A0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000001", "nonsense"]);
    expect(repo.lastOf).toHaveBeenCalledWith("co", ["a0000000-0000-4000-8000-000000000001"]);
    expect(parties).toEqual([{ id: "a0000000-0000-4000-8000-000000000001", companyName: "Acme", result: "clear", screenedAt: now.toISOString() }]);
  });
});
