import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const userLookup = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ auth: { userLookup } }));
const repo = vi.hoisted(() => ({ record: vi.fn(), listForCustomer: vi.fn(), lastOf: vi.fn(), matchedOf: vi.fn(), cleared: vi.fn() }));
vi.mock("../repositories/customerScreening.repository", () => ({ customerScreeningRepository: repo }));
const requireLive = vi.hoisted(() => vi.fn());
const deliverCustomerEvents = vi.hoisted(() => vi.fn());
vi.mock("../services/customerEvents.service", () => ({ deliverCustomerEvents }));
vi.mock("../services/customer.service", () => ({ customerService: { requireLive } }));

import { screeningService } from "../services/screening.service";
import { toCustomerItem } from "../lib/mappers";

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

  it("sends the event of a match at once, and none of a clear (Council Outlay 19, C6)", async () => {
    await screeningService.record("co", "c1", USER, { result: "clear", lists: "EU", note: "" });
    expect(deliverCustomerEvents).not.toHaveBeenCalled();
    await screeningService.record("co", "c1", USER, { result: "possible_match", lists: "EU", note: "Same name" });
    expect(deliverCustomerEvents).toHaveBeenCalledWith("c1");
  });

  it("refuses an input that says too little before anything is read", async () => {
    await expect(screeningService.record("co", "c1", USER, { result: "match", lists: "EU" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(requireLive).not.toHaveBeenCalled();
    expect(repo.record).not.toHaveBeenCalled();
  });

  it("refuses too long a text in the words a sailing's screening does, before anything is read", async () => {
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "ř".repeat(201) })).rejects.toMatchObject({ code: "invalid_argument", message: "Keep the lists to 200 characters." });
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU", note: "ř".repeat(501) })).rejects.toMatchObject({ code: "invalid_argument", message: "Keep the note to 500 characters." });
    expect(requireLive).not.toHaveBeenCalled();
  });

  it("is set back to clear after a match by a manager only, judged on what is stored", async () => {
    stored = "match";
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU", note: "Other company" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(screeningService.record("co", "c1", MANAGER, { result: "clear", lists: "EU" })).rejects.toMatchObject({ code: "invalid_argument" });
    const cleared = await screeningService.record("co", "c1", MANAGER, { result: "clear", lists: "EU", note: "Other company, other address" });
    expect(cleared.screening?.result).toBe("clear");
  });

  it("refuses a plain user's clear over a possible match too, whatever the dialog offered (Test Council S2-16)", async () => {
    stored = "possible_match";
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU", note: "Looks fine" })).rejects.toMatchObject({ code: "permission_denied" });
    // Recording the possible match again, or a match, is anyone's.
    await expect(screeningService.record("co", "c1", USER, { result: "match", lists: "EU", note: "Same entry on the EU list" })).resolves.toMatchObject({ screening: { result: "match" } });
  });

  it("shows a clear screening whose company was renamed or given another VAT number since as due again, with who and when kept (Test Council S2-14)", () => {
    const lapsed = toCustomerItem({ ...rowAfter({ result: "", lists: "EU, UN, OFAC", note: "", screenedBy: "petra@ourfuture.biz", screenedByUserId: "u1" }), screeningResult: "" } as never);
    expect(lapsed.screening).toEqual({ result: "clear", lists: "EU, UN, OFAC", note: "", by: "petra@ourfuture.biz", at: now.toISOString(), changedSince: true });
    const never = toCustomerItem({ ...rowAfter({ result: "", lists: "", note: "", screenedBy: "", screenedByUserId: null }), screenedAt: null } as never);
    expect(never.screening).toBeNull();
  });

  it("of a company not found says so", async () => {
    repo.record.mockResolvedValueOnce(null);
    await expect(screeningService.record("co", "c1", USER, { result: "clear", lists: "EU" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("is read by another service by id, the unknown and the not-an-id left out", async () => {
    repo.lastOf.mockResolvedValue([{ id: "a0000000-0000-4000-8000-000000000001", companyName: "Acme", screeningResult: "clear", screenedAt: now }]);
    const parties = await screeningService.lastOf("co", ["A0000000-0000-4000-8000-000000000001", "a0000000-0000-4000-8000-000000000001", "nonsense"]);
    expect(repo.lastOf).toHaveBeenCalledWith("co", ["a0000000-0000-4000-8000-000000000001"], false);
    expect(parties).toEqual([{ id: "a0000000-0000-4000-8000-000000000001", companyName: "Acme", result: "clear", screenedAt: now.toISOString() }]);
  });
});

describe("the companies that matched, read by a name typed by hand (Review money M2)", () => {
  const matched = [
    { id: "c-ningbo", companyName: "  Ningbo   Tools Co ", formerNames: ["Shenzhen  Tools"], screeningResult: "match", screenedAt: now },
    { id: "c-other", companyName: "Other Matched Ltd", formerNames: [], screeningResult: "possible_match", screenedAt: now },
  ];

  it("are those whose name reads as one of the names asked for - spaces and capitals aside, as a typed name is read", async () => {
    repo.matchedOf.mockResolvedValue(matched);
    expect(await screeningService.matchedNamed("co", ["ningbo tools co", "nobody matched"])).toEqual([{ id: "c-ningbo", companyName: "  Ningbo   Tools Co ", result: "match", screenedAt: now.toISOString(), nameKeys: ["ningbo tools co"] }]);
    expect(repo.matchedOf).toHaveBeenCalledWith("co");
  });

  it("are found by a name they had before they were renamed", async () => {
    repo.matchedOf.mockResolvedValue(matched);
    expect(await screeningService.matchedNamed("co", ["shenzhen tools"])).toMatchObject([{ id: "c-ningbo", nameKeys: ["shenzhen tools"] }]);
  });

  it("read nothing when no name is asked, and refuse more names than a call takes", async () => {
    expect(await screeningService.matchedNamed("co", [])).toEqual([]);
    expect(await screeningService.matchedNamed("co", [""])).toEqual([]);
    expect(repo.matchedOf).not.toHaveBeenCalled();
    await expect(screeningService.matchedNamed("co", Array.from({ length: 2001 }, (_, i) => `name ${i}`))).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("the matches set back to clear (Owl Council 4, m8)", () => {
  it("are asked for a period, until now when no end is given; a period that is no moment is refused", async () => {
    repo.cleared.mockResolvedValue({ count: 0, clearings: [] });
    await screeningService.cleared("co", "2026-12-01T00:00:00Z", "2026-12-08T00:00:00Z", 5);
    expect(repo.cleared).toHaveBeenCalledWith("co", new Date("2026-12-01T00:00:00Z"), new Date("2026-12-08T00:00:00Z"), 5);
    await expect(screeningService.cleared("co", "soon", undefined, 5)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});
