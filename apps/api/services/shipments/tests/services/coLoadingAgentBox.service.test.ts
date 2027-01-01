import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ saveDetails: vi.fn(), correctionsOf: vi.fn(async (): Promise<object[]> => []), addCorrection: vi.fn(), correction: vi.fn(), settle: vi.fn() }));
const sailings = vi.hoisted(() => ({ get: vi.fn(), boxShipments: vi.fn(async (): Promise<object[]> => []) }));
const record = vi.hoisted(() => ({ add: vi.fn() }));
const lanes = vi.hoisted(() => ({ get: vi.fn(), requireOpen: vi.fn() }));
const jobs = vi.hoisted(() => ({ get: vi.fn(), setContainers: vi.fn(), update: vi.fn() }));
const plans = vi.hoisted(() => ({ takeBoxes: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Agent Wang" }));
vi.mock("../../repositories/coLoadingAgentBox.repository", () => ({ coLoadingAgentBoxRepository: repo }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../repositories/masterJobPlannedContainer.repository", () => ({ masterJobPlannedContainerRepository: { list: async () => [] } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: {} }));
vi.mock("../../services/masterJobBoxFollow", () => ({ countedHouses: vi.fn(async () => []) }));
vi.mock("../../services/coLoadingWarehouseFacts", () => ({ warehouseVgmOf: vi.fn(async () => ({ shown: false, boxes: [] })) }));
vi.mock("../../repositories/masterJobFiling.repository", () => ({ masterJobFilingRepository: { list: async () => [] } }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: async () => null } }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: {} }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: {} }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: record }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: jobs }));
vi.mock("../../services/masterJobContainerPlan.service", () => ({ masterJobContainerPlanService: plans }));

import { APIError } from "encore.dev/api";
import { coLoadingAgentBoxService as service } from "../../services/coLoadingAgentBox.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const AGENT = "aaaaaaaa-1111-4111-8111-111111111111";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const CORRECTION = "dddddddd-4444-4444-8444-444444444444";
const lane = { id: "lane", direction: "import", mode: "sea_lcl", handlingAgentId: AGENT };
const wang = { userID: "ag1", companyID: COMPANY, role: "agent" };
const jana = { userID: "u1", companyID: COMPANY, role: "user" };
const AT = new Date("2026-12-30T10:00:00Z");
const details = { masterBolNumber: "MAEU1", bookingNumber: "", stuffingDate: null, containers: [{ containerNumber: "MSKU6119029", sealNumber: "S1", tareKg: 2200, vgmKg: 18000 }] };
const sailing = (more = {}) => ({ id: SAILING, serviceId: "lane", stage: "closed", containerType: "40' HC", containerCount: 1, masterJobId: null, agentBox: null, agentBoxByName: "", agentBoxAt: null, ...more }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  lanes.get.mockResolvedValue(lane);
  lanes.requireOpen.mockResolvedValue(lane);
  jobs.get.mockResolvedValue({ masterJob: { id: "mj", mczNumber: "MCZ1", masterBolNumber: "", bookingNumber: null, shippingLine: "MAERSK", actualDeparture: "2026-12-30", estimatedArrival: null, actualArrival: null }, containers: [], shipments: [{ id: "a", status: "Booked" }, { id: "short", status: "Booked" }] });
  sailings.boxShipments.mockResolvedValue([{ id: "a", status: "Booked", loadState: "loaded" }, { id: "short", status: "Booked", loadState: "short_shipped" }]);
});

describe("the agent's details of a box", () => {
  const save = (now: object, expected: string | null = null) => {
    repo.saveDetails.mockImplementation(async (_id: string, _c: string, _d: object, _by: object, judge: (r: object) => void) => (judge(now), now));
    sailings.get.mockResolvedValue({ ...now, agentBoxAt: AT });
    return service.save(now as never, lane, AGENT, details, expected, wang);
  };

  it("are saved while the box is here, and told to us once something changed", async () => {
    expect(await save(sailing())).toEqual({ at: AT.toISOString() });
    expect(record.add).toHaveBeenCalledWith("agent", expect.objectContaining({ did: "details", sailingId: SAILING, text: expect.stringContaining("MSKU6119029, seal S1") }), wang);
    record.add.mockClear();
    await save(sailing({ agentBox: details, agentBoxAt: AT }), AT.toISOString());
    expect(record.add).not.toHaveBeenCalled();
  });

  it("are refused once the box left, and over details saved meanwhile", async () => {
    await expect(save(sailing({ stage: "departed" }))).rejects.toThrow(/Send us a correction/);
    await expect(save(sailing({ agentBox: details, agentBoxAt: AT }))).rejects.toThrow(/changed meanwhile/);
    expect(record.add).not.toHaveBeenCalled();
  });
});

describe("the arrival details", () => {
  it("come from the Master Job on an export box closed for cargo, and not before", async () => {
    const out = { ...lane, direction: "export" };
    expect(await service.arrivalFor(sailing({ masterJobId: "mj" }), out, COMPANY)).toMatchObject({ carrier: "MAERSK", actualDeparture: "2026-12-30", containers: [] });
    expect(await service.arrivalFor(sailing({ masterJobId: "mj", stage: "open" }), out, COMPANY)).toBeNull();
    expect(await service.arrivalFor(sailing({ masterJobId: "mj" }), lane, COMPANY)).toBeNull();
    // A Master Job deleted since reads as none.
    jobs.get.mockRejectedValue(APIError.notFound("gone"));
    expect(await service.arrivalFor(sailing({ masterJobId: "mj" }), out, COMPANY)).toMatchObject({ masterBolNumber: "", containers: [] });
  });
});

describe("the copy to the Master Job", () => {
  const ready = async () => {
    sailings.get.mockResolvedValue(sailing({ masterJobId: "mj", agentBox: details, agentBoxAt: AT }));
    return (await service.ofSailing(SAILING, COMPANY)).changes;
  };

  it("writes what was shown, one Short-shipped on no container", async () => {
    await service.copy(SAILING, await ready(), jana);
    expect(jobs.setContainers).toHaveBeenCalledWith("mj", COMPANY, [{ containerNumber: "MSKU6119029", sealNumber: "S1", type: "40' HC", shipmentIds: ["a"] }], "u1", jana, [], []);
    expect(plans.takeBoxes).toHaveBeenCalledWith("mj", jana, [expect.objectContaining({ tareKg: 2200, vgmKg: 18000 })]);
    expect(jobs.update).toHaveBeenCalledWith("mj", COMPANY, { masterBolNumber: "MAEU1" }, "u1", { userID: "u1", role: "user" }, { expected: { masterBolNumber: "" } });
  });

  it("writes nothing when the differences are others by now, or there is no Master Job", async () => {
    const seen = await ready();
    await expect(service.copy(SAILING, seen.slice(1), jana)).rejects.toThrow(/changed meanwhile/);
    sailings.get.mockResolvedValue(sailing({ agentBox: details }));
    await expect(service.copy(SAILING, seen, jana)).rejects.toThrow(/no Master Job/);
    expect(jobs.setContainers).not.toHaveBeenCalled();
  });

  it("says what was written when a later part is refused", async () => {
    const seen = await ready();
    jobs.update.mockRejectedValue(APIError.failedPrecondition("MAEU1 is on MCZ2 already."));
    await expect(service.copy(SAILING, seen, jana)).rejects.toThrow("On MCZ1 now: the containers and the weights and loading days. The rest was refused: MAEU1 is on MCZ2 already.");
    jobs.setContainers.mockRejectedValue(APIError.invalidArgument("No."));
    await expect(service.copy(SAILING, seen, jana)).rejects.toThrow(/^No\.$/);
  });

  it("asks about a Master B/L another Master Job has, and writes it once confirmed (MJ32)", async () => {
    const seen = await ready();
    jobs.setContainers.mockResolvedValue({});
    jobs.update.mockResolvedValue({});
    const duplicateMasterBol = { id: "mj2", mczNumber: "MCZ2" };
    jobs.update.mockRejectedValueOnce(APIError.failedPrecondition("Master B/L MAEU1 is on MCZ2 already, so nothing was saved: confirm it to have it on both master jobs").withDetails({ duplicateMasterBol }));
    await expect(service.copy(SAILING, seen, jana)).rejects.toMatchObject({
      details: { duplicateMasterBol },
      message: "On MCZ1 now: the containers and the weights and loading days. The rest was refused: Master B/L MAEU1 is on MCZ2 already: confirm it to have it on both master jobs",
    });
    await service.copy(SAILING, seen, jana, true);
    expect(jobs.update).toHaveBeenLastCalledWith("mj", COMPANY, { masterBolNumber: "MAEU1" }, "u1", { userID: "u1", role: "user" }, { expected: { masterBolNumber: "" }, confirmDuplicateMasterBol: true });
  });
});

describe("a correction", () => {
  const send = (now: object, waiting = 0) => {
    repo.addCorrection.mockImplementation(async (_s: string, _c: string, _v: object, _by: object, judge: (r: object, n: number) => void) => (judge(now, waiting), { id: CORRECTION }));
    return service.correct(now as never, lane, AGENT, "seal", "It is S2", wang);
  };

  it("is taken once the box left, and rings our bell", async () => {
    await send(sailing({ stage: "departed" }));
    expect(record.add).toHaveBeenCalledWith("agent", expect.objectContaining({ did: "correction", text: "Sent a correction. Seal changed. It is S2" }), wang);
    await expect(send(sailing())).rejects.toThrow(/not left yet/);
    await expect(send(sailing({ stage: "departed" }), 20)).rejects.toThrow(/wait for us/);
  });

  it("is done with an answer, once, and the agent is told without our name", async () => {
    sailings.get.mockResolvedValue(sailing({ stage: "departed" }));
    repo.correction.mockResolvedValue({ id: CORRECTION, sailingId: SAILING, agentCustomerId: AGENT, kind: "seal", text: "It is S2" });
    repo.settle.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(service.settle(CORRECTION, " ", jana)).rejects.toThrow(/an answer/);
    await service.settle(CORRECTION, "Changed", jana);
    expect(record.add).toHaveBeenCalledWith("ours", expect.objectContaining({ did: "answered", agentCustomerId: AGENT, agentText: "Your correction is done. Seal changed. It is S2. Our answer: Changed" }), jana);
    await expect(service.settle(CORRECTION, "Again", jana)).rejects.toThrow(/colleague/);
    repo.correctionsOf.mockResolvedValue([{ id: CORRECTION, kind: "seal", text: "x", sentByName: "Wang", createdAt: AT, doneAt: AT, doneByName: "Jana", answer: "Changed" }]);
    expect(await service.correctionsFor(SAILING, AGENT, COMPANY)).toMatchObject([{ doneByName: "", answer: "Changed" }]);
  });
});
