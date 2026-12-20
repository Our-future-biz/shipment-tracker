import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The service runs for real against stand-ins for its repository, the settings and the
// customers service (no database or Encore runtime under vitest).
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// Screened clear unless a test says otherwise (Owl Council 3, C7).
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) } }));
const openWork = vi.hoisted(() => ({ hasRunningOrder: vi.fn(async () => false), openWorkOf: vi.fn() }));
const repo = vi.hoisted(() => ({ find: vi.fn(), listWithLaneCounts: vi.fn(), save: vi.fn(), preparationEvents: vi.fn(), preparationEventsOf: vi.fn(), openWork: vi.fn() }));
vi.mock("../repositories/haulierOpenWork.repository", () => ({ haulierOpenWorkRepository: { openWork: repo.openWork, ...openWork } }));
const portal = vi.hoisted(() => ({ revokeSessionsOfHaulier: vi.fn(async () => undefined) }));
vi.mock("../repositories/portal.repository", () => ({ portalRepository: portal }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: repo }));
vi.mock("../services/settings.service", () => ({ settingsService: { vehicleCodes: vi.fn(async () => ["van", "tautliner_136"]) } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
const bucket = vi.hoisted(() => ({ upload: vi.fn(async () => undefined), download: vi.fn(async () => Buffer.from("%PDF-1.4 cert")), remove: vi.fn(async () => undefined) }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: bucket }));

import { customers } from "~encore/clients";
import { haulierService } from "../services/haulier.service";
import type { HaulierProfileInput } from "../interfaces/interfaces";
import { vettedOf } from "../lib/haulierRules";
import { userName } from "../lib/users";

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

const input = (over: Partial<HaulierProfileInput> = {}): HaulierProfileInput => ({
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
  costSplitBasis: "chargeable_weight",
  notes: "",
  preferredLanes: [],
  ...over,
});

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

describe("haulier list and detail", () => {
  it("lists a haulier without a profile as blocked: no insurance, no licence", async () => {
    repo.listWithLaneCounts.mockResolvedValue([{ profile: record(), laneCount: 2 }]);
    const list = await haulierService.list(C, {});
    expect(list.map((h) => h.companyName)).toEqual(["Alfa Cargo", "Bravo Trans"]);
    expect(list[0]).toMatchObject({ hasProfile: false, status: "blocked", preferredLaneCount: 0 });
    expect(list[0].issues.map((i) => i.code)).toEqual(["missing_insurance", "missing_licence"]);
    expect(list[1]).toMatchObject({ hasProfile: true, status: "ok", issues: [], preferredLaneCount: 2, vehicleTypes: ["van"] });
    expect(await haulierService.list(C, { status: "ok" })).toHaveLength(1);
    expect((await haulierService.list(C, { search: "alfa" })).map((h) => h.customerId)).toEqual([H2]);
  });

  it("shows the insurance, licence and ADR a manager approved, never a tick or a date only typed into the profile", async () => {
    // Approved without ADR, insured to 30.06.2027, licence unlimited; typed since: ADR, a later insurance end, a limited licence.
    const typedSince = { ...record(), adrCapable: true, insuranceValidTo: "2028-06-30", licenceUnlimited: false, licenceValidTo: "2029-01-01" };
    const neverApproved = { ...record({ customerId: H2 }), vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null, adrCapable: true };
    repo.listWithLaneCounts.mockResolvedValue([
      { profile: typedSince, laneCount: 0 },
      { profile: neverApproved, laneCount: 0 },
    ]);
    const list = await haulierService.list(C, {});
    // The stricter of the two: the approved insurance end, the licence's typed end once it is no longer unlimited.
    expect(list.find((h) => h.customerId === H)).toMatchObject({ adrCapable: false, insuranceValidTo: "2027-06-30", licenceValidTo: "2029-01-01" });
    expect(list.find((h) => h.customerId === H2)).toMatchObject({ adrCapable: false, insuranceValidTo: null, licenceValidTo: null });
  });

  it("answers 404 for a company that is not a haulier, and defaults at version 0 for one without profile", async () => {
    await expect(haulierService.get(C, "00000000-0000-0000-0000-0000000000ff")).rejects.toMatchObject({ code: "not_found" });
    await expect(haulierService.get(C, "nope")).rejects.toMatchObject({ code: "not_found" });
    const d = await haulierService.get(C, H2);
    expect(d).toMatchObject({ companyName: "Alfa Cargo", dic: "CZ12345678", status: "blocked", profile: { version: 0, paymentDays: 30, costSplitBasis: "chargeable_weight" } });
  });

  it("is usable only without block issues", async () => {
    repo.find.mockResolvedValue({ profile: record({ vatCheckedAt: null }), lanes: [] });
    expect(await haulierService.usable(C, H)).toEqual({ usable: true, issues: [expect.objectContaining({ code: "vat_check_due", severity: "warn" })] });
    repo.find.mockResolvedValue({ profile: record({ insuranceValidTo: "2026-10-14" }), lanes: [] });
    expect((await haulierService.usable(C, H)).usable).toBe(false);
  });
});

describe("haulier profile save", () => {
  it("refuses a stale version with 409", async () => {
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    await expect(haulierService.update(C, U, H, input({ notes: "x" }), 3)).rejects.toMatchObject({
      code: "aborted",
      message: "The haulier was changed by someone else. Reload and try again.",
    });
    repo.save.mockResolvedValue(null);
    await expect(haulierService.update(C, U, H, input({ notes: "x" }), 4)).rejects.toMatchObject({ code: "aborted" });
  });

  it("saves the changed fields as one event, with normalised lanes", async () => {
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    const lane = { originPostcodeFrom: "110 00", originPostcodeTo: "19999", destPostcodeFrom: "60000", destPostcodeTo: "69999", serviceKind: "FTL" as const, note: "" };
    await haulierService.update(C, U, H, input({ notes: "Night runs", preferredLanes: [lane] }), 4);
    const [, , version, values, lanes, event] = repo.save.mock.calls[0];
    expect(version).toBe(4);
    expect(values).not.toHaveProperty("blocked");
    expect(lanes).toEqual([{ ...lane, originPostcodeFrom: "11000" }]);
    expect(event).toMatchObject({ kind: "profile_updated", byName: "Jana Nováková", payload: { changes: { notes: { before: "", after: "Night runs" } } } });
    expect(Object.keys(event.payload.changes).sort()).toEqual(["notes", "preferredLanes"]);
  });

  it("refuses a lane whose postcodes run backwards", async () => {
    const lane = { originPostcodeFrom: "19999", originPostcodeTo: "11000", destPostcodeFrom: "60000", destPostcodeTo: "69999", serviceKind: "ANY" as const, note: "" };
    await expect(haulierService.update(C, U, H, input({ preferredLanes: [lane] }), 0)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("block and unblock", () => {
  it("is refused to a plain user", async () => {
    await expect(haulierService.block(C, U, "user", H, "Late twice", "QUALITY")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierService.unblock(C, U, "user", H, "Sorted out")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("needs a reason of 3 to 500 characters to block", async () => {
    await expect(haulierService.block(C, U, "manager", H, " x ", "QUALITY")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierService.block(C, U, "manager", H, "x".repeat(501), "QUALITY")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(haulierService.unblock(C, U, "manager", H, "  ")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("blocks with the reason, by whom, and an event; refuses to block twice", async () => {
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.block(C, U, "admin", H, " Cargo damaged ", "QUALITY");
    const [, , version, values, lanes, event] = repo.save.mock.calls[0];
    expect(version).toBe(4);
    expect(lanes).toBeNull();
    expect(values).toMatchObject({ blocked: true, blockReason: "Cargo damaged", blockedBy: "Jana Nováková", insurer: "Kooperativa" });
    expect(event).toMatchObject({ kind: "haulier_blocked", payload: { reason: "Cargo damaged", changes: { blocked: { before: false, after: true } } } });
    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockReason: "x" }), lanes: [] });
    await expect(haulierService.block(C, U, "manager", H, "Again", "QUALITY")).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("a block leaves the portal users of a haulier with an order to finish logged in", async () => {
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    openWork.hasRunningOrder.mockResolvedValueOnce(true);
    await haulierService.block(C, U, "manager", H, "Cargo damaged", "QUALITY");
    expect(portal.revokeSessionsOfHaulier).not.toHaveBeenCalled();
  });

  it("tells what a block would leave running, with where each leads", async () => {
    openWork.openWorkOf.mockResolvedValueOnce([
      { kind: "TRIP", id: "t1", haulierId: H, ref: "LCZ1", day: "2026-10-16", status: "ORDERED", confirmed: false },
      { kind: "DELIVERY", id: "c1", haulierId: H, ref: "TCZ1", day: "2026-10-17", status: null, confirmed: true },
    ]);
    expect(await haulierService.openWorkList(C, H)).toEqual([
      { ref: "LCZ1", day: "2026-10-16", status: "ORDERED", runsOn: false, href: "/trucking/trips/t1" },
      { ref: "TCZ1", day: "2026-10-17", status: null, runsOn: true, href: "/trucking/consignments/c1" },
    ]);
    expect(openWork.openWorkOf).toHaveBeenCalledWith(C, [H]);
    await expect(haulierService.openWorkList(C, "x")).rejects.toMatchObject({ code: "not_found" });
  });

  it("a block logs the haulier's portal users out; an unblock does not touch sessions", async () => {
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.block(C, U, "manager", H, "Cargo damaged", "QUALITY");
    expect(portal.revokeSessionsOfHaulier).toHaveBeenCalledWith(C, H);
    portal.revokeSessionsOfHaulier.mockClear();
    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockReason: "Cargo damaged" }), lanes: [] });
    await haulierService.unblock(C, U, "manager", H, "Claim settled");
    expect(portal.revokeSessionsOfHaulier).not.toHaveBeenCalled();
  });

  it("unblocks a blocked haulier and clears the block", async () => {
    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockReason: "Cargo damaged", blockedBy: "Petr", blockedAt: new Date() }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.unblock(C, U, "superadmin", H, "Claim settled");
    const [, , , values, , event] = repo.save.mock.calls[0];
    expect(values).toMatchObject({ blocked: false, blockReason: "", blockedAt: null, blockedBy: null });
    expect(event).toMatchObject({ kind: "haulier_unblocked", payload: { reason: "Claim settled" } });
  });

  it("a block for fraud is lifted by another manager than who set it; a lesser block becomes one for fraud (Owl Council 4, K23)", async () => {
    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockKind: "FRAUD", blockedByUserId: U, blockReason: "False POD", blockedAt: new Date() }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await expect(haulierService.unblock(C, U, "manager", H, "Cleared")).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("another manager") });
    await haulierService.unblock(C, "00000000-0000-0000-0000-0000000000ff", "manager", H, "Cleared");
    expect(repo.save).toHaveBeenCalledTimes(1);

    repo.find.mockResolvedValue({ profile: record({ blocked: true, blockKind: "QUALITY", blockedByUserId: U, blockReason: "Late", blockedAt: new Date() }), lanes: [] });
    await expect(haulierService.block(C, U, "manager", H, "Late again", "PAPERS")).rejects.toMatchObject({ code: "failed_precondition" });
    await haulierService.block(C, U, "manager", H, "False POD", "FRAUD");
    expect(repo.save.mock.calls.at(-1)![3]).toMatchObject({ blocked: true, blockKind: "FRAUD", blockedByUserId: U });
    await expect(haulierService.block(C, U, "manager", H, "No kind", undefined as never)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("can block a haulier that has no profile yet (creates it blocked)", async () => {
    repo.save.mockResolvedValue(record({ version: 1, blocked: true }));
    await haulierService.block(C, U, "manager", H2, "Unknown carrier", "QUALITY");
    expect(repo.save.mock.calls[0][2]).toBe(0);
  });
});

describe("published bank accounts (Phase 6)", () => {
  it("keeps the list as the Customer Database has it, whatever a profile save here sends", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.update(C, U, H, input({ notes: "x", bankAccounts: ["DE89 3704 0044 0532 0130 00"] }), 4);
    const [, , , values, , event] = repo.save.mock.calls[0];
    expect(values.bankAccounts).toEqual(["19-2000145399/0800"]);
    expect(Object.keys(event.payload.changes)).toEqual(["notes"]);
  });

  it("ignores the terms a profile save sends back, even ones Trucking's own checks would refuse: they are the Customer Database's", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValue({ profile: record({ notes: "Calls ahead", bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    await haulierService.update(C, U, H, input({ bankAccounts: ["123/45"], vatCheckedAt: "2099-01-01", notes: "Calls ahead" }), 4);
    expect(repo.save).toHaveBeenCalledTimes(1);
    const values = repo.save.mock.calls[0]![3] as Record<string, unknown>;
    expect(values.bankAccounts).toEqual(["19-2000145399/0800"]);
    expect(values.vatCheckedAt).not.toBe("2099-01-01");
  });

  it("shows the accounts on the profile", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    expect((await haulierService.get(C, H)).profile.bankAccounts).toEqual(["19-2000145399/0800"]);
  });
});

describe("Trucking's copy of the Customer Database's terms (Council Outlay 7, step 6b)", () => {
  const terms = { paymentDays: 30, currency: "CZK" as const, vatUnreliable: false, bankAccountPublished: true, vatCheckedAt: "2026-10-10", bankAccounts: ["19-2000145399/0800"] };

  it("a profile save here keeps payment terms, VAT and bank details as they are, whoever saves: they are edited in the Customer Database", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.update(C, U, H, input({ notes: "x", paymentDays: 60, currency: "EUR", vatUnreliable: true, vatCheckedAt: "2026-10-14" }), 4);
    const [, , , values, , event] = repo.save.mock.calls[0];
    expect(values).toMatchObject({ paymentDays: 30, currency: "CZK", vatUnreliable: false, vatCheckedAt: "2026-10-10" });
    expect(values).not.toHaveProperty("bankAccountsChangedAt");
    expect(Object.keys(event.payload.changes)).toEqual(["notes"]);
  });

  it("takes the Customer Database's save with before / after, and the stamp of an added account as it was made there", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    const change = { at: "2026-10-15T09:00:00.000Z", byUserId: U, by: "jana@ourfuture.biz", how: " Called back +420 601 222 333 from our framework agreement ", confirmedBy: "Petr Novák" };
    await haulierService.setTermsFromCustomers(C, H, { ...terms, paymentDays: 45, vatUnreliable: true, bankAccounts: ["19-2000145399/0800", "DE89370400440532013000"] }, change, { userId: U, name: "jana@ourfuture.biz" });
    const [, , version, values, lanes, event] = repo.save.mock.calls[0];
    expect(version).toBe(4);
    // The lanes are not sent again: kept as they are.
    expect(lanes).toBeNull();
    expect(values).toMatchObject({
      paymentDays: 45,
      vatUnreliable: true,
      bankAccountsChangedAt: new Date(change.at),
      bankAccountsChangedByUserId: U,
      // The name, not the login e-mail the Customer Database sends (TRC-2158).
      bankAccountsChangedBy: "Jana Nováková",
      bankAccountsConfirmation: "Called back +420 601 222 333 from our framework agreement",
      bankAccountsConfirmedBy: "Petr Novák",
    });
    expect(event).toMatchObject({
      kind: "profile_updated",
      byName: "Jana Nováková",
      payload: {
        changes: { paymentDays: { before: 30, after: 45 }, vatUnreliable: { before: false, after: true } },
        summary: expect.stringContaining("changed in the Customer Database"),
        facts: {
          fromCustomerDatabase: true,
          vatBankChanged: ["vatUnreliable", "bankAccounts"],
          bankAccountAdded: true,
          bankAccountConfirmation: { how: "Called back +420 601 222 333 from our framework agreement", confirmedBy: "Petr Novák" },
        },
      },
    });
    // The history says how the account was confirmed, in words.
    expect(event.payload.summary).toContain("(the account was confirmed by Petr Novák: Called back +420 601 222 333 from our framework agreement)");
  });

  it("writes nothing when nothing changed, makes the profile of a haulier that has none, and tries again once after a save in between", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    await haulierService.setTermsFromCustomers(C, H, terms, null, { userId: U, name: "x" });
    expect(repo.save).not.toHaveBeenCalled();

    repo.find.mockResolvedValue(null);
    repo.save.mockResolvedValue(record({ version: 1 }));
    await haulierService.setTermsFromCustomers(C, H, { ...terms, currency: "EUR" }, null, { userId: U, name: "x" });
    expect(repo.save.mock.calls[0][2]).toBe(0);
    expect(repo.save.mock.calls[0][5].kind).toBe("profile_created");

    repo.save.mockReset();
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValueOnce(null).mockResolvedValueOnce(record({ version: 6 }));
    await haulierService.setTermsFromCustomers(C, H, { ...terms, paymentDays: 14 }, null, { userId: U, name: "x" });
    expect(repo.save).toHaveBeenCalledTimes(2);
  });

  it("takes an account's hold stamp it does not have yet even when the values are the same (a retry, or the haulier role given again)", async () => {
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"] }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    // The haulier role given to a supplier whose account was added before the confirmation was asked: none recorded.
    const stamp = { at: "2026-11-04T09:00:00.000Z", byUserId: U, by: "anna@example.com", how: "", confirmedBy: "" };
    await haulierService.setTermsFromCustomers(C, H, terms, stamp, { userId: U, name: "anna@example.com" });
    // The user's name is looked up: the Customer Database sends the login e-mail for both (TRC-2158).
    expect(repo.save.mock.calls[0][3]).toMatchObject({ bankAccountsChangedAt: new Date(stamp.at), bankAccountsChangedBy: "Jana Nováková", bankAccountsConfirmation: "" });
    expect(repo.save.mock.calls[0][5].payload.summary).toContain("(how the account was confirmed is not recorded)");

    repo.save.mockReset();
    repo.find.mockResolvedValue({ profile: record({ bankAccounts: ["19-2000145399/0800"], bankAccountsChangedAt: new Date(stamp.at) }), lanes: [] });
    await haulierService.setTermsFromCustomers(C, H, terms, stamp, { userId: U, name: "x" });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("lists what it holds of each haulier, for the one-off copy into the Customer Database", async () => {
    repo.listWithLaneCounts.mockResolvedValue([
      {
        profile: record({
          bankAccounts: ["19-2000145399/0800"],
          bankAccountsChangedAt: new Date("2026-10-01T08:00:00Z"),
          bankAccountsChangedBy: "Petr",
          bankAccountsChangedByUserId: U,
          bankAccountsConfirmation: "called back the known number",
          bankAccountsConfirmedBy: "Jana",
        }),
        laneCount: 0,
      },
    ]);
    expect(await haulierService.termsList(C)).toEqual([
      { customerId: H, ...terms, bankAccountsChange: { at: "2026-10-01T08:00:00.000Z", byUserId: U, by: "Petr", how: "called back the known number", confirmedBy: "Jana" } },
    ]);
  });

  it("shows the change and the end of the 30-day hold on the profile", async () => {
    repo.find.mockResolvedValue({
      profile: record({ bankAccountsChangedAt: new Date("2026-10-01T08:00:00Z"), bankAccountsChangedBy: "petr@example.com", bankAccountsChangedByUserId: U, bankAccountsConfirmation: "called back", bankAccountsConfirmedBy: "Jana" }),
      lanes: [],
    });
    // Kept as a login e-mail before: the name is shown, the stored text when the user cannot be read (TRC-2158).
    vi.mocked(userName).mockResolvedValueOnce("");
    expect((await haulierService.get(C, H)).profile.bankAccountsChangedBy).toBe("petr@example.com");
    expect((await haulierService.get(C, H)).profile).toMatchObject({
      bankAccountsChangedAt: "2026-10-01T08:00:00.000Z",
      bankAccountsChangedBy: "Jana Nováková",
      bankAccountsConfirmation: "called back",
      bankAccountsConfirmedBy: "Jana",
      bankChangeHoldUntil: "2026-10-31T08:00:00.000Z",
    });
  });
});

describe("what a haulier still has open, for the Customer Database's delete (mock test TRC-1496)", () => {
  it("is counted in the caller's company; an id that is no haulier's has nothing", async () => {
    repo.openWork.mockResolvedValue({ openTrips: 1, openLegs: 0, unpaidInvoices: 2, notInvoiced: 3 });
    expect(await haulierService.openWork(C, H)).toEqual({ openTrips: 1, openLegs: 0, unpaidInvoices: 2, notInvoiced: 3 });
    expect(repo.openWork).toHaveBeenCalledWith(C, H);
    expect(await haulierService.openWork(C, "not-an-id")).toEqual({ openTrips: 0, openLegs: 0, unpaidInvoices: 0, notInvoiced: 0 });
    expect(repo.openWork).toHaveBeenCalledTimes(1);
  });
});

describe("approval with the certificates (Owl Council 3, D17, H5)", () => {
  const pdf = Buffer.from("%PDF-1.4 certificate").toString("base64");
  /** A profile any user prepared, never approved and with no certificate. */
  const prepared = (over: Record<string, unknown> = {}) => record({ vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null, certificates: [], ...over });

  it("keeps a haulier never approved off trips, whatever is typed, and says what its profile still lacks", async () => {
    repo.find.mockResolvedValue({ profile: prepared({ insuranceValidTo: null }), lanes: [] });
    const h = await haulierService.get(C, H);
    expect(h.status).toBe("blocked");
    expect(h.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["not_approved", "missing_insurance"]));
    expect(h.profile).toMatchObject({ vetted: null, approval: null, pendingApproval: [] });
  });

  it("is a manager's, and only with the insurance certificate and the licence on file - the ADR certificate too for ADR", async () => {
    repo.find.mockResolvedValue({ profile: prepared(), lanes: [] });
    await expect(haulierService.approve(C, U, "user", H, 4)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(haulierService.approve(C, U, "manager", H, 4)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Before a manager approves the haulier: the insurance certificate, the road transport licence (koncese)",
    });
    const certs = ((record() as Record<string, unknown>).certificates as { kind: string }[]).filter((c) => c.kind !== "ADR");
    repo.find.mockResolvedValue({ profile: prepared({ certificates: certs, adrCapable: true }), lanes: [] });
    await expect(haulierService.approve(C, U, "manager", H, 4)).rejects.toMatchObject({ message: "Before a manager approves the haulier: the ADR certificate" });
    await expect(haulierService.approve(C, U, "manager", H, 3)).rejects.toMatchObject({ code: "aborted" });
  });

  it("waits for a manager exactly while approve() would take an answer, and not for who prepared it (Council Outlay 16, step 4)", async () => {
    const at = new Date("2026-10-12T08:00:00Z");
    const events = [{ kind: "profile_updated", customerId: H, byUserId: U, at, changes: { insuranceLimit: {} } }];
    repo.preparationEventsOf.mockResolvedValue(events);
    repo.preparationEvents.mockResolvedValue(events);
    repo.listWithLaneCounts.mockResolvedValue([{ profile: prepared(), laneCount: 0 }, { profile: record({ customerId: H2 }), laneCount: 0 }]);
    const [papers, ...more] = await haulierService.waitingForApproval(C);
    expect(more).toEqual([]);
    expect(papers).toMatchObject({ customerId: H, isNew: true, missing: "Before a manager approves the haulier: the insurance certificate, the road transport licence (koncese)" });

    const ready = record({ vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null });
    repo.listWithLaneCounts.mockResolvedValue([{ profile: ready, laneCount: 0 }]);
    repo.find.mockResolvedValue({ profile: ready, lanes: [] });
    const [w] = await haulierService.waitingForApproval(C);
    expect(w).toMatchObject({ missing: null, preparers: [U], since: at.toISOString() });
    const own = w!.refusalFor({ userId: U, role: "manager" });
    expect(own).toBeTruthy();
    await expect(haulierService.approve(C, U, "manager", H, 4)).rejects.toMatchObject({ message: own });
    expect(w!.refusalFor({ userId: "someone-else", role: "manager" })).toBeNull();
  });

  it("lists what an approval waits for first by the rule the Approvals tab and the Cockpit's Not ready to approve go by", async () => {
    repo.preparationEventsOf.mockResolvedValue([]);
    const ready = record({ customerId: H2, vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null });
    repo.listWithLaneCounts.mockResolvedValue([{ profile: prepared(), laneCount: 0 }, { profile: ready, laneCount: 0 }]);
    const waiting = await haulierService.waitingForApproval(C);
    const list = await haulierService.list(C, {});
    expect(waiting).toHaveLength(2);
    for (const w of waiting) expect(list.find((h) => h.customerId === w.customerId)!.approvalWaitsFor).toBe(w.missing);
    expect(list.find((h) => h.customerId === H)!.approvalWaitsFor).toMatch(/the insurance certificate/);
    expect(list.find((h) => h.customerId === H2)!.approvalWaitsFor).toBeNull();
    // An approved haulier waits for nothing.
    repo.listWithLaneCounts.mockResolvedValue([{ profile: record(), laneCount: 0 }]);
    expect((await haulierService.list(C, {})).map((h) => h.approvalWaitsFor)).toEqual([null, null]);
  });

  it("a new one is screened first, on the page and by the server; one approved before is not stopped for it (Owl Council 4, F11)", async () => {
    repo.preparationEventsOf.mockResolvedValue([]);
    vi.mocked(customers._internalScreeningOf).mockResolvedValue({ parties: [] });
    try {
      const ready = record({ vetted: null, approvedAt: null, approvedBy: null, approvedByUserId: null });
      repo.listWithLaneCounts.mockResolvedValue([{ profile: ready, laneCount: 0 }]);
      repo.find.mockResolvedValue({ profile: ready, lanes: [] });
      const [w] = await haulierService.waitingForApproval(C);
      expect(w!.missing).toMatch(/^Screen it against the sanctions lists first/);
      await expect(haulierService.approve(C, U, "superadmin", H, 4)).rejects.toMatchObject({ code: "failed_precondition", message: w!.missing });
      expect(repo.save).not.toHaveBeenCalled();
      repo.find.mockResolvedValue({ profile: record(), lanes: [] });
      repo.save.mockResolvedValue(record({ version: 5 }));
      await expect(haulierService.approve(C, U, "superadmin", H, 4)).resolves.toBeTruthy();
    } finally {
      vi.mocked(customers._internalScreeningOf).mockImplementation((async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) as never);
    }
  });

  // TRC-1369: a supplier still waiting in Company approval was approved as a haulier.
  it("waits for the company's own approval in the Customer Database, and says so", async () => {
    repo.find.mockResolvedValue({ profile: prepared({ certificates: (record() as Record<string, unknown>).certificates }), lanes: [] });
    haulierList.mockResolvedValue({ hauliers: [{ ...company(H, "Bravo Trans"), approvalStatus: "pending" }] });
    expect((await haulierService.get(C, H)).companyApproval).toBe("pending");
    await expect(haulierService.approve(C, U, "manager", H, 4)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("still waits in Company approval") });
    haulierList.mockResolvedValue({ hauliers: [{ ...company(H, "Bravo Trans"), approvalStatus: "declined" }] });
    await expect(haulierService.approve(C, U, "manager", H, 4)).rejects.toMatchObject({ message: expect.stringContaining("was declined") });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("approved, the values as typed count: written with who and when, and the history says what", async () => {
    repo.find.mockResolvedValue({ profile: prepared({ certificates: (record() as Record<string, unknown>).certificates }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.approve(C, U, "manager", H, 4);
    const [, , version, values, lanes, event] = repo.save.mock.calls[0];
    expect(version).toBe(4);
    expect(lanes).toBeNull();
    expect(values).toMatchObject({ vetted: { insuranceValidTo: "2027-06-30", licenceNo: "KON-1", adrCapable: false, preferredLanes: [] }, approvedBy: "Jana Nováková", approvedByUserId: U });
    expect(values).not.toHaveProperty("preferredLanes");
    expect(event).toMatchObject({ kind: "haulier_approved", payload: expect.objectContaining({ summary: expect.stringMatching(/^Approved with its certificates: insured to 2027-06-30, licence unlimited, 0 preferred lanes$/) }) });
  });

  // Test Council S7-03: the haulier's invoices are read by the VAT id and country it was approved with.
  it("keeps the VAT id and country it has in the Customer Database with the approval, and says when they changed since", async () => {
    repo.find.mockResolvedValue({ profile: prepared({ certificates: (record() as Record<string, unknown>).certificates }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    const company = (await haulierService.get(C, H)) as { dic: string; country: string };
    await haulierService.approve(C, U, "manager", H, 4);
    const identity = { dic: company.dic.toUpperCase(), country: company.country.toUpperCase() };
    expect(repo.save.mock.calls[0][3]).toMatchObject({ vetted: { vatIdentity: identity } });

    // Approved with these: nothing waits. Approved with others (the VAT id cleared since, say): it shows as changed.
    const approvedRow = record() as Record<string, unknown>;
    repo.find.mockResolvedValue({ profile: { ...approvedRow, vetted: { ...(approvedRow.vetted as object), vatIdentity: identity } }, lanes: [] });
    expect((await haulierService.get(C, H)).profile.pendingApproval).toEqual([]);
    repo.find.mockResolvedValue({ profile: { ...approvedRow, vetted: { ...(approvedRow.vetted as object), vatIdentity: { dic: "CZ99999999", country: "CZ" } } }, lanes: [] });
    const changed = await haulierService.get(C, H);
    expect(changed.profile.pendingApproval).toEqual(["VAT id or country"]);
    expect(changed.issues).toContainEqual(expect.objectContaining({ code: "pending_approval", message: expect.stringContaining("(VAT id or country)") }));
    // Insurance and licence still read as approved: the identity is no field of the profile.
    expect(changed.profile).not.toHaveProperty("vatIdentity");
  });

  // Review 3, minor 9: a haulier approved before the identity was kept has no second layer until approved again.
  it("says so of a haulier whose approval keeps no VAT id and country yet, so a manager approves it again", async () => {
    const old = record() as Record<string, unknown>;
    const { vatIdentity: _none, ...vettedBefore } = old.vetted as Record<string, unknown>;
    repo.find.mockResolvedValue({ profile: { ...old, vetted: vettedBefore }, lanes: [] });
    const h = await haulierService.get(C, H);
    expect(h.profile.pendingApproval).toEqual(["VAT id and country: not kept with the approval yet, approve again"]);
    expect(h.status).toBe("warning");
    expect(h.issues).toEqual([expect.objectContaining({ code: "pending_approval", severity: "warn" })]);
    // The hauliers list - and "Ready for the go", which counts the hauliers that are ok - says it too.
    repo.listWithLaneCounts.mockResolvedValue([{ profile: { ...old, vetted: vettedBefore }, laneCount: 0 }]);
    expect((await haulierService.list(C, {})).find((x) => x.customerId === H)).toMatchObject({ status: "warning", issues: [expect.objectContaining({ code: "pending_approval" })] });
  });

  it("changed for the better after the approval, the approved values count until a manager approves the change", async () => {
    // Approved insured to 2027-06-30; since then someone typed a later end date, and a new preferred lane.
    const approvedRow = record();
    const lane = { id: "l1", originPostcodeFrom: "10000", originPostcodeTo: "19999", destPostcodeFrom: "60000", destPostcodeTo: "69999", serviceKind: "ANY", note: "" };
    repo.find.mockResolvedValue({ profile: { ...approvedRow, insuranceValidTo: "2028-06-30" }, lanes: [lane] });
    const h = await haulierService.get(C, H);
    expect(h.status).toBe("warning");
    expect(h.profile.pendingApproval).toEqual(["insurance", "preferred lanes"]);
    expect(h.issues).toEqual([expect.objectContaining({ code: "pending_approval", severity: "warn", message: expect.stringContaining("(insurance, preferred lanes)") })]);
  });

  // Test Council S7-06. This replaces the case that pinned the fault: an end date already past, typed
  // after the approval, left the haulier at "warning" and on trips until a manager approved it.
  it("changed for the worse after the approval, the typed value counts at once: the haulier is kept off trips", async () => {
    const blocks = async (typed: Record<string, unknown>) => {
      repo.find.mockResolvedValue({ profile: { ...record(), ...typed }, lanes: [] });
      const h = await haulierService.get(C, H);
      return { status: h.status, codes: h.issues.filter((i) => i.severity === "block").map((i) => i.code) };
    };
    // The insurance was cancelled: its end date is past
    expect(await blocks({ insuranceValidTo: "2026-01-01" })).toEqual({ status: "blocked", codes: ["insurance_expired"] });
    // Someone cleared the insurance, or its limit: it counts as none
    expect(await blocks({ insuranceValidTo: null })).toEqual({ status: "blocked", codes: ["missing_insurance"] });
    expect(await blocks({ insuranceLimit: null })).toEqual({ status: "blocked", codes: ["missing_insurance"] });
    // The licence ended, or was cleared
    expect(await blocks({ licenceUnlimited: false, licenceValidTo: "2026-09-30" })).toEqual({ status: "blocked", codes: ["licence_expired"] });
    expect(await blocks({ licenceNo: "" })).toEqual({ status: "blocked", codes: ["missing_licence"] });
  });

  it("takes a certificate from any user onto the saved profile, kept in the documents bucket, and serves it back", async () => {
    repo.find.mockResolvedValue({ profile: prepared(), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    await haulierService.addCertificate(C, U, H, { kind: "INSURANCE", fileName: "pojistka.pdf", fileBase64: pdf });
    expect(bucket.upload).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${C}/haulier-certificates/`)), expect.any(Buffer), { contentType: "application/pdf" });
    const [, , , values, , event] = repo.save.mock.calls[0];
    expect(values.certificates).toEqual([expect.objectContaining({ kind: "INSURANCE", fileName: "pojistka.pdf", uploadedBy: "Jana Nováková", uploadedByUserId: U })]);
    expect(event).toMatchObject({ kind: "haulier_certificate_added", payload: expect.objectContaining({ summary: "Insurance certificate attached: pojistka.pdf" }) });
    await expect(haulierService.addCertificate(C, U, H, { kind: "PASSPORT", fileName: "x.pdf", fileBase64: pdf })).rejects.toMatchObject({ code: "invalid_argument" });
    repo.find.mockResolvedValue(null);
    await expect(haulierService.addCertificate(C, U, H, { kind: "LICENCE", fileName: "k.pdf", fileBase64: pdf })).rejects.toMatchObject({ code: "failed_precondition" });
    repo.find.mockResolvedValue({ profile: record(), lanes: [] });
    expect(await haulierService.certificateFile(C, H, "cert-LICENCE")).toMatchObject({ fileName: "LICENCE.pdf", contentType: "application/pdf" });
    await expect(haulierService.certificateFile(C, H, "nope")).rejects.toMatchObject({ code: "not_found" });
  });

  // Mock test TRC-1414: the manager who prepared the profile approved it themselves.
  it("is refused to the manager who prepared the profile since its last approval, and said so before they try; a superadmin may", async () => {
    const M = "00000000-0000-0000-0000-0000000000b1";
    const OTHER = "00000000-0000-0000-0000-0000000000b2";
    repo.find.mockResolvedValue({ profile: prepared({ certificates: (record() as Record<string, unknown>).certificates }), lanes: [] });
    repo.save.mockResolvedValue(record({ version: 5 }));
    repo.preparationEvents.mockResolvedValue([
      { kind: "profile_created", byUserId: M, changes: { insuranceValidTo: { before: null, after: "2027-06-30" } }, at: new Date("2026-10-14T08:00:00Z") },
      { kind: "haulier_certificate_added", byUserId: M, changes: {}, at: new Date("2026-10-14T08:05:00Z") },
    ]);
    await expect(haulierService.approve(C, M, "manager", H, 4)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^You prepared this profile/) });
    await expect(haulierService.approve(C, M, "admin", H, 4)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(await haulierService.selfApprovalCheck(C, M, "manager", H)).toMatch(/another manager approves it$/);
    expect(repo.save).not.toHaveBeenCalled();
    // Another manager approves it; so may a superadmin who prepared it (a company with one manager is not stuck).
    expect(await haulierService.selfApprovalCheck(C, OTHER, "manager", H)).toBeNull();
    await haulierService.approve(C, OTHER, "manager", H, 4);
    await haulierService.approve(C, M, "superadmin", H, 4);
    expect(repo.save).toHaveBeenCalledTimes(2);
  });

  it("an approval from before certificates were kept asks for the missing ones, without stopping the haulier", async () => {
    repo.find.mockResolvedValue({ profile: record({ approvedBy: "Before the approval step", approvedByUserId: null, certificates: [] }), lanes: [] });
    const h = await haulierService.get(C, H);
    expect(h.status).toBe("warning");
    expect(h.profile.approval).toMatchObject({ legacy: true });
    expect(h.issues).toEqual([expect.objectContaining({ code: "missing_certificate", message: "No insurance certificate, road transport licence (koncese) on file" })]);
  });
});
