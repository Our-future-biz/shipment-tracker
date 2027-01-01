import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A service's next sailings for a Sea LCL quote (Council Outlay 14, C7), against stand-ins for the
// database and the services: which service is asked for, how many sailings come, and what each holds.
const repo = vi.hoisted(() => ({ comingOfServices: vi.fn(), get: vi.fn(), getKept: vi.fn(), boxShipmentsOf: vi.fn(), masterJobArrivals: vi.fn(), listByService: vi.fn(), partiesOf: vi.fn(async () => []) }));
const services = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), planningVolumePct: vi.fn(), minEarnings: vi.fn() }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: { listByMasterJobIds: vi.fn(async () => []) } }));
vi.mock("../../services/containerParts", () => ({ containerPartsOf: vi.fn(async () => []) }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: { ofSailing: vi.fn(async () => []), weDid: vi.fn(), weChanged: vi.fn(), add: vi.fn(), hearer: vi.fn() } }));
// How long a clear screening counts, the files on a shipment, and the telling of a match (Council Outlay 19, C4-C8): stand-ins.
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { documentTypesByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../services/coLoadingMatchNotice.service", () => ({ coLoadingMatchNoticeService: { nameScreened: vi.fn(async () => undefined), companyScreened: vi.fn(async () => 0) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/coLoadingBoxSeals", () => ({ needsSeals: () => false, masterJobSeals: vi.fn(async () => []), lackingOf: () => "" }));
vi.mock("~encore/clients", () => ({ fx: {}, invoicing: {} }));
vi.mock("../../lib/userName", () => ({ userNameOf: vi.fn() }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: vi.fn() }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: {} }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: {} }));
vi.mock("../../repositories/coLoadingBoxCost.repository", () => ({ coLoadingBoxCostRepository: {}, BoxCostsChangedMeanwhile: class extends Error {} }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: { waitingOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { cancelledOf: async () => [], restsSaidFor: async () => [], ...repo } }));
vi.mock("../../repositories/coLoadingTodo.repository", () => ({ coLoadingTodoRepository: { openOf: vi.fn(async () => new Map()), add: vi.fn(async () => undefined) } }));
vi.mock("../../repositories/coLoadingFillerCall.repository", () => ({ coLoadingFillerCallRepository: { latestOf: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: {} }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({ shipmentCustomerNoticeRepository: {} }));
vi.mock("../../services/coLoadingToday", () => ({ inHubOf: vi.fn(async () => new Map()), checklistsOf: vi.fn(async () => null), agentWaitingOf: vi.fn(async () => null) }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));

// Its parties' screening is the party screening service's (its own repository): a stand-in, nothing screened.
vi.mock("../../services/coLoadingPartyScreening.service", () => ({ coLoadingPartyScreeningService: { ofShipments: vi.fn(async () => ({ read: true, shipments: [] })) } }));

import { checklistsOf, inHubOf } from "../../services/coLoadingToday";
import { containerPartsOf } from "../../services/containerParts";
import { masterJobContainerRepository } from "../../repositories/masterJobContainer.repository";
import { coLoadingSailingService as service } from "../../services/coLoadingSailing.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const open = { id: SERVICE, name: "Import from Shanghai", mode: "sea_lcl", inlandWeightKg: null, closedAt: null };
const sailing = (n: number) => ({
  id: `sailing-${n}`,
  serviceId: SERVICE,
  vessel: "WEEK 5" + n,
  voyage: "",
  pol: "Shanghai",
  pod: "Hamburg",
  hub: "Praha",
  containerType: "40' HC",
  containerCount: 1,
  cutoffDate: `2026-12-0${n}`,
  departureDate: `2026-12-1${n}`,
  stage: "open",
  createdByName: "Jana",
  createdAt: new Date("2026-11-01T08:00:00.000Z"),
  currency: "EUR",
  note: "",
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T10:00:00.000Z"));
  services.list.mockResolvedValue([open]);
  services.planningVolumePct.mockResolvedValue(85);
  services.get.mockResolvedValue(open);
  services.minEarnings.mockResolvedValue(new Map([[SERVICE, 45]]));
  repo.comingOfServices.mockResolvedValue([1, 2, 3, 4].map(sailing));
  repo.boxShipmentsOf.mockResolvedValue(new Map());
  repo.masterJobArrivals.mockResolvedValue(new Map());
});
afterEach(() => vi.useRealTimers());

describe("nextOfService", () => {
  it("gives the open service's first sailings still to come, of the company, as the board shows them", async () => {
    const answer = await service.nextOfService(SERVICE, COMPANY, 3);
    expect(services.list).toHaveBeenCalledWith(COMPANY, "user");
    expect(repo.comingOfServices).toHaveBeenCalledWith([SERVICE], COMPANY, "2026-11-25");
    // The fill is read for the three given only.
    expect(repo.boxShipmentsOf).toHaveBeenCalledWith(["sailing-1", "sailing-2", "sailing-3"], COMPANY);
    expect(answer.open).toBe(true);
    expect(answer.name).toBe("Import from Shanghai");
    expect(answer.sailings.map((s) => s.id)).toEqual(["sailing-1", "sailing-2", "sailing-3"]);
    expect(answer.sailings[0]).toMatchObject({ serviceId: SERVICE, serviceLabel: "Import from Shanghai", cutoffDate: "2026-12-01", departureDate: "2026-12-11", cancelled: 0, dangerous: 0 });
    expect(answer.sailings[0]).toHaveProperty("fill");
    expect(answer.sailings[0]).toHaveProperty("free");
  });

  it("leaves out one with no departure date whose cut-off has passed: it is late, not next (CO31-0572)", async () => {
    repo.comingOfServices.mockResolvedValue([{ ...sailing(1), departureDate: null, cutoffDate: "2026-11-24" }, { ...sailing(2), departureDate: null, cutoffDate: "2026-11-25" }, { ...sailing(3), departureDate: null, cutoffDate: null }]);
    expect((await service.nextOfService(SERVICE, COMPANY, 2)).sailings.map((s) => s.id)).toEqual(["sailing-2", "sailing-3"]);
  });

  it("gives the arrival its Master Job holds, with the hub day from it - here and in the service's list", async () => {
    const rows = [{ ...sailing(1), masterJobId: "mj-1" }, { ...sailing(2), masterJobId: "mj-2" }, sailing(3)];
    repo.comingOfServices.mockResolvedValue(rows);
    repo.listByService.mockResolvedValue(rows);
    services.list.mockResolvedValue([{ ...open, transitDays: 30, hubDays: 3 }]);
    services.get.mockResolvedValue({ ...open, direction: "import", transitDays: 30, hubDays: 3 });
    repo.masterJobArrivals.mockResolvedValue(new Map([["mj-1", { estimatedArrival: "2027-01-11", actualArrival: null }]]));
    const held = [{ estimatedArrival: "2027-01-11", actualArrival: null, availableAtHub: "2027-01-14" }, undefined, undefined];
    expect((await service.nextOfService(SERVICE, COMPANY, 3)).sailings.map((s) => s.masterJobArrival)).toEqual(held);
    const { data: listed, older } = await service.list(SERVICE, COMPANY);
    expect(older).toBe(0);
    expect(listed.map((s) => s.masterJobArrival)).toEqual(held);
    // With the service's direction, which the marks of an Arrived sailing follow.
    expect(listed.map((s) => s.direction)).toEqual(["import", "import", "import"]);
    expect(repo.masterJobArrivals).toHaveBeenCalledWith(["mj-1", "mj-2"], COMPANY);
  });

  it("gives the service's list what is overdue and how many containers are over a limit of their own, as the board has them (Council Outlay 19, K13, W5)", async () => {
    repo.listByService.mockResolvedValue([{ ...sailing(1), masterJobId: "mj-1", containerCount: 2 }, sailing(2)]);
    services.get.mockResolvedValue({ ...open, direction: "export", transitDays: null, hubDays: null });
    const heavy = { dangerous: "", outOfGauge: "", temperatureControlled: "", id: "s-1", jobNumber: "CZ1", status: "", customer: "Alfa", cargoDimensions: [], totalWeightTons: "30", totalVolumeCbm: "10", pcs: "1", freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Export", loadState: "booked" };
    repo.boxShipmentsOf.mockResolvedValue(new Map([["sailing-1", [heavy]]]));
    const line = { masterJobId: "mj-1", sealNumber: "", type: "40' HC" };
    vi.mocked(masterJobContainerRepository.listByMasterJobIds).mockResolvedValue([{ ...line, containerNumber: "MSKU1", shipmentIds: ["s-1"] }, { ...line, containerNumber: "MSKU2", shipmentIds: [] }] as never);
    vi.mocked(containerPartsOf).mockResolvedValue([]);
    vi.mocked(checklistsOf).mockResolvedValue(new Map([["sailing-1", { done: 0, of: 2, overdue: ["VGM sent"] }]]));
    const { data } = await service.list(SERVICE, COMPANY);
    expect(data.map((s) => [s.fill?.containersOver, s.checklist?.overdue])).toEqual([[1, ["VGM sent"]], [undefined, undefined]]);
    expect(masterJobContainerRepository.listByMasterJobIds).toHaveBeenCalledWith(["mj-1"], COMPANY);
  });

  it("gives the service's list the board's red marks too: cargo not in the hub and parties that matched", async () => {
    repo.listByService.mockResolvedValue([sailing(1)]);
    services.get.mockResolvedValue({ ...open, direction: "export", transitDays: null, hubDays: null });
    repo.boxShipmentsOf.mockResolvedValue(new Map());
    vi.mocked(inHubOf).mockResolvedValueOnce(new Map([["sailing-1", { missing: 2, of: 3 }]]));
    const { data } = await service.list(SERVICE, COMPANY);
    expect(data[0]).toMatchObject({ inHub: { missing: 2, of: 3 }, screening: { unscreened: 0, hits: 0 } });
    expect(vi.mocked(inHubOf).mock.lastCall![0]).toMatchObject([{ id: "sailing-1", direction: "export", rows: [] }]);
  });

  it("gives none, and says the service is not open, for a closed service or one the company does not have", async () => {
    services.list.mockResolvedValue([{ ...open, id: OTHER }]);
    await expect(service.nextOfService(SERVICE, COMPANY, 3)).resolves.toEqual({ open: false, name: "", sailings: [] });
    expect(repo.comingOfServices).not.toHaveBeenCalled();
  });

  it("gives none for a service whose mode was changed to another one since: the quote is a Sea LCL one", async () => {
    services.list.mockResolvedValue([{ ...open, mode: "sea_fcl" }]);
    await expect(service.nextOfService(SERVICE, COMPANY, 3)).resolves.toEqual({ open: false, name: "", sailings: [] });
    expect(repo.comingOfServices).not.toHaveBeenCalled();
  });

  it("fails, and does not say there are none, when the sailings cannot be read", async () => {
    repo.comingOfServices.mockRejectedValue(new Error("connection refused"));
    await expect(service.nextOfService(SERVICE, COMPANY, 3)).rejects.toThrow("connection refused");
  });
});

describe("forQuote (Council Outlay 19, S6-S8)", () => {
  it("gives the sailing the quote names wherever it stands, of this service and company only, and the minimum", async () => {
    repo.getKept.mockResolvedValue({ ...sailing(1), id: OTHER, stage: "departed" });
    const answer = await service.forQuote(SERVICE, OTHER, COMPANY, 3);
    expect(repo.getKept).toHaveBeenCalledWith(OTHER, COMPANY);
    expect(answer).toMatchObject({ open: true, minEarningPerWm: 45, named: { id: OTHER, stage: "departed" } });
    expect(answer.sailings).toHaveLength(3);
    expect(answer).not.toHaveProperty("namedCancelled");
    repo.getKept.mockResolvedValue({ ...sailing(1), serviceId: OTHER });
    expect((await service.forQuote(SERVICE, OTHER, COMPANY, 3)).named).toBeNull();
  });

  it("says that the one asked for was cancelled, and gives nothing of it", async () => {
    repo.getKept.mockResolvedValue({ ...sailing(1), id: OTHER, cancelledAt: new Date("2026-11-20T08:00:00Z") });
    expect(await service.forQuote(SERVICE, OTHER, COMPANY, 3)).toMatchObject({ named: null, namedCancelled: true });
    repo.getKept.mockResolvedValue({ ...sailing(1), id: OTHER, serviceId: OTHER, cancelledAt: new Date("2026-11-20T08:00:00Z") });
    expect(await service.forQuote(SERVICE, OTHER, COMPANY, 3)).not.toHaveProperty("namedCancelled");
  });

  it("names none when none is asked for, and nothing of a service that is not open", async () => {
    expect((await service.forQuote(SERVICE, undefined, COMPANY, 3)).named).toBeNull();
    expect(repo.getKept).not.toHaveBeenCalled();
    services.list.mockResolvedValue([]);
    expect(await service.forQuote(SERVICE, OTHER, COMPANY, 3)).toMatchObject({ open: false, named: null, minEarningPerWm: null });
  });
});

describe("freeSpace", () => {
  it("is what sea LCL services can still sell, by cut-off, with the minimum and no money beside it", async () => {
    repo.comingOfServices.mockResolvedValue([sailing(3), sailing(1), { ...sailing(2), stage: "closed" }, { ...sailing(4), cutoffDate: "2026-11-24" }, { ...sailing(5), cutoffDate: null }]);
    const free = await service.freeSpace(COMPANY);
    expect(free.map((s) => s.id)).toEqual(["sailing-1", "sailing-3", "sailing-5"]);
    expect(free[0]!.minEarningPerWm).toBe(45);
    expect(Object.keys(free[0]!).filter((k) => /cost|profit|revenue/i.test(k))).toEqual([]);
  });

  it("leaves out a full box, and other modes", async () => {
    repo.comingOfServices.mockResolvedValue([sailing(1), sailing(2)]);
    repo.boxShipmentsOf.mockResolvedValue(new Map([["sailing-1", [{ id: "s", jobNumber: "A", pcs: "1", totalWeightTons: "1", totalVolumeCbm: "300", status: "", freightMode: "", loadType: "", tradeDirection: "", dangerous: "", outOfGauge: "", temperatureControlled: "", cargoDimensions: [] }]]]));
    expect((await service.freeSpace(COMPANY)).map((s) => s.id)).toEqual(["sailing-2"]);
    services.list.mockResolvedValue([{ ...open, mode: "air" }]);
    await service.freeSpace(COMPANY);
    expect(repo.comingOfServices).toHaveBeenLastCalledWith([], COMPANY, "2026-11-25");
  });
});
