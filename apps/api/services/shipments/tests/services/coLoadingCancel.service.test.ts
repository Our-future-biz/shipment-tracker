import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), boxShipments: vi.fn(), cancelJudged: vi.fn(), cancelledOf: vi.fn(), peopleOf: vi.fn(), setRest: vi.fn() }));
const roll = vi.hoisted(() => ({ move: vi.fn(), remove: vi.fn() }));
const sailings = vi.hoisted(() => ({ moveAsked: vi.fn(), cancelledItems: vi.fn() }));
const services = vi.hoisted(() => ({ requireOpen: vi.fn(), get: vi.fn() }));
const waiting = vi.hoisted(() => ({ waitingOn: vi.fn() }));
const hub = vi.hoisted(() => ({ warehouseFactsOf: vi.fn() }));
const agent = vi.hoisted(() => ({ add: vi.fn() }));
const todo = vi.hoisted(() => ({ keep: vi.fn() }));
const chat = vi.hoisted(() => ({ createForCompany: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: async () => [{ id: "u-eva", displayName: "Eva Malá", email: "eva@example.test" }] }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana Nová" }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: chat }));
const charges = vi.hoisted(() => ({ waitingOnBox: vi.fn() }));
vi.mock("../../repositories/coLoadingAgentCharge.repository", () => ({ coLoadingAgentChargeRepository: charges }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: agent }));
vi.mock("../../services/coLoadingRoll.service", () => ({ coLoadingRollService: roll }));
vi.mock("../../services/coLoadingRollShared", () => ({ nameOf: (s: { vessel: string }) => s.vessel, jobsOf: (l: { jobNumber: string }[]) => l.map((x) => x.jobNumber).join(", ") }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));
// The box's rows as the sailing's own read gives them: who is counted, and who is no cargo for it.
vi.mock("../../services/coLoadingSailingShared", () => ({ rowsOf: (_s: unknown, l: { id: string; jobNumber: string; status: string; odd?: string }[]) => l.map((s) => ({ shipmentId: s.id, jobNumber: s.jobNumber, counted: s.status !== "Cancelled Shipment", odd: s.odd ?? null })) }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../services/coLoadingTodo.service", () => ({ coLoadingTodoService: todo }));
vi.mock("../../services/coLoadingWaiting", () => waiting);
vi.mock("../../services/coLoadingWarehouseFacts", () => hub);

import { APIError } from "encore.dev/api";
import { coLoadingCancelService as service } from "../../services/coLoadingCancel.service";
import { coLoadingRestService } from "../../services/coLoadingRest.service";

// Cancelling a sailing and the rest of a shipment loaded in part (Council Outlay 19, K14, W4), against stand-ins.
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const [FROM, TO] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const [A, B, C] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000c3"];
const MANAGER = { userID: "u-boss", companyID: COMPANY, role: "manager" };
const ask = (more = {}) => ({ reason: " Blank sailing ", toSailingId: TO as string | null, copyFacts: true, ...more });
const linked = (id: string, jobNumber: string, more = {}) => ({ id, jobNumber, status: "Booked [IMP]", ...more });

beforeEach(() => {
  vi.resetAllMocks();
  repo.get.mockResolvedValue({ id: FROM, serviceId: "svc", vessel: "WEEK 51", stage: "open" });
  repo.boxShipments.mockResolvedValue([linked(A, "CZ1"), linked(B, "CZ2", { odd: "air" }), linked(C, "CZ3", { status: "Cancelled Shipment" })]);
  repo.peopleOf.mockResolvedValue({ personInCharge: "eva@example.test", salesPerson: "" });
  repo.cancelJudged.mockImplementation(async (_i: string, _c: string, _b: unknown, _r: string, judge: (s: string, n: number, w: number) => void) => (judge("open", 0, 0), { masterJob: null, costedContainers: [] }));
  services.requireOpen.mockResolvedValue({ id: "svc", handlingAgentId: null });
  waiting.waitingOn.mockResolvedValue(new Map());
  hub.warehouseFactsOf.mockResolvedValue(new Map());
  charges.waitingOnBox.mockResolvedValue(0);
  roll.move.mockResolvedValue({ notes: ["moved note"] });
  roll.remove.mockResolvedValue({ notes: [] });
});

describe("cancelling a sailing", () => {
  it("moves what may go on the other sailing, takes the others off, then cancels with the reason", async () => {
    const done = await service.cancel(FROM, ask(), MANAGER);
    expect(roll.move.mock.calls).toEqual([[FROM, [A], TO, "Sailing cancelled: Blank sailing", { copyFacts: true, leaveMasterJob: true }, MANAGER]]);
    expect(roll.remove.mock.calls[0]!.slice(0, 3)).toEqual([FROM, [B, C], "Blank sailing"]);
    expect(repo.cancelJudged).toHaveBeenCalledWith(FROM, COMPANY, { id: "u-boss", name: "Jana Nová" }, "Blank sailing", expect.any(Function));
    // The cancelled shipment waits for nothing.
    expect(done).toMatchObject({ moved: 1, waiting: 1, notes: ["moved note", "CZ2: not for a box of this service, so taken off and not put on the other sailing."] });
    expect(chat.createForCompany.mock.calls.map((c) => [c[1].shipmentId, c[1].mentionedUserIds])).toEqual([[B, ["u-eva"]]]);
    expect(agent.add).not.toHaveBeenCalled();
  });

  it("sends all to the waiting list when no sailing is named, and keeps what is to be put right", async () => {
    repo.cancelJudged.mockResolvedValue({ masterJob: "MCZ1", costedContainers: [1] });
    services.requireOpen.mockResolvedValue({ id: "svc", handlingAgentId: "ag" });
    const done = await service.cancel(FROM, ask({ toSailingId: null }), MANAGER);
    expect(sailings.moveAsked).not.toHaveBeenCalled();
    expect(roll.move).not.toHaveBeenCalled();
    expect(done).toMatchObject({ moved: 0, waiting: 2 });
    expect(todo.keep.mock.calls[0]![1]).toEqual([expect.stringContaining("MCZ1"), expect.stringContaining("Box costs")]);
    // Asked of the charges for the box itself: one that waits can only be refused once its sailing is cancelled.
    expect(charges.waitingOnBox).toHaveBeenCalledWith(FROM, COMPANY);
    // The reason is ours: the agent is told that it was cancelled, no more.
    expect(agent.add).toHaveBeenCalledWith("ours", expect.objectContaining({ agentCustomerId: "ag", sailingId: FROM, text: "Sailing WEEK 51 was cancelled. Reason: Blank sailing", agentText: "Sailing WEEK 51 was cancelled" }), MANAGER);
  });

  it("says that the agent's charges for the box still wait, and keeps what the cancellation itself could not do", async () => {
    charges.waitingOnBox.mockResolvedValue(2);
    chat.createForCompany.mockRejectedValue(new Error("down"));
    const done = await service.cancel(FROM, ask(), MANAGER);
    const kept = todo.keep.mock.calls[0]![1] as string[];
    expect(kept.some((w) => w.startsWith("2 charges of the handling agent for this box wait for an answer."))).toBe(true);
    expect(kept).toContain("CZ2: not for a box of this service, so taken off and not put on the other sailing.");
    // The roll keeps its own note: not twice.
    expect(kept).not.toContain("moved note");
    expect(kept.some((w) => w.includes("CZ2") && w.includes("chat"))).toBe(true);
    expect(done.notes).toContain("moved note");
  });

  it("is refused before anything moves: a plain user, one that left, the agent's booking waiting, cargo already stuffed, a target that cannot take it", async () => {
    const refused = async (code: string, who = MANAGER) => expect(service.cancel(FROM, ask(), who)).rejects.toMatchObject({ code });
    await refused("permission_denied", { ...MANAGER, role: "user" });
    waiting.waitingOn.mockResolvedValueOnce(new Map([[FROM, { toAnswer: 1 }]]));
    await refused("failed_precondition");
    sailings.moveAsked.mockRejectedValueOnce(APIError.failedPrecondition("closed"));
    await refused("failed_precondition");
    repo.get.mockResolvedValue({ id: FROM, serviceId: "svc", vessel: "WEEK 51", stage: "departed" });
    await refused("failed_precondition");
    repo.get.mockResolvedValue(null);
    await refused("not_found");
    expect([roll.move, roll.remove, repo.cancelJudged].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("says what was done by then when it stops half way", async () => {
    roll.remove.mockRejectedValue(APIError.failedPrecondition("Eva changed it."));
    await expect(service.cancel(FROM, ask(), MANAGER)).rejects.toMatchObject({ message: "The sailing was not cancelled: Eva changed it. Already taken off it: CZ1." });
    expect(repo.cancelJudged).not.toHaveBeenCalled();
    roll.remove.mockResolvedValue({ notes: [] });
    repo.cancelJudged.mockImplementation(async (_i: string, _c: string, _b: unknown, _r: string, judge: (s: string, n: number, w: number) => void) => judge("open", 1, 0));
    await expect(service.cancel(FROM, ask(), MANAGER)).rejects.toMatchObject({ message: expect.stringContaining("A shipment was put on the sailing meanwhile") });
  });
});

describe("saying where the rest went", () => {
  const AT = new Date("2027-01-04T08:00:00Z");
  const part = (rest: object = {}) => linked(A, "CZ1", { loadState: "loaded", loadedColli: 6, pcs: "10", cargoDimensions: [], rest });
  const say = (more: object = {}) => coLoadingRestService.say(FROM, A, { decision: "sailing", toSailingId: TO, seenAt: null, ...more } as never, MANAGER);
  beforeEach(() => {
    repo.boxShipments.mockResolvedValue([part()]);
    repo.setRest.mockImplementation(async (_s: string, _i: string, _c: string, _r: object, _b: object, judge: (l: object, f: object, t: object | null) => string) => (judge({ loadState: "loaded", loadedColli: 6, restAt: null, restByName: "" }, {}, { serviceId: "svc", vessel: "WEEK 52" }), true));
  });

  it("keeps it with who said it, in words for the history", async () => {
    await say({ note: " by truck " });
    expect(repo.setRest).toHaveBeenCalledWith(FROM, A, COMPANY, { decision: "sailing", toSailingId: TO, note: "by truck" }, { id: "u-boss", name: "Jana Nová" }, expect.any(Function));
    const judge = repo.setRest.mock.calls[0]![5];
    expect(judge({ loadState: "loaded", loadedColli: 6, restAt: null, restByName: "" }, {}, { serviceId: "svc", vessel: "WEEK 52" })).toBe("4 colli of CZ1 left here go on WEEK 52: by truck");
    // Another service's sailing, one not loaded in part any more, or said meanwhile.
    expect(() => judge({ loadState: "loaded", loadedColli: 6, restAt: null, restByName: "" }, {}, { serviceId: "other", vessel: "X" })).toThrow(/not one of this service/);
    expect(() => judge({ loadState: "booked", loadedColli: null, restAt: null, restByName: "" }, {}, { serviceId: "svc", vessel: "X" })).toThrow(/not marked as loaded in part/);
    expect(() => judge({ loadState: "loaded", loadedColli: 6, restAt: AT, restByName: "Eva" }, {}, { serviceId: "svc", vessel: "X" })).toThrow(/Eva said where/);
  });

  it("refuses over a colleague's word the page did not show, the same sailing, and a shipment that is not on it", async () => {
    repo.boxShipments.mockResolvedValue([part({ restDecision: "not_coming", restByName: "Eva", restAt: AT })]);
    await expect(say()).rejects.toMatchObject({ code: "aborted" });
    await expect(say({ toSailingId: FROM })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(say({ decision: "other_way", toSailingId: undefined })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(coLoadingRestService.say(FROM, B, { decision: "not_coming", seenAt: null } as never, MANAGER)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.setRest).not.toHaveBeenCalled();
  });
});
