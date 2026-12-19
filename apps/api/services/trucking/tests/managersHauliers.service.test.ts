import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-hauliers (Council Outlay 16, step 6): who may read it, and that a part that cannot be read is
// named and null. The rules themselves are managersHauliers.test.ts.
const me = vi.hoisted(() => ({ userID: "m1", companyID: "c1", role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => me }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Eva") }));
vi.mock("../lib/czHolidays", () => ({ czHolidays: vi.fn(async () => []) }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: { blockedOrBankChanged: vi.fn() } }));
vi.mock("../repositories/haulierOpenWork.repository", () => ({ haulierOpenWorkRepository: { openWorkOf: vi.fn(), unpaidInvoicesOf: vi.fn() } }));
vi.mock("../repositories/laneDemand.repository", () => ({ laneDemandRepository: { demandSince: vi.fn() } }));
vi.mock("../repositories/reports.repository", () => ({ reportsRepository: { haulierPerf: vi.fn(), orderAnswers: vi.fn(), noShows: vi.fn(), takenOff: vi.fn(), haulierSpend: vi.fn() } }));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn(), versionSummaries: vi.fn(), chargingFuelByIndex: vi.fn() } }));
vi.mock("../repositories/vatRun.repository", () => ({ vatRunRepository: { last: vi.fn() } }));
vi.mock("../services/fuelIndex.service", () => ({ fuelIndexService: { list: vi.fn() } }));
vi.mock("../services/haulier.service", () => ({ haulierService: { list: vi.fn() } }));
vi.mock("../services/reports.service", () => ({ reportsService: { withClaims: vi.fn(async (scope: object) => ({ ...scope, acceptedClaims: { t1: 5 } })) } }));
vi.mock("../services/settings.service", () => ({ settingsService: { get: vi.fn(async () => ({ serviceLevels: [{ code: "D1", label: "+1 working day" }], factors: {}, marginFloor: {} })) } }));

import { truckingManagersHauliers } from "../controllers/truckingManagersHauliers.controller";
import { haulierRepository } from "../repositories/haulier.repository";
import { haulierOpenWorkRepository } from "../repositories/haulierOpenWork.repository";
import { laneDemandRepository } from "../repositories/laneDemand.repository";
import { reportsRepository } from "../repositories/reports.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { vatRunRepository } from "../repositories/vatRun.repository";
import { fuelIndexService } from "../services/fuelIndex.service";
import { haulierService } from "../services/haulier.service";
import { truckingManagersHauliersService } from "../services/managersHauliers.service";

const NOW = new Date("2026-12-16T09:00:00Z"); // a Wednesday
const read = () => truckingManagersHauliersService.hauliers(me as never, null, NOW);
const ask = truckingManagersHauliers as unknown as (r: { signal?: string }) => Promise<unknown>;
const haulier = (customerId: string, over: object = {}) => ({ customerId, companyName: customerId.toUpperCase(), issues: [], insuranceValidTo: null, licenceValidTo: null, inUse: true, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  me.role = "manager";
  vi.mocked(haulierService.list).mockResolvedValue([haulier("h1")] as never);
  vi.mocked(haulierRepository.blockedOrBankChanged).mockResolvedValue([]);
  vi.mocked(haulierOpenWorkRepository.openWorkOf).mockResolvedValue([]);
  vi.mocked(haulierOpenWorkRepository.unpaidInvoicesOf).mockResolvedValue(new Map());
  vi.mocked(laneDemandRepository.demandSince).mockResolvedValue([]);
  for (const f of ["haulierPerf", "orderAnswers", "noShows", "takenOff"] as const) vi.mocked(reportsRepository[f]).mockResolvedValue([]);
  vi.mocked(reportsRepository.haulierSpend).mockResolvedValue({ spend: [], lanes: [] });
  vi.mocked(tariffRepository.list).mockResolvedValue([]);
  vi.mocked(tariffRepository.versionSummaries).mockResolvedValue([]);
  vi.mocked(tariffRepository.chargingFuelByIndex).mockResolvedValue(0);
  vi.mocked(vatRunRepository.last).mockResolvedValue(null);
  vi.mocked(fuelIndexService.list).mockResolvedValue([]);
});

describe("who may read it, and what they may ask", () => {
  it.each(["user", "warehouse"])("not a %s account", async (role) => {
    me.role = role;
    await expect(ask({})).rejects.toMatchObject({ code: "permission_denied" });
    expect(haulierService.list).not.toHaveBeenCalled();
  });

  it("an unknown signal is refused, never read as all", async () => {
    await expect(ask({ signal: "papers" })).resolves.toBeTruthy();
    await expect(ask({ signal: "late" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("what it shows", () => {
  it("only buy lists, of hauliers in use, and the gaps of the last 7 days with their levels named", async () => {
    vi.mocked(haulierService.list).mockResolvedValue([haulier("h1"), haulier("h2", { inUse: false })] as never);
    vi.mocked(tariffRepository.list).mockResolvedValue([{ id: "t1", name: "One", side: "BUY", ownerCustomerId: "h1" }, { id: "t2", name: "Two", side: "BUY", ownerCustomerId: "h2" }] as never);
    const version = (tariffId: string) => ({ id: `v-${tariffId}`, tariffId, validFrom: "2026-01-01", validTo: "2026-12-31", activatedAt: NOW, supersededAt: null });
    vi.mocked(tariffRepository.versionSummaries).mockResolvedValue([version("t1"), version("t2"), { ...version("t1"), id: "draft", validFrom: "2027-01-01", validTo: null, activatedAt: null }] as never);
    vi.mocked(laneDemandRepository.demandSince).mockResolvedValue([{ scope: "FTL", postcode: "11000", levels: ["D1"], quotes: [], bookings: [1, 2, 3].map(() => ({ quoteNumber: null, day: "2026-12-16", agreed: false, priced: false })) }]);
    const a = await read();
    expect(tariffRepository.list).toHaveBeenCalledWith("c1", { side: "BUY" });
    expect(laneDemandRepository.demandSince).toHaveBeenCalledWith("c1", "2026-12-10");
    expect(a.attention.rows.map((r) => [r.ref, r.note])).toEqual([
      ["One", "H1 · without a valid version the haulier has no price"],
      ["FTL to 110 00", "+1 working day · last on 16 Dec 2026"],
    ]);
  });

  it("the bank holds still running, those with money to pay first", async () => {
    const changed = (customerId: string, at: string) => ({ customerId, blocked: false, bankAccountsChangedAt: new Date(at), bankAccountsChangedBy: "eva@example.com", bankAccountsChangedByUserId: "u1" });
    vi.mocked(haulierService.list).mockResolvedValue([haulier("h1"), haulier("h2"), haulier("h3")] as never);
    vi.mocked(haulierRepository.blockedOrBankChanged).mockResolvedValue([changed("h1", "2026-12-01T10:00:00Z"), changed("h2", "2026-12-10T10:00:00Z"), changed("h3", "2026-11-16T08:00:00Z")] as never);
    vi.mocked(haulierOpenWorkRepository.unpaidInvoicesOf).mockResolvedValue(new Map([["h2", 2]]));
    expect((await read()).bankHolds).toEqual([
      { haulierId: "h2", name: "H2", changedBy: "Eva", changedOn: "2026-12-10", until: "2027-01-09", unpaidInvoices: 2 },
      { haulierId: "h1", name: "H1", changedBy: "Eva", changedOn: "2026-12-01", until: "2026-12-31", unpaidInvoices: 0 },
    ]);
  });

  it("the scorecard counts an order never answered as not accepted, over the last 30 days", async () => {
    vi.mocked(reportsRepository.orderAnswers).mockResolvedValue([{ haulierId: "h1", sent: 4, answered: 2, confirmed: 1, rejected: 1, noAnswer: 1, hoursToConfirm: null }]);
    const a = await read();
    expect(a.attention.rows[0]!.tags).toEqual([{ text: "Accepted 33 % of 3 orders", urgent: false, kind: "scorecard" }]);
    expect(reportsRepository.noShows).toHaveBeenCalledWith("c1", { from: "2026-11-17", to: "2026-12-16" });
  });
});

describe("dependence on one haulier", () => {
  it("is read for 90 days less the accepted claims, with today's name of the haulier", async () => {
    vi.mocked(reportsRepository.haulierSpend).mockResolvedValue({ spend: [{ haulierId: "h1", haulierName: "Old name", costCzk: 50 }, { haulierId: "h9", haulierName: "Gone", costCzk: 50 }], lanes: [] });
    expect((await read()).dependence).toEqual({ haulierId: "h1", name: "H1", percent: 50, high: true, lanes: [], lanesTotal: 0 });
    expect(reportsRepository.haulierSpend).toHaveBeenCalledWith(expect.objectContaining({ companyId: "c1", period: { from: "2026-09-18", to: "2026-12-16" }, acceptedClaims: { t1: 5 } }), 3);
  });
  it("not read is named, nothing spent is not", async () => {
    expect([(await read()).dependence, (await read()).notKnown]).toEqual([null, []]);
    vi.mocked(reportsRepository.haulierSpend).mockRejectedValue(new Error("down"));
    const a = await read();
    expect([a.dependence, a.notKnown]).toEqual([null, ["how much goes to one haulier"]]);
  });
});

describe("what could not be read", () => {
  it("is named and null, and the rest still answers", async () => {
    const down = new Error("down");
    vi.mocked(haulierOpenWorkRepository.openWorkOf).mockRejectedValue(down);
    vi.mocked(haulierRepository.blockedOrBankChanged).mockRejectedValue(down);
    vi.mocked(laneDemandRepository.demandSince).mockRejectedValue(down);
    const a = await read();
    expect(a.signals).toEqual({ sanctions: 0, blocked: null, vat: 0, papers: null, fuel: 0, lists: 0, gaps: null, scorecard: 0 });
    expect([a.bankHolds, a.notKnown.length]).toEqual([null, 3]);
  });

  it("without the hauliers the prices still answer; without the screening only the sanctions are unknown", async () => {
    vi.mocked(haulierService.list).mockRejectedValueOnce(new Error("down"));
    expect((await read()).signals).toMatchObject({ sanctions: null, blocked: null, vat: null, papers: null, scorecard: null, lists: 0, fuel: 0, gaps: 0 });
    vi.mocked(haulierService.list).mockResolvedValueOnce([haulier("h1", { issues: [{ code: "screening_unread", severity: "warn", message: "" }] })] as never);
    const a = await read();
    expect([a.signals.sanctions, a.signals.vat, a.notKnown, a.notScreened]).toEqual([null, 0, ["the sanctions screening"], null]);
  });

  it("the hauliers in use never screened, or not for a year, are counted beside the matches (Owl Council 4, F11)", async () => {
    const said = (id: string, code: string, over: object = {}) => haulier(id, { issues: [{ code, severity: "warn", message: "" }], ...over });
    vi.mocked(haulierService.list).mockResolvedValueOnce([said("h1", "not_screened"), said("h2", "screening_due"), said("h3", "not_screened", { inUse: false }), haulier("h4")] as never);
    const a = await read();
    expect([a.signals.sanctions, a.notScreened, a.attention.total]).toEqual([0, 2, 0]);
  });
});
