import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { strFromU8, unzipSync, zipSync } from "fflate";

// Minor bugs of the system-28 mock-test run in tariffs: a broken workbook, a valid-to before the
// valid-from, and the day a version is activated from. The service runs against stand-ins.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(), _internalCustomerPipelineList: vi.fn() } }));
const repo = vi.hoisted(() => ({
  find: vi.fn(),
  findVersion: vi.fn(),
  bindingOn: vi.fn(),
  activatedVersions: vi.fn(),
  createVersion: vi.fn(),
  activate: vi.fn(),
}));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: repo }));
vi.mock("../services/fuelIndex.service", () => ({ fuelIndexService: { list: vi.fn(async () => []) } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));

import { tariffService } from "../services/tariff.service";
import { loadWorkbookTables, UnreadableFileError } from "../lib/tariffWorkbook";
import type { TariffVersionInput } from "../interfaces/interfaces";
import type { TruckingTariffRecord } from "../schemas/truckingTariff.schema";

const C = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const T = "00000000-0000-0000-0000-0000000000a1";
const V = "00000000-0000-0000-0000-0000000000b1";

const tariff = {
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
} as unknown as TruckingTariffRecord;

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
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  repo.find.mockResolvedValue(tariff);
  repo.bindingOn.mockResolvedValue([]);
  repo.activatedVersions.mockResolvedValue([]);
});

afterEach(() => vi.useRealTimers());

describe("a broken .xlsx (TRC-1579)", () => {
  it("is refused as unreadable when xl/workbook.xml is missing, not read as an empty workbook", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Meta").addRow(["Valid from", "2026-11-01"]);
    const files = unzipSync(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(Object.keys(files)).toContain("xl/workbook.xml");
    delete files["xl/workbook.xml"];
    const broken = Buffer.from(zipSync(files));
    expect(strFromU8(broken.subarray(0, 2))).toBe("PK");
    await expect(loadWorkbookTables(broken)).rejects.toBeInstanceOf(UnreadableFileError);
    await expect(loadWorkbookTables(broken)).rejects.toThrow("The file could not be opened as an Excel workbook");
  });
});

describe("a draft whose valid-to is before its valid-from (TRC-1594)", () => {
  it("is saved, with the error finding, and no valid-to in the column the database checks", async () => {
    repo.createVersion.mockImplementation(async (_c, _t, values) => version({ ...values }));
    const bad = input({ validFrom: "2027-02-01", validTo: "2027-01-31" });
    const v = await tariffService.saveDraft(C, U, tariff, bad, null);
    const [, , values] = repo.createVersion.mock.calls[0];
    expect(values).toMatchObject({ validFrom: "2027-02-01", validTo: null });
    expect(values.input.validTo).toBe("2027-01-31");
    expect(v.errorCount).toBeGreaterThan(0);
  });
});

describe("an activated version (TRC-1707)", () => {
  it("stores the day it is activated from in its input too, so the card and the template agree with the header", async () => {
    repo.findVersion.mockResolvedValue(version());
    repo.activate.mockImplementation(async (_c, _id, values) => ({ ok: true, version: version({ ...values, activatedAt: new Date() }) }));
    const v = await tariffService.activate(C, U, "manager", V, "2026-10-20");
    const [, , values] = repo.activate.mock.calls[0];
    expect(values.input.validFrom).toBe("2026-10-20");
    expect(v.validFrom).toBe("2026-10-20");
    expect(v.input.validFrom).toBe("2026-10-20");
  });
});
