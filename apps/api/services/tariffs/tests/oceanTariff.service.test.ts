import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: { _internalCompaniesWithRole: vi.fn() }, auth: { placeLookup: vi.fn() } }));
vi.mock("../../../lib/userNames", () => ({ userRefs: vi.fn(async () => new Map([["user-1", { name: "Jana Nová", email: "", role: "manager" }]])) }));
vi.mock("../storage/tariffFileBucket", () => ({ tariffFileBucket: { upload: vi.fn(), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../services/oceanLayoutReader.service", () => ({ readOceanLayout: vi.fn() }));
vi.mock("../repositories/tariff.repository", () => ({
  tariffRepository: {
    list: vi.fn(),
    get: vi.fn(),
    versionsOf: vi.fn(),
    getVersion: vi.fn(),
    createDraft: vi.fn(),
    approve: vi.fn(),
    setDates: vi.fn(),
    update: vi.fn(),
    oceanPorts: vi.fn(),
    pendingOceanPorts: vi.fn(),
    setOceanPort: vi.fn(),
    oceanPicks: vi.fn(),
    oceanCandidates: vi.fn(),
    oceanRoute: vi.fn(),
    sameFile: vi.fn(),
    changesOf: vi.fn(async () => []),
    replaceDraft: vi.fn(),
  },
}));

import ExcelJS from "exceljs";
import { auth, customers } from "~encore/clients";
import type { OceanData, OceanLayout, OceanPlace } from "../interfaces/interfaces";
import { tariffRepository, type OceanRateWithPorts } from "../repositories/tariff.repository";
import type { OceanPortRecord, TariffRecord, TariffVersionRecord } from "../schemas/tariff.schema";
import { readOceanLayout } from "../services/oceanLayoutReader.service";
import { tariffFileBucket } from "../storage/tariffFileBucket";
import { findingsAfterPick, oceanTariffService } from "../services/oceanTariff.service";

const COMPANY = "company-1";
const ACTOR = { userID: "user-1", companyID: COMPANY, role: "manager" };
const OOCL = { id: "11111111-1111-4111-8111-111111111111", companyName: "OOCL (Deutschland) GmbH", ico: "", dic: "", city: "Hamburg", country: "DE", rating: null, ratingReason: "", inUse: true, approvalStatus: "" };
const TARIFF_ID = "55555555-5555-4555-8555-555555555555";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";

const repo = vi.mocked(tariffRepository);
const placeLookup = vi.mocked(auth.placeLookup);
const place = (code: string, name: string): OceanPlace => ({ code, name, countryCode: code.slice(0, 2), subdivisionName: null });

// A one-sheet CSV rate document: two rows of ports and prices.
const CSV = "POL;POD;20' Box;40' Box\nHAM / RTM;Shanghai;25;25\nHAM;Fuzhou;200;350\n";
const LAYOUT: OceanLayout = {
  name: "OOCL Export FAK",
  validFrom: "2026-05-01",
  validTo: "2026-05-31",
  tables: [
    {
      label: "Far East",
      sheet: "OOCL",
      headerRow: 1,
      firstDataRow: 2,
      lastDataRow: null,
      pol: "A",
      polFixed: null,
      pod: "B",
      via: null,
      currency: null,
      currencyFixed: "USD",
      prices: [
        { column: "C", equipment: "20DC", label: "20' Box" },
        { column: "D", equipment: "40DC", label: "40' Box" },
      ],
      note: null,
      podCountries: ["CN"],
    },
  ],
  portCodes: { HAM: "DEHAM", RTM: "NLRTM" },
  surcharges: [
    { name: "EBS Emergency Bunker Surcharge", code: "EBS", amount: 70, currency: "USD", basis: "teu", equipment: ["dry"], tables: [0], countries: [], exceptCountries: ["TW"], ports: [], exceptPorts: [], condition: "always", charge: "fcl_baf" },
    { name: "DOC", code: "DOC", amount: 75, currency: "EUR", basis: "bl", equipment: [], tables: [], countries: [], exceptCountries: [], ports: [], exceptPorts: [], condition: "manual_booking", charge: "fcl_documentation" },
  ],
  conditions: [],
  links: [],
};

const upload = (extra: Partial<Parameters<typeof oceanTariffService.upload>[1]> = {}) =>
  oceanTariffService.upload(ACTOR, { supplierCustomerId: OOCL.id, directions: ["export"], fileName: "OOCL.csv", fileBase64: Buffer.from(CSV).toString("base64"), ...extra });

const version = (over: Partial<TariffVersionRecord> = {}): TariffVersionRecord =>
  ({ id: VERSION_ID, tariffId: TARIFF_ID, versionNo: 1, status: "draft", validFrom: "2026-05-01", validTo: "2026-05-31", currency: "USD", layout: LAYOUT, findings: [], preview: [], createdAt: new Date(), updatedAt: new Date(), ...over }) as TariffVersionRecord;
const port = (over: Partial<OceanPortRecord> = {}): OceanPortRecord => ({
  id: "77777777-7777-4777-8777-777777777777",
  companyId: COMPANY,
  versionId: VERSION_ID,
  side: "pod",
  name: "Fuzhou",
  countryHint: null,
  code: "CNFOC",
  status: "manual",
  candidates: [],
  ...over,
});
const tariff = (over: Partial<TariffRecord> = {}): TariffRecord =>
  ({ id: TARIFF_ID, companyId: COMPANY, supplierCustomerId: OOCL.id, mode: "ocean", name: "OOCL Export FAK", ports: [], directions: ["export"], freightModes: [], layout: null, updatedAt: new Date(), ...over }) as TariffRecord;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(customers._internalCompaniesWithRole).mockImplementation(async ({ ids }) => ({ companies: [OOCL].filter((c) => !ids || ids.includes(c.id)) }));
  vi.mocked(readOceanLayout).mockResolvedValue(LAYOUT);
  // The place list: HAM and RTM are known codes; Shanghai has one place, Fuzhou two.
  placeLookup.mockImplementation(async ({ codes, names }) => ({
    byCode: codes.filter((c) => ["DEHAM", "NLRTM", "CNFOC", "KRPUS", "DEBRV"].includes(c)).map((c) => place(c, c)),
    candidates: names.map((n) => (n.name === "Shanghai" ? [place("CNSHA", "Shanghai")] : n.name === "Fuzhou" ? [place("CNFOC", "Fuzhou"), place("CNFZH", "Fuzhou")] : [])),
  }));
  repo.createDraft.mockResolvedValue(version());
  repo.getVersion.mockResolvedValue(version());
  repo.get.mockResolvedValue(tariff());
  repo.oceanPorts.mockResolvedValue([]);
  repo.oceanPicks.mockResolvedValue([]);
  repo.pendingOceanPorts.mockResolvedValue(0);
});

describe("upload", () => {
  it("reads every rate and matches the ports: the tariff's codes, one place by name, the rest to pick", async () => {
    await upload();
    const [, target, fields, data] = repo.createDraft.mock.calls[0]!;
    expect(target).toEqual({ supplierCustomerId: OOCL.id, mode: "ocean", name: "OOCL Export FAK", ports: [], directions: ["export"] });
    const { rates, ports } = data as OceanData;
    expect(rates.map((r) => [r.polName, r.podName, r.prices])).toEqual([
      ["HAM", "Shanghai", { "20DC": 25, "40DC": 25 }],
      ["RTM", "Shanghai", { "20DC": 25, "40DC": 25 }],
      ["HAM", "Fuzhou", { "20DC": 200, "40DC": 350 }],
    ]);
    expect(ports.map((p) => [p.side, p.name, p.code, p.status, p.candidates.length])).toEqual([
      ["pol", "HAM", "DEHAM", "matched", 0],
      ["pol", "RTM", "NLRTM", "matched", 0],
      ["pod", "Shanghai", "CNSHA", "matched", 0],
      ["pod", "Fuzhou", null, "pending", 2],
    ]);
    expect(fields).toMatchObject({ rowCount: 3, currency: "USD", findings: [expect.objectContaining({ code: "ports_pending", count: 1 })] });
    // Ports: a carrier code is named as its port, as the sea pickers name it (mock council S4-2).
    expect(placeLookup.mock.calls.every(([req]) => req.sea === true)).toBe(true);
  });

  it("takes over the ports a user picked on the tariff's earlier versions", async () => {
    repo.get.mockResolvedValue(tariff());
    repo.oceanPicks.mockResolvedValue([{ side: "pod", name: "Fuzhou", countryHint: null, code: "CNFOC", status: "manual" }]);
    await upload({ tariffId: TARIFF_ID });
    expect(repo.oceanPicks).toHaveBeenCalledWith(COMPANY, TARIFF_ID);
    const { ports } = repo.createDraft.mock.calls[0]![3] as OceanData;
    expect(ports.find((p) => p.name === "Fuzhou")).toMatchObject({ code: "CNFOC", status: "manual" });
  });

  const read = async (layout: Partial<OceanLayout>, csv = CSV) => {
    vi.mocked(readOceanLayout).mockResolvedValue({ ...LAYOUT, ...layout });
    await upload({ fileBase64: Buffer.from(csv).toString("base64") });
    const [, , fields, data] = repo.createDraft.mock.calls.at(-1)!;
    return { fields, ports: (data as OceanData).ports, layout: fields.layout as OceanLayout };
  };

  it("matches a surcharge's ports written by name, and stops approval for one it cannot", async () => {
    const bkf = { ...LAYOUT.surcharges[1]!, name: "Booking fee [only for ports: Pusan]", condition: "always" as const };
    const table = { ...LAYOUT.tables[0]!, podCountries: ["CN", "KR"] };
    const known = await read({ tables: [table], surcharges: [bkf] });
    expect(known.layout.surcharges[0]).toMatchObject({ name: "Booking fee", ports: ["KRPUS"] });
    expect(known.fields.findings!.map((f) => f.code)).toEqual(["ports_pending"]);
    const unknown = await read({ surcharges: [{ ...bkf, name: "Booking fee", ports: ["LAGOS"] }] });
    expect(unknown.layout.surcharges[0]).toMatchObject({ name: "Booking fee [only for ports: LAGOS]", ports: [] });
    expect(unknown.fields.findings!.find((f) => f.code === "surcharge_limit")).toMatchObject({ level: "error", count: 1 });
  });

  it.each([
    // [what the new file writes, the earlier pick, taken over?]
    ["Tripoli, Libya", { countryHint: "LB", code: "LBKYE" }, false],
    ["Tripoli, Libya", { countryHint: null, code: "LBKYE" }, false],
    ["Tripoli, Libya", { countryHint: "LB", code: null }, false],
    ["Tripoli, Lebanon", { countryHint: "LB", code: "LBKYE" }, true],
    ["Tripoli, Lebanon", { countryHint: null, code: "LBKYE" }, true],
    ["Tripoli, China", { countryHint: null, code: "HKHKG" }, true],
    // Picked knowing the country the file names: a place listed under its own code (Puerto Rico).
    ["Tripoli, US", { countryHint: "US", code: "PRSJU" }, true],
    // A state: the same name in another one is another port.
    ["Tripoli, ME", { countryHint: null, code: "USPDX" }, false],
    ["Tripoli, OR", { countryHint: null, code: "USPDX" }, true],
  ])("takes a pick over to %s only when it can be of that port (%j)", async (written, pick, taken) => {
    placeLookup.mockImplementation(async ({ codes, names }) => ({
      byCode: codes.filter((c) => c === "USPDX" || c === "DEHAM").map((c) => ({ ...place(c, c), subdivisionName: c === "USPDX" ? "Oregon" : null })),
      candidates: names.map(() => []),
    }));
    const status = pick.code ? ("manual" as const) : ("skipped" as const);
    repo.oceanPicks.mockResolvedValue([{ side: "pod", name: "Tripoli", ...pick, status }]);
    await upload({ tariffId: TARIFF_ID, fileBase64: Buffer.from(`POL;POD;20;40\nHAM;${written};1;2\n`).toString("base64") });
    const { ports } = repo.createDraft.mock.calls.at(-1)![3] as OceanData;
    expect(ports.find((p) => p.side === "pod")).toMatchObject(taken ? { code: pick.code, status } : { code: null, status: "pending" });
  });

  it("does not take a pick of a country the file named over to a table of another country", async () => {
    repo.oceanPicks.mockResolvedValue([{ side: "pod", name: "Fuzhou", countryHint: "LB", code: "LBKYE", status: "manual" }]);
    await upload({ tariffId: TARIFF_ID });
    const { ports } = repo.createDraft.mock.calls.at(-1)![3] as OceanData;
    expect(ports.find((p) => p.name === "Fuzhou")).toMatchObject({ code: null, status: "pending" });
  });

  it("reads every port written before one country, and names what it leaves out", async () => {
    placeLookup.mockImplementation(async ({ codes, names }) => {
      const known = [
        { ...place("CNNBO", "Ningbo"), subdivisionName: "Zhejiang Sheng" },
        { ...place("CNSGH", "Shanghai"), subdivisionName: "Shanghai Shi" },
        { ...place("CNQIN", "Qingdao"), subdivisionName: "Shandong Sheng" },
        { ...place("CNSAD", "Shandong"), subdivisionName: "Beijing Shi" },
        place("DEHAM", "Hamburg"),
        place("DEBRV", "Bremerhaven"),
      ];
      return { byCode: known.filter((p) => codes.includes(p.code)), candidates: names.map((n) => known.filter((p) => p.name === n.name)) };
    });
    const { fields, ports } = await read({}, `POL;POD;20;40\nHAM;"Ningbo, Shanghai, China";1;2\nHAM;"Qingdao, Shandong, China";3;4\nHAM;"Fuqing, Shanghai, Fujian, China";5;6\nHAM;"Hamburg, Bremerhaven, Germany";7;8\n`);
    expect(ports.filter((p) => p.side === "pod").map((p) => [p.name, p.code])).toEqual([["Ningbo", "CNNBO"], ["Shanghai", "CNSGH"], ["Qingdao", "CNQIN"], ["Fuqing", null], ["Hamburg", "DEHAM"], ["Bremerhaven", "DEBRV"]]);
    const left = fields.findings!.find((f) => f.code === "port_left_out");
    expect(left).toMatchObject({ level: "warning", rows: [3, 4] });
    expect(left!.message).toContain("Shandong, Shanghai, Fujian");
    expect(fields.rowCount).toBe(6);
  });

  it("knows a UN/LOCODE written instead of a name, and names a carrier code's candidate as its port", async () => {
    const { ports } = await read({}, "POL;POD;20;40\nDEBRV;Fuzhou;1;2\n");
    expect(ports[0]).toMatchObject({ name: "DEBRV", code: "DEBRV", status: "matched" });
    expect(ports[1]!.candidates[0]).toMatchObject({ code: "CNFOC", name: "Fuzhou", subdivisionName: "carrier code for Fuzhou port CNFZH" });
  });

  it("warns of a file of more sheets than the AI is shown, not of one of just as many", async () => {
    const warned = async (count: number) => {
      const wb = new ExcelJS.Workbook();
      for (let i = 1; i <= count; i++) wb.addWorksheet(`S${i}`).addRow(["x"]);
      await upload({ fileName: "OOCL.xlsx", fileBase64: Buffer.from(await wb.xlsx.writeBuffer()).toString("base64") });
      return repo.createDraft.mock.lastCall![2].findings!.find((f) => f.code === "sheets_not_shown");
    };
    expect(await warned(22)).toMatchObject({ level: "warning", message: expect.stringContaining("has 22 sheets and the AI was shown the first 20") });
    expect(await warned(20)).toBeUndefined();
  });

  it("shows the first rows of a table far down the sheet, and every column it uses", async () => {
    const rows = Array.from({ length: 60 }, () => "HAM;Shanghai;1;2").join("\n");
    const { fields } = await read({ tables: [{ ...LAYOUT.tables[0]!, headerRow: 50, firstDataRow: 51 }] }, `POL;POD;20;40\n${rows}\nHAM;Shanghai;1;2;3;note\n`);
    expect(fields.preview![0]!.rows.map((r) => r.rowNo).slice(40)).toEqual([50, 51, 52, 62]);
    expect(fields.preview![0]!.rows.at(-1)!.cells).toMatchObject({ E: "3", F: "note" });
  });

  it("refuses a new tariff without import / export before asking the AI, and another kind of tariff", async () => {
    await expect(upload({ directions: [] })).rejects.toMatchObject({ code: "invalid_argument" });
    repo.get.mockResolvedValue(tariff({ mode: "rail" }));
    await expect(upload({ tariffId: TARIFF_ID })).rejects.toMatchObject({ code: "not_found" });
    expect(readOceanLayout).not.toHaveBeenCalled();
  });
});

describe("reading a draft again", () => {
  beforeEach(() => {
    vi.mocked(tariffFileBucket.download).mockResolvedValue(Buffer.from(CSV));
    repo.getVersion.mockResolvedValue(version({ sourceKey: "k", sourceFileName: "OOCL.csv" }));
    repo.replaceDraft.mockResolvedValue(version());
  });

  it("keeps the version's own picks before those of a newer draft", async () => {
    repo.oceanPorts.mockResolvedValue([port({ code: "CNFZH" })]);
    repo.oceanPicks.mockResolvedValue([{ side: "pod", name: "Fuzhou", countryHint: null, code: "CNFZG", status: "manual" }]);
    await oceanTariffService.relayout(ACTOR, VERSION_ID, LAYOUT, "2026-05-01T10:00:00.000Z");
    const call = repo.replaceDraft.mock.calls[0]!;
    expect((call[3] as OceanData).ports.find((p) => p.name === "Fuzhou")).toMatchObject({ code: "CNFZH", status: "manual" });
    expect(call.at(-1)).toBe("2026-05-01T10:00:00.000Z");
  });

  it("refuses port codes the place list does not have, naming each and where it is", async () => {
    const layout = { ...LAYOUT, portCodes: { ...LAYOUT.portCodes, KOP: "KOPER" }, surcharges: [{ ...LAYOUT.surcharges[0]!, exceptPorts: ["LAGOS"] }] };
    await expect(oceanTariffService.relayout(ACTOR, VERSION_ID, layout)).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringContaining("KOPER (Port codes: KOP), LAGOS (Surcharge 1: Except Ports of Discharge)"),
    });
    expect(repo.replaceDraft).not.toHaveBeenCalled();
  });
});

describe("ports and approval", () => {
  // Changed: the findings used to be worked out here from the version read before the place list was
  // asked, and written apart; now the pick's own transaction works them out from the version it locks.
  it("sets a port a user picked, when the place list has it, and recounts what is left in the pick's own write", async () => {
    repo.setOceanPort.mockResolvedValue({ ok: true, port: port() });
    repo.getVersion.mockResolvedValue(version({ findings: [{ level: "warning", code: "ports_pending", message: "1", count: 1, rows: [] }] }));
    await oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: "cnfoc" });
    expect(repo.setOceanPort).toHaveBeenCalledWith(COMPANY, VERSION_ID, "pod", "Fuzhou", "CNFOC", findingsAfterPick);
    expect(repo.pendingOceanPorts).not.toHaveBeenCalled();
    expect(repo.oceanPorts).toHaveBeenCalledWith(COMPANY, VERSION_ID);
    await expect(oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: "XXXXX" })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("works the findings out from those stored: a relayout's errors stay, only the ports-pending one follows the count", async () => {
    const error = { level: "error" as const, code: "bad_price", message: "A price is not a number", count: 2, rows: [4, 9] };
    const pendingBefore = { level: "error" as const, code: "ports_pending", message: "3", count: 3, rows: [] };
    // The totals count problem rows: the error's two, the port names left.
    expect(findingsAfterPick([error, pendingBefore], 0)).toEqual({ findings: [error], totals: { errors: 2, warnings: 0 } });
    const after = findingsAfterPick([error, pendingBefore], 1);
    expect(after.findings).toEqual([error, expect.objectContaining({ code: "ports_pending", count: 1 })]);
    expect(after.totals).toEqual({ errors: 3, warnings: 0 });
    expect(after.findings[1]!.message).toBe("1 port name is not matched to a place yet: pick it (or leave it out) before approving");
  });

  it("refuses a code that is no UN/LOCODE without asking the place list", async () => {
    placeLookup.mockClear();
    await expect(oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: "Fuzhou" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(placeLookup).not.toHaveBeenCalled();
    expect(repo.setOceanPort).not.toHaveBeenCalled();
  });

  it("leaves a port out with no code, but only on a draft", async () => {
    repo.setOceanPort.mockResolvedValue({ ok: true, port: port({ code: null, status: "skipped" }) });
    await oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: null });
    expect(repo.setOceanPort).toHaveBeenCalledWith(COMPANY, VERSION_ID, "pod", "Fuzhou", null, findingsAfterPick);
    repo.getVersion.mockResolvedValue(version({ status: "active" }));
    await expect(oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: null })).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("says whether the draft was approved or thrown away meanwhile, or has no such port name", async () => {
    repo.setOceanPort.mockResolvedValue({ ok: false, reason: "not_draft" });
    await expect(oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Fuzhou", code: null })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Only a draft's ports can be changed",
    });
    repo.setOceanPort.mockResolvedValue({ ok: false, reason: "no_such_name" });
    await expect(oceanTariffService.setPort(COMPANY, VERSION_ID, { side: "pod", name: "Nowhere", code: null })).rejects.toMatchObject({
      code: "not_found",
      message: "This version has no such port name",
    });
  });

  it("waits with approval while a port is still to pick", async () => {
    repo.pendingOceanPorts.mockResolvedValue(3);
    await expect(oceanTariffService.approve(ACTOR, VERSION_ID)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("3 port names are") });
    expect(repo.approve).not.toHaveBeenCalled();
  });

  it("changes an approved version's dates with who changed them, and refuses dates that are none or end before they start", async () => {
    repo.setDates.mockResolvedValue({ ok: true, version: version({ status: "active" }) });
    await oceanTariffService.setDates(ACTOR, VERSION_ID, { validFrom: " 2026-05-01 ", validTo: "" });
    expect(repo.setDates).toHaveBeenCalledWith(COMPANY, VERSION_ID, { validFrom: "2026-05-01", validTo: null }, { userId: "user-1", name: "Jana Nová" }, undefined);

    repo.setDates.mockClear();
    await expect(oceanTariffService.setDates(ACTOR, VERSION_ID, { validFrom: "2026-02-30", validTo: null })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(oceanTariffService.setDates(ACTOR, VERSION_ID, { validFrom: "2026-05-01", validTo: "2026-04-30" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The end date is before the start date",
    });
    expect(repo.setDates).not.toHaveBeenCalled();
  });

  it("says why the dates were refused", async () => {
    repo.setDates.mockResolvedValue({ ok: false, reason: "Only an active version's dates can be changed" });
    await expect(oceanTariffService.setDates(ACTOR, VERSION_ID, { validFrom: "2026-05-01", validTo: null })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Only an active version's dates can be changed",
    });
    repo.get.mockResolvedValue(tariff({ mode: "rail" }));
    repo.setDates.mockClear();
    await expect(oceanTariffService.setDates(ACTOR, VERSION_ID, { validFrom: "2026-05-01", validTo: null })).rejects.toMatchObject({ code: "not_found" });
    expect(repo.setDates).not.toHaveBeenCalled();
  });

  it("does not find a version of another kind of tariff", async () => {
    repo.get.mockResolvedValue(tariff({ mode: "collection" }));
    await expect(oceanTariffService.version(COMPANY, VERSION_ID)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("offers", () => {
  const rate = (over: Partial<OceanRateWithPorts>): OceanRateWithPorts =>
    ({ id: "r1", versionId: VERSION_ID, tableNo: 0, rowNo: 2, polName: "HAM", podName: "Shanghai", via: "", currency: "USD", prices: { "20DC": 25, "40DC": 25 }, note: "", polCode: "DEHAM", podCode: "CNSHA", ...over }) as OceanRateWithPorts;
  const ask = (over: Partial<Parameters<typeof oceanTariffService.offers>[1]> = {}) =>
    oceanTariffService.offers(COMPANY, { direction: "export", polCode: "DEHAM", podCode: "CNSHA", comparePols: false, date: "2026-05-15", containers: [{ type: "40' DC", qty: 2 }], dangerous: false, ...over });

  beforeEach(() => {
    repo.oceanCandidates.mockResolvedValue([{ version: version({ status: "active" }), tariff: tariff() }]);
    repo.oceanRoute.mockResolvedValue([rate({ id: "dear", prices: { "40DC": 400 } }), rate({ id: "cheap" }), rate({ id: "no40", prices: { "20DC": 10 } })]);
  });

  it("prices every rate on the route with its surcharges, cheapest first", async () => {
    const result = await ask();
    expect(repo.oceanCandidates).toHaveBeenCalledWith(COMPANY, "export", "2026-05-15");
    expect(repo.oceanRoute).toHaveBeenCalledWith(COMPANY, [VERSION_ID], "CNSHA", "DEHAM");
    expect(result.offers.map((o) => [o.rateId, o.freight, o.surcharges.map((s) => [s.code, s.total]), o.totals])).toEqual([
      ["cheap", 50, [["EBS", 280]], [{ currency: "USD", amount: 330 }]],
      ["dear", 800, [["EBS", 280]], [{ currency: "USD", amount: 1080 }]],
    ]);
    expect(result.notes).toEqual([
      "1 rate has no price for one of the containers and is left out",
      "Only on a booking or B/L made by hand, not added: DOC",
      "Origin and destination local charges are not included: see the shipping line's own tariff",
    ]);
  });

  it("at the same price puts the better rated shipping line first, then goes by name, whatever order the rates come in", async () => {
    const HAPAG = { ...OOCL, id: "22222222-2222-4222-8222-222222222222", companyName: "Hapag-Lloyd AG" };
    const HAPAG_VERSION = "66666666-6666-4666-8666-666666666666";
    repo.oceanCandidates.mockResolvedValue([
      { version: version({ status: "active" }), tariff: tariff() },
      { version: version({ id: HAPAG_VERSION, status: "active" }), tariff: tariff({ id: "t-hapag", supplierCustomerId: HAPAG.id, name: "Hapag FAK" }) },
    ]);
    repo.oceanRoute.mockResolvedValue([rate({ id: "oocl" }), rate({ id: "hapag", versionId: HAPAG_VERSION })]);
    const lines = (oocl: number | null) =>
      vi.mocked(customers._internalCompaniesWithRole).mockImplementation(async ({ ids }) => ({ companies: [{ ...OOCL, rating: oocl }, HAPAG].filter((c) => !ids || ids.includes(c.id)) }));
    const order = async () => (await ask()).offers.map((o) => [o.rateId, o.totals[0]!.amount]);
    lines(null);
    expect(await order()).toEqual([
      ["hapag", 330],
      ["oocl", 330],
    ]);
    lines(4);
    expect(await order()).toEqual([
      ["oocl", 330],
      ["hapag", 330],
    ]);
  });

  it("asks every port of loading when compared, and names the containers the tariffs do not price", async () => {
    const result = await ask({ comparePols: true, containers: [{ type: "40' DC", qty: 1 }, { type: "40' FR", qty: 1 }] });
    expect(repo.oceanRoute).toHaveBeenCalledWith(COMPANY, [VERSION_ID], "CNSHA", null);
    expect(result.notes[0]).toContain("40' FR is not in the shipping lines' tariffs");
  });

  it("gives each line its place among the containers asked, and names special equipment once", async () => {
    const result = await ask({ containers: [{ type: "20' OT", qty: 1 }, { type: "40' DC", qty: 2 }, { type: "20' OT", qty: 3 }] });
    expect(result.offers[0]!.lines.map((l) => [l.index, l.type, l.currency])).toEqual([[1, "40' DC", "USD"]]);
    expect(result.notes.filter((n) => n.includes("20' OT"))).toHaveLength(1);
  });

  it.each([
    [{ inUse: false }, 'is marked "Not in use" in the Customer Database'],
    [{ approvalStatus: "pending" }, "is waiting for approval in the Customer Database"],
  ])("does not offer the rates of a line held back (%j), and says why", async (over, why) => {
    vi.mocked(customers._internalCompaniesWithRole).mockResolvedValue({ companies: [{ ...OOCL, ...over } as typeof OOCL] });
    const result = await ask();
    expect(result.offers).toEqual([]);
    expect(result.refusals).toEqual([{ tariffId: TARIFF_ID, reason: `OOCL (Deutschland) GmbH ${why}` }]);
    expect(result.refused).toContain(why);
    expect(result.notes.some((n) => n.includes(why))).toBe(true);
  });

  it("writes the day of a missing tariff as DD.MM.YYYY", async () => {
    repo.oceanCandidates.mockResolvedValue([]);
    repo.oceanRoute.mockResolvedValue([]);
    expect((await ask()).notes).toEqual(["No approved export tariff of a shipping line is valid on 15.05.2026"]);
  });

  it("shows on the list whether a line's prices are offered", async () => {
    repo.list.mockResolvedValue([]);
    repo.versionsOf.mockResolvedValue([]);
    vi.mocked(customers._internalCompaniesWithRole).mockResolvedValue({ companies: [{ ...OOCL, inUse: false, approvalStatus: "pending" } as typeof OOCL] });
    expect((await oceanTariffService.lines(COMPANY))[0]).toMatchObject({ inUse: false, approvalStatus: "pending" });
  });

  it("refuses a port that is no UN/LOCODE, a day that does not exist, and no containers", async () => {
    await expect(ask({ podCode: "Shanghai" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(ask({ date: "2026-02-30" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(ask({ containers: [] })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(ask({ containers: Array.from({ length: 21 }, () => ({ type: "40' DC", qty: 1 })) })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("20") });
  });
});
