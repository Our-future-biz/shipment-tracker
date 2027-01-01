import { beforeEach, describe, expect, it, vi } from "vitest";

const warehouse = vi.hoisted(() => ({ warehouseStatesOf: vi.fn() }));
const queue = vi.hoisted(() => ({ waitingByService: vi.fn() }));
const logs = vi.hoisted(() => ({ ticksOf: vi.fn() }));
const settings = vi.hoisted(() => ({ get: vi.fn() }));
const sailings = vi.hoisted(() => ({ board: vi.fn() }));
const services = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../services/coLoadingWarehouseFacts", () => warehouse);
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ coLoadingAgentQueueRepository: queue }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: logs }));
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: settings }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));

import { BOARD_KEPT_MS, forgetBoard, forgetBoards } from "../../services/coLoadingBoardKept";
import { coLoadingLookService as look } from "../../services/coLoadingLook.service";
import { agentWaitingOf, checklistsOf, inHubOf } from "../../services/coLoadingToday";

const TODAY = "2027-01-04";
const booked = (shipmentId: string) => ({ shipmentId, counted: true, loadState: "booked" });
const box = (id: string, more: object = {}) => ({ id, stage: "open", cutoffDate: "2027-01-05", direction: "export", rows: [booked(`${id}-1`), booked(`${id}-2`)], ...more });

beforeEach(() => {
  vi.resetAllMocks();
  forgetBoards();
});

describe("what is not in the hub, box by box", () => {
  it("asks our warehouse once, about unmarked export cargo of near cut-offs only", async () => {
    warehouse.warehouseStatesOf.mockResolvedValue({ shown: true, states: [{ shipmentId: "x-1", state: "received" }] });
    const found = await inHubOf([box("x"), box("far", { cutoffDate: "2027-02-01" }), box("imp", { direction: "import" })], TODAY);
    expect(warehouse.warehouseStatesOf.mock.calls).toEqual([[["x-1", "x-2"]]]);
    expect([...found]).toEqual([["x", { missing: 1, of: 2 }], ["imp", { missing: 2, of: 2 }]]);
  });

  it("says nothing of an export box while the warehouse does not answer, and still of an import one", async () => {
    warehouse.warehouseStatesOf.mockResolvedValue({ shown: false, states: [] });
    expect([...(await inHubOf([box("x"), box("imp", { direction: "import" })], TODAY)).keys()]).toEqual(["imp"]);
  });
});

it("counts each sailing's checklist by its direction's list; a failed read leaves the count out", async () => {
  settings.get.mockResolvedValue({ checklistExport: ["VGM sent"], checklistImport: null });
  logs.ticksOf.mockResolvedValue([{ sailingId: "x", step: "VGM sent", doneByName: "Jana", doneAt: new Date() }]);
  expect([...(await checklistsOf([{ id: "x", direction: "export", stage: "open", cutoffDate: null, departureDate: null }, { id: "i", direction: "import", stage: "open", cutoffDate: null, departureDate: null }], "c"))!]).toEqual([["x", { done: 1, of: 1 }], ["i", { done: 0, of: 6 }]]);
  logs.ticksOf.mockRejectedValue(new Error("down"));
  queue.waitingByService.mockRejectedValue(new Error("down"));
  expect([await checklistsOf([], "c"), await agentWaitingOf("c")]).toEqual([null, null]);
});

describe("the bell about a box (K5)", () => {
  const late = (id: string, serviceId: string) => ({ id, serviceId, serviceLabel: serviceId, vessel: "WEEK", voyage: id, stage: "open", departureDate: "2020-01-01", cutoffDate: null });
  const USER = { userID: "u1", companyID: "c", role: "user" };
  beforeEach(() => {
    services.list.mockResolvedValue([{ id: "s1", coordinatorIds: ["u1"] }, { id: "s2", coordinatorIds: [] }]);
    sailings.board.mockResolvedValue({ sailings: [late("1", "s1"), late("2", "s2"), { ...late("3", "s1"), departureDate: null }], onTheWater: [] });
  });

  it("tells a coordinator of their own services, a manager of all, and anyone else nothing - without reading the board", async () => {
    expect(await look.forBell({ ...USER, userID: "u9" })).toEqual({ count: 0, sailings: [] });
    expect(sailings.board).not.toHaveBeenCalled();
    expect(await look.forBell(USER)).toEqual({ count: 1, sailings: [{ sailingId: "1", serviceId: "s1", sailing: "WEEK 1", service: "s1", marks: ["Departure date passed, still open"] }] });
    expect((await look.forBell({ ...USER, userID: "u9", role: "manager" })).count).toBe(2);
    expect(sailings.board).toHaveBeenCalledTimes(1);
  });

  it("names a cancelled sailing with something to put right by hand, and forgets the kept board once a sailing changed", async () => {
    services.list.mockResolvedValue([{ id: "s1", name: "Import", coordinatorIds: ["u1"] }, { id: "s2", name: "Export", coordinatorIds: [] }]);
    const gone = (id: string, serviceId: string, toPutRight: number) => ({ id, serviceId, name: `WEEK ${id}`, toPutRight, notTold: 1 });
    sailings.board.mockResolvedValue({ sailings: [], onTheWater: [], cancelledToTell: [gone("7", "s1", 2), gone("8", "s1", 0), gone("9", "s2", 1)] });
    expect(await look.forBell(USER)).toEqual({ count: 1, sailings: [{ sailingId: "7", serviceId: "s1", sailing: "WEEK 7", service: "Import", marks: ["Cancelled, 2 to put right by hand"] }] });
    sailings.board.mockResolvedValue({ sailings: [], onTheWater: [] });
    forgetBoard("c");
    expect((await look.forBell(USER)).count).toBe(0);
  });

  it("keeps the board for a short while, company by company, and never a failed read", async () => {
    vi.useFakeTimers();
    await look.forBell(USER);
    await look.forBell({ ...USER, companyID: "other" });
    expect(sailings.board.mock.calls).toEqual([["c"], ["other"]]);
    vi.advanceTimersByTime(BOARD_KEPT_MS);
    sailings.board.mockRejectedValueOnce(new Error("down"));
    await expect(look.forBell(USER)).rejects.toThrow("down");
    await look.forBell(USER);
    expect(sailings.board).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });
});
