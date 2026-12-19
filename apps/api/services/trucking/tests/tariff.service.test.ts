import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The service runs for real against stand-ins for its repositories and the customers service.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(), _internalCustomerPipelineList: vi.fn() } }));
const repo = vi.hoisted(() => ({
  list: vi.fn(),
  find: vi.fn(),
  createTariff: vi.fn(),
  updateTariff: vi.fn(),
  versionSummaries: vi.fn(),
  findVersion: vi.fn(),
  bindingOn: vi.fn(),
  activatedVersions: vi.fn(),
  activatedVersionsOf: vi.fn(),
  findVersions: vi.fn(),
  createVersion: vi.fn(),
  activate: vi.fn(),
  discard: vi.fn(),
}));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: repo }));
const fuel = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../services/fuelIndex.service", () => ({ fuelIndexService: fuel }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));

import { customers } from "~encore/clients";
import { BUY_RISE_FOUR_EYES, tariffService } from "../services/tariff.service";
import type { TariffVersionInput } from "../interfaces/interfaces";

const C = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const T = "00000000-0000-0000-0000-0000000000a1";
const V = "00000000-0000-0000-0000-0000000000b1";
const H = "00000000-0000-0000-0000-0000000000c1";

const tariff = (over: object = {}) => ({
  id: T,
  companyId: C,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
  side: "SELL",
  scope: "LTL",
  mode: "MATRIX",
  name: "Standard LTL",
  ownerCustomerId: null,
  currency: "CZK",
  zoneBy: "DESTINATION",
  discountPercent: null,
  ...over,
});

const input = (over: Partial<TariffVersionInput> = {}): TariffVersionInput => ({
  validFrom: "2026-11-01",
  validTo: null,
  factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
  rounding: { weightStepKg: 1, moneyStep: 0.01 },
  zones: [{ code: "1", label: "CZ", postcodeFrom: "10000", postcodeTo: "79999", remote: false }],
  bands: [{ id: "b1", basis: "KG", fromExcl: 0, toIncl: null }],
  rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount: 5, priceType: "PER_UNIT" }],
  minCharges: [],
  surcharges: [],
  notes: "",
  ...over,
});

const version = (over: object = {}) => ({
  id: V,
  companyId: C,
  createdAt: new Date("2026-10-01T08:00:00Z"),
  updatedAt: new Date(),
  deletedAt: null,
  tariffId: T,
  versionNo: 2,
  validFrom: "2026-11-01",
  validTo: null,
  input: input(),
  findings: [],
  serviceLevels: ["D1"],
  zoneCount: 1,
  warningCount: 0,
  errorCount: 0,
  createdByUserId: U,
  createdBy: "Jana Nováková",
  activatedAt: null,
  activatedBy: null,
  supersededAt: null,
  parseFindings: [],
  sourceFileName: null,
  sourceSha256: null,
  sourceKey: null,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  repo.find.mockResolvedValue(tariff());
  repo.versionSummaries.mockResolvedValue([]);
  repo.bindingOn.mockResolvedValue([]);
  repo.activatedVersions.mockResolvedValue([]);
  fuel.list.mockResolvedValue([]);
  vi.mocked(customers._internalCustomerPipelineList).mockResolvedValue({ data: [{ id: H, companyName: "Rychlá doprava s.r.o.", status: "Active", label: "CLIENT", salesOwner: "", createdAt: "" }] } as never);
  vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [] });
});

afterEach(() => vi.useRealTimers());

describe("tariffs", () => {
  it("lists tariffs with their active and next version and drafts", async () => {
    repo.list.mockResolvedValue([tariff({ side: "BUY", ownerCustomerId: H, name: "Rychlá LTL" })]);
    repo.versionSummaries.mockResolvedValue([
      version({ id: "v4", versionNo: 4 }),
      version({ id: "v3", versionNo: 3, activatedAt: new Date(), validFrom: "2026-12-01" }),
      version({ id: "v2", versionNo: 2, activatedAt: new Date(), validFrom: "2026-11-01" }),
      version({ id: "v1", versionNo: 1, activatedAt: new Date(), validFrom: "2026-01-01", validTo: "2026-10-31" }),
    ]);
    const [item] = await tariffService.list(C, { side: "BUY" });
    expect(item).toMatchObject({ ownerName: "Rychlá doprava s.r.o.", draftCount: 1, activeVersion: { id: "v1", status: "ACTIVE" }, nextVersion: { id: "v2", status: "SCHEDULED" } });
  });

  it("lets only a manager create, update or add versions", async () => {
    const create = { side: "SELL" as const, scope: "LTL" as const, mode: "MATRIX" as const, name: "Standard", ownerCustomerId: null, currency: "CZK" as const, zoneBy: "DESTINATION" as const, discountPercent: null };
    await expect(tariffService.create(C, U, "user", create)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(tariffService.update(C, U, "user", T, { name: "x" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(tariffService.createVersion(C, U, "user", T, input())).rejects.toMatchObject({ code: "permission_denied" });
    await expect(tariffService.activate(C, U, "user", V, "2026-11-01")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(tariffService.discard(C, U, "user", V)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("refuses a second tariff of the same side, scope and owner with 409", async () => {
    repo.createTariff.mockResolvedValue(null);
    const create = { side: "SELL" as const, scope: "LTL" as const, mode: "MATRIX" as const, name: "Standard", ownerCustomerId: null, currency: "CZK" as const, zoneBy: "DESTINATION" as const, discountPercent: null };
    await expect(tariffService.create(C, U, "manager", create)).rejects.toMatchObject({ code: "aborted" });
    expect(repo.createTariff.mock.calls[0][2]).toMatchObject({ kind: "tariff_created", byName: "Jana Nováková" });
  });

  it("refuses a buy tariff for a company that is not a haulier", async () => {
    const create = { side: "BUY" as const, scope: "LTL" as const, mode: "MATRIX" as const, name: "X", ownerCustomerId: H, currency: "EUR" as const, zoneBy: "DESTINATION" as const, discountPercent: null };
    await expect(tariffService.create(C, U, "admin", create)).rejects.toMatchObject({ code: "invalid_argument", message: "A buy tariff belongs to a haulier: this company is not one" });
  });

  it("refuses prices of its own on a discount tariff", async () => {
    repo.find.mockResolvedValue(tariff({ mode: "DISCOUNT", ownerCustomerId: H, discountPercent: 5 }));
    await expect(tariffService.createVersion(C, U, "manager", T, input())).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

// CDB-1132: the tariff page says "Not in use" beside a buy tariff's haulier without reading the whole haulier list.
describe("a tariff's owner in use", () => {
  const haulier = (inUse: boolean) => ({ id: H, companyName: "Rychlá doprava s.r.o.", ico: "", dic: "", city: "", country: "CZ", rating: null, ratingReason: "", inUse, approvalStatus: "" });

  it("is false for a buy tariff whose haulier the Customer Database has Not in use", async () => {
    repo.find.mockResolvedValue(tariff({ side: "BUY", ownerCustomerId: H }));
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [haulier(false)] });
    expect(await tariffService.get(C, T)).toMatchObject({ ownerName: "Rychlá doprava s.r.o.", ownerInUse: false });
    expect(customers._internalHaulierList).toHaveBeenCalledWith({ ids: [H] });
  });

  it("is true for a buy tariff whose haulier is in use, or is no longer listed as one", async () => {
    repo.find.mockResolvedValue(tariff({ side: "BUY", ownerCustomerId: H }));
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [haulier(true)] });
    expect(await tariffService.get(C, T)).toMatchObject({ ownerInUse: true });
    vi.mocked(customers._internalHaulierList).mockResolvedValue({ hauliers: [] });
    expect(await tariffService.get(C, T)).toMatchObject({ ownerInUse: true });
  });

  it("is true for a sell tariff, whose owner is a customer, without asking for hauliers", async () => {
    repo.find.mockResolvedValue(tariff({ side: "SELL", ownerCustomerId: H }));
    expect(await tariffService.get(C, T)).toMatchObject({ ownerInUse: true });
    repo.find.mockResolvedValue(tariff());
    expect(await tariffService.get(C, T)).toMatchObject({ ownerInUse: true });
    expect(customers._internalHaulierList).not.toHaveBeenCalled();
  });
});

describe("versions", () => {
  it("saves a draft with its findings even when they hold errors", async () => {
    repo.createVersion.mockImplementation(async (_c, _t, values) => version({ ...values }));
    const bad = input({ rates: [{ serviceLevel: "D1", zoneCode: "9", bandId: "b1", amount: 5, priceType: "PER_UNIT" }] });
    const v = await tariffService.createVersion(C, U, "manager", T, bad);
    expect(v.status).toBe("DRAFT");
    expect(v.findings).toEqual([expect.objectContaining({ severity: "error", message: "Unknown zone 9" })]);
    const [, , values, event] = repo.createVersion.mock.calls[0];
    expect(values).toMatchObject({ errorCount: 1, serviceLevels: ["D1"], zoneCount: 1, createdBy: "Jana Nováková" });
    expect(event).toMatchObject({ kind: "tariff_version_created" });
  });

  it("refuses to activate a version with errors", async () => {
    repo.findVersion.mockResolvedValue(version({ input: input({ rates: [{ serviceLevel: "D1", zoneCode: "9", bandId: "b1", amount: 5, priceType: "PER_UNIT" }] }) }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Fix the 1 error in this version before activating it",
    });
    expect(repo.activate).not.toHaveBeenCalled();
  });

  it("refuses a start in the past, after the version's end, or of a version already activated", async () => {
    repo.findVersion.mockResolvedValue(version());
    await expect(tariffService.activate(C, U, "manager", V, "2026-10-14")).rejects.toMatchObject({ code: "invalid_argument" });
    repo.findVersion.mockResolvedValue(version({ input: input({ validTo: "2026-10-31" }) }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({ code: "invalid_argument" });
    repo.findVersion.mockResolvedValue(version({ activatedAt: new Date() }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({ code: "aborted" });
  });

  it("activates a clean draft from the chosen day, checked against the version binding today", async () => {
    const active = version({ id: "old", activatedAt: new Date(), validFrom: "2026-01-01", input: input({ rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount: 4, priceType: "PER_UNIT" }] }) });
    repo.findVersion.mockResolvedValue(version());
    repo.bindingOn.mockResolvedValue([active]);
    repo.activate.mockImplementation(async (_c, _id, values) => ({ ok: true, version: version({ ...values, activatedAt: new Date() }) }));
    const v = await tariffService.activate(C, U, "manager", V, "2026-10-20");
    expect(v).toMatchObject({ status: "SCHEDULED", validFrom: "2026-10-20", warningCount: 1 });
    const [, id, values, event] = repo.activate.mock.calls[0];
    expect(id).toBe(V);
    expect(values).toMatchObject({ validFrom: "2026-10-20", validTo: null, activatedBy: "Jana Nováková", errorCount: 0 });
    expect(values.findings[0].message).toBe("1 prices change by more than 15 % against the active version");
    expect(event).toMatchObject({ kind: "tariff_version_activated", payload: { changes: { validFrom: { before: "2026-11-01", after: "2026-10-20" } } } });
  });

  it("still refuses a draft whose file had problems: the parse findings count at activation", async () => {
    const parseFindings = [{ severity: "error", message: '"abc" is not a number', where: "Sheet D1, row 5, column F" }];
    repo.findVersion.mockResolvedValue(version({ parseFindings, sourceFileName: "standard.xlsx" }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Fix the 1 error in this version before activating it",
    });
    expect(repo.activate).not.toHaveBeenCalled();
  });

  it("answers 409 when the activation would overlap another binding version", async () => {
    repo.findVersion.mockResolvedValue(version());
    repo.activate.mockResolvedValue({ ok: false, reason: "overlap" });
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({ code: "aborted" });
  });

  it("discards drafts only", async () => {
    repo.findVersion.mockResolvedValue(version({ activatedAt: new Date() }));
    await expect(tariffService.discard(C, U, "manager", V)).rejects.toMatchObject({ code: "failed_precondition" });
    repo.findVersion.mockResolvedValue(version());
    repo.discard.mockResolvedValue(version({ deletedAt: new Date() }));
    await tariffService.discard(C, U, "manager", V);
    expect(repo.discard.mock.calls[0][2]).toMatchObject({ kind: "tariff_version_discarded" });
  });
});

describe("a haulier's buy-price rise (Owl Council 3, D17, H5)", () => {
  const OTHER = "00000000-0000-0000-0000-000000000009";
  const rate = (amount: number) => input({ rates: [{ serviceLevel: "D1", zoneCode: "1", bandId: "b1", amount, priceType: "PER_UNIT" }] });
  const buyTariff = () => repo.find.mockResolvedValue(tariff({ side: "BUY", ownerCustomerId: H, name: "Rychlá doprava LTL" }));
  const old = (amount: number, over: object = {}) => version({ id: "old", activatedAt: new Date("2026-01-01T08:00:00Z"), validFrom: "2026-01-01", input: rate(amount), ...over });
  // The tariff's activated versions, as the rise check reads them (the draft itself is never one of them).
  const activated = (...versions: object[]) => repo.activatedVersions.mockResolvedValue(versions);
  const binding = (amount: number) => activated(old(amount));
  const activates = () => repo.activate.mockImplementation(async (_c, _id, values) => ({ ok: true, version: version({ ...values, activatedAt: new Date() }) }));

  it("is activated by a second manager, never the one who uploaded it", async () => {
    buyTariff();
    binding(4);
    activates();
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({
      code: "permission_denied",
      message: "This version raises the haulier's buy prices: a second manager activates it, not the one who uploaded it: 1 price up (at most +25 %)",
    });
    expect(repo.activate).not.toHaveBeenCalled();
    expect((await tariffService.activate(C, OTHER, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
  });

  it("waits for a second manager while it rises, and is rejected by them with a reason its uploader is told (Council Outlay 16, D26)", async () => {
    buyTariff();
    binding(4);
    repo.list.mockResolvedValue([tariff({ side: "BUY", ownerCustomerId: H, name: "Rychlá doprava LTL" })]);
    repo.versionSummaries.mockResolvedValue([version(), version({ id: "broken", errorCount: 1 }), old(4)]);
    // Read once for the whole list: the activated versions of the tariffs with a draft, then those drafts.
    repo.activatedVersionsOf.mockResolvedValue([old(4)]);
    repo.findVersions.mockResolvedValue([version({ input: rate(5) })]);
    repo.findVersion.mockReset();
    const [waiting, ...more] = await tariffService.buyRisesWaiting(C);
    expect(more).toEqual([]);
    expect(repo.activatedVersionsOf.mock.calls).toEqual([[C, [version().tariffId]]]);
    expect(repo.findVersions.mock.calls).toEqual([[C, [V]]]);
    expect(repo.findVersion).not.toHaveBeenCalled();
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    expect(waiting).toMatchObject({ versionId: V, name: "Rychlá doprava LTL v2", haulierName: "Rychlá doprava s.r.o.", rise: ["1 price up (at most +25 %)"] });
    expect([waiting!.refusalFor({ userId: U, role: "manager" }), waiting!.refusalFor({ userId: OTHER, role: "manager" })]).toEqual([BUY_RISE_FOUR_EYES, null]);

    await expect(tariffService.discard(C, OTHER, "manager", V)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.discard).not.toHaveBeenCalled();
    repo.discard.mockResolvedValue(version({ deletedAt: new Date() }));
    await tariffService.discard(C, OTHER, "manager", V, "Too dear");
    expect(repo.discard.mock.calls[0]![2].payload).toMatchObject({ reason: "Too dear", answer: { title: "Buy prices rejected · Rychlá doprava LTL v2", to: [U] } });
    // Nor does one whose last day has gone: it cannot be activated any more.
    repo.versionSummaries.mockResolvedValue([version({ validFrom: "2026-09-01", validTo: "2026-10-14" })]);
    expect(await tariffService.buyRisesWaiting(C)).toEqual([]);
    repo.versionSummaries.mockResolvedValue([version()]);
    // A draft that does not rise waits for nobody.
    repo.findVersions.mockResolvedValue([version({ input: rate(4) })]);
    expect(await tariffService.buyRisesWaiting(C)).toEqual([]);
    // Nor one of a tariff never activated: there is nothing it rises above, and its file is not read.
    repo.activatedVersionsOf.mockResolvedValue([]);
    repo.findVersions.mockClear();
    repo.findVersions.mockResolvedValue([]);
    expect(await tariffService.buyRisesWaiting(C)).toEqual([]);
    expect(repo.findVersions.mock.calls).toEqual([[C, []]]);
  });

  it("is checked against the version binding on the day it starts", async () => {
    buyTariff();
    binding(4);
    activates();
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-12-01")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.activatedVersions).toHaveBeenCalledWith(C, T);
    // Two versions: the one binding on the first day counts, not the cheaper one that ended before it.
    activated(old(3, { id: "older", validFrom: "2025-01-01", validTo: "2025-12-31" }), old(6));
    expect((await tariffService.activate(C, U, "manager", V, "2026-12-01")).status).toBe("SCHEDULED");
  });

  // Test Council S7-05: the old list ends on 31 December and the new one starts on 1 January, so nothing
  // binds on its first day - it was let through as "a first version". This test replaces the case that
  // pinned that ("nothing binding" passing for the uploader).
  it("the 1 January renewal is checked against the list that ended on 31 December", async () => {
    buyTariff();
    activates();
    activated(old(4, { validTo: "2026-12-31" }));
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    await expect(tariffService.activate(C, U, "manager", V, "2027-01-01")).rejects.toMatchObject({
      code: "permission_denied",
      message: "This version raises the haulier's buy prices: a second manager activates it, not the one who uploaded it: 1 price up (at most +25 %)",
    });
    expect(repo.activate).not.toHaveBeenCalled();
    expect((await tariffService.activate(C, OTHER, "manager", V, "2027-01-01")).status).toBe("SCHEDULED");
  });

  it("a list that lapsed some time ago, or a gap made on purpose, is no way round the second manager", async () => {
    buyTariff();
    activates();
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    // Lapsed in the summer
    activated(old(4, { validTo: "2026-06-30" }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({ code: "permission_denied" });
    // The two clicks: a copy at the old prices valid to today, then the rise from tomorrow
    activated(old(4, { validTo: "2026-10-14" }), old(4, { id: "copy", activatedAt: new Date("2026-10-15T09:00:00Z"), validFrom: "2026-10-15", validTo: "2026-10-15" }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-10-16")).rejects.toMatchObject({ code: "permission_denied" });
    // The only other version was replaced before it started: still what the haulier was last given
    activated(old(4, { validFrom: "2026-12-01", supersededAt: new Date("2026-10-10T08:00:00Z") }));
    await expect(tariffService.activate(C, U, "manager", V, "2026-11-01")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.activate).not.toHaveBeenCalled();
  });

  // Review of system-26: each of these raised what a shipment costs with every price cell as it was.
  it("is a second manager's to activate when it raises the chargeable weight, puts a minimum on a priced lane, cuts a narrower zone or hides a rise behind a one-day version", async () => {
    buyTariff();
    activates();
    binding(5);
    const refused = async (draft: object, validFrom = "2026-11-01") => {
      repo.findVersion.mockResolvedValue(version({ input: rate(5), ...draft }));
      await expect(tariffService.activate(C, U, "manager", V, validFrom)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining(BUY_RISE_FOUR_EYES) });
    };
    await refused({ input: { ...rate(5), factors: { kgPerLdm: 1750, kgPerCbm: 500, kgPerPalletPlace: 400 } } });
    await refused({ input: { ...rate(5), rounding: { weightStepKg: 500, moneyStep: 0.01 } } });
    await refused({ input: { ...rate(5), minCharges: [{ serviceLevel: "D1", zoneCode: "1", amount: 5000 }] } });
    const narrow = rate(5);
    await refused({
      input: {
        ...narrow,
        zones: [...narrow.zones, { code: "1A", label: "Praha centre", postcodeFrom: "11000", postcodeTo: "11999", remote: false }],
        rates: [...narrow.rates, { serviceLevel: "D1", zoneCode: "1A", bandId: "b1", amount: 9, priceType: "PER_UNIT" }],
      },
    });
    // The old list to 30 November, a copy without the lane for 1 December, the rise from 2 December.
    activated(
      old(5, { validTo: "2026-11-30" }),
      old(5, { id: "day", activatedAt: new Date("2026-10-15T08:00:00Z"), validFrom: "2026-12-01", validTo: "2026-12-01", input: { ...rate(5), rates: [] } }),
    );
    await refused({ input: rate(10) }, "2026-12-02");
    expect(repo.activate).not.toHaveBeenCalled();
    // A second manager activates it.
    expect((await tariffService.activate(C, OTHER, "manager", V, "2026-12-02")).status).toBe("SCHEDULED");
  });

  it("does not stop the uploader for a cut, the tariff's very first version, or a sell price", async () => {
    buyTariff();
    activates();
    binding(6);
    repo.findVersion.mockResolvedValue(version({ input: rate(5) }));
    expect((await tariffService.activate(C, U, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
    // A cut against the list that ended
    activated(old(6, { validTo: "2026-10-31" }));
    expect((await tariffService.activate(C, U, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
    // No other version was ever activated (the draft itself does not count)
    activated();
    expect((await tariffService.activate(C, U, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
    activated(version({ activatedAt: new Date(), input: rate(4) }));
    expect((await tariffService.activate(C, U, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
    repo.find.mockResolvedValue(tariff());
    binding(4);
    expect((await tariffService.activate(C, U, "manager", V, "2026-11-01")).status).toBe("SCHEDULED");
  });
});
