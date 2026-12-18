import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The service runs for real against stand-ins for its repository, the settings and the
// customers service (no database or Encore runtime under vitest).
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// Screened clear unless a test says otherwise (Owl Council 3, C7).
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) } }));
const repo = vi.hoisted(() => ({ find: vi.fn(), listWithLaneCounts: vi.fn(), save: vi.fn(), preparationEvents: vi.fn(), openWork: vi.fn() }));
vi.mock("../repositories/haulierOpenWork.repository", () => ({ haulierOpenWorkRepository: { openWork: repo.openWork } }));
const portal = vi.hoisted(() => ({ revokeSessionsOfHaulier: vi.fn(async () => undefined) }));
vi.mock("../repositories/portal.repository", () => ({ portalRepository: portal }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: repo }));
vi.mock("../services/settings.service", () => ({ settingsService: { vehicleCodes: vi.fn(async () => ["van", "tautliner_136"]) } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
const bucket = vi.hoisted(() => ({ upload: vi.fn(async () => undefined), download: vi.fn(async () => Buffer.from("%PDF-1.4 cert")), remove: vi.fn(async () => undefined) }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: bucket }));

import { customers } from "~encore/clients";
import { haulierService } from "../services/haulier.service";
import { vettedOf } from "../lib/haulierRules";

const C = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const H = "00000000-0000-0000-0000-0000000000a1";
const H2 = "00000000-0000-0000-0000-0000000000a2";
const haulierList = vi.mocked(customers._internalHaulierList);
const company = (id: string, companyName: string) => ({ id, companyName, ico: "12345678", dic: "CZ12345678", city: "Brno", country: "CZ", rating: null, ratingReason: "", inUse: true, approvalStatus: "" });


/** A stored profile row approved as it stands (Owl Council 3, D17): its vetted values are its own fields and lanes. */
const approved = <T extends Record<string, unknown>>(row: T, lanes: object[] = []): T => ({
  // With the VAT id and country the company has (Test Council S7-03): an approval made since they are kept.
  vetted: { ...vettedOf({ ...(row as Record<string, unknown>), preferredLanes: lanes } as never), vatIdentity: { dic: "CZ12345678", country: "CZ" } },
  approvedAt: new Date("2026-10-01T08:00:00Z"),
  approvedBy: "Petr Novák",
  approvedByUserId: "00000000-0000-0000-0000-0000000000f1",
  certificates: (["INSURANCE", "LICENCE", "ADR"] as const).map((kind) => ({ id: `cert-${kind}`, kind, fileName: `${kind}.pdf`, contentType: "application/pdf", sizeBytes: 10, sha256: "x", storageKey: `k/${kind}`, uploadedAt: "2026-10-01T08:00:00.000Z", uploadedBy: "Jana", uploadedByUserId: null })),
  ...row,
});

const record = (over: Record<string, unknown> = {}) => approved({
  id: "p1",
  companyId: C,
  customerId: H,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
  insurer: "Kooperativa",
  insurancePolicyNo: "P-1",
  insuranceLimit: 300000,
  insuranceCurrency: "EUR",
  insuranceValidTo: "2027-06-30",
  licenceNo: "KON-1",
  licenceValidTo: null,
  licenceUnlimited: true,
  adrCapable: false,
  vehicleTypes: ["van"],
  paymentDays: 30,
  currency: "CZK",
  vatUnreliable: false,
  bankAccountPublished: true,
  vatCheckedAt: "2026-10-10",
  bankAccounts: ["19-2000145399/0800"],
  costSplitBasis: "chargeable_weight",
  blocked: false,
  blockReason: "",
  blockedAt: null,
  blockedBy: null,
  notes: "",
  version: 4,
  ...over,
}, (over.lanes as object[] | undefined) ?? []);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  haulierList.mockImplementation(async ({ ids }: { ids?: string[] }) => ({
    hauliers: [company(H, "Bravo Trans"), company(H2, "Alfa Cargo")].filter((h) => !ids || ids.includes(h.id)),
  }));
  repo.find.mockResolvedValue(null);
  repo.listWithLaneCounts.mockResolvedValue([]);
  repo.preparationEvents.mockResolvedValue([]);
});

afterEach(() => vi.useRealTimers());

// Mock test run of system-28, Minor findings of the hauliers (developer M3).
describe("haulier list: no stale dates beside a cleared cover or licence (TRC-1425, TRC-1477)", () => {
  it("lists no insurance end date once the cover limit is cleared", async () => {
    repo.listWithLaneCounts.mockResolvedValue([{ profile: { ...record(), insuranceLimit: null }, laneCount: 0 }]);
    const item = (await haulierService.list(C, {})).find((h) => h.customerId === H);
    expect(item).toMatchObject({ status: "blocked", insuranceValidTo: null });
  });

  it("says unlimited only of an approved licence that is on file", async () => {
    repo.listWithLaneCounts.mockResolvedValue([
      { profile: record(), laneCount: 0 },
      // A profile made only by a block: the default one, unlimited with no licence number and nothing approved.
      { profile: { ...record({ customerId: H2, licenceNo: "" }), vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null }, laneCount: 0 },
    ]);
    const list = await haulierService.list(C, {});
    expect(list.find((h) => h.customerId === H)).toMatchObject({ licenceUnlimited: true, licenceValidTo: null });
    expect(list.find((h) => h.customerId === H2)).toMatchObject({ licenceUnlimited: false, licenceValidTo: null });
  });
});

describe("unblock asks for the same reason as a block (TRC-1475)", () => {
  it("refuses a reason under 3 characters", async () => {
    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockReason: "late", blockedAt: new Date(), blockedBy: "Jana" }), lanes: [] });
    await expect(haulierService.unblock(C, U, "manager", H, " ok ")).rejects.toThrow(/3 to 500 characters/);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
