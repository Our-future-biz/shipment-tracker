import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler, and the signed-in
// user comes from a stubbed getAuthData. The role check itself (lib/rbac requireRole) is the real one.
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const who = vi.hoisted(() => ({ role: "user" }));
const roll = vi.hoisted(() => ({ move: vi.fn(), link: vi.fn(), remove: vi.fn(), mark: vi.fn() }));
const departure = vi.hoisted(() => ({ setStage: vi.fn(), preview: vi.fn() }));
const service = vi.hoisted(() => ({ earnings: vi.fn(), profits: vi.fn(), saveBoxCosts: vi.fn(), setInvoicesIn: vi.fn(), boxCostChanges: vi.fn(), accruals: vi.fn(), utilization: vi.fn(), page: vi.fn(), list: vi.fn(), setDetails: vi.fn(), linkShipments: vi.fn() }));
const cancelling = vi.hoisted(() => ({ cancel: vi.fn(), list: vi.fn() }));
const resting = vi.hoisted(() => ({ say: vi.fn() }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: COMPANY, role: who.role }) }));
// The copy to shipments goes through the shipment service, which needs the database: a stand-in keeps this file to the controller.
vi.mock("../services/coLoadingLook.service", () => ({ coLoadingLookService: {} }));
vi.mock("../services/coLoadingCopy.service", () => ({ coLoadingCopyService: { facts: vi.fn(), copy: vi.fn() } }));
vi.mock("../services/coLoadingMoved.service", () => ({ coLoadingMovedService: { carry: vi.fn() } }));
vi.mock("../services/coLoadingStatus.service", () => ({ coLoadingStatusService: { set: vi.fn() } }));
vi.mock("../services/coLoadingTodo.service", () => ({ coLoadingTodoService: { list: vi.fn(), setDone: vi.fn() } }));
vi.mock("../services/coLoadingCancel.service", () => ({ coLoadingCancelService: cancelling }));
vi.mock("../services/coLoadingRest.service", () => ({ coLoadingRestService: resting }));
vi.mock("../services/coLoadingRoll.service", () => ({ coLoadingRollService: roll }));
vi.mock("../services/coLoadingDeparture.service", () => ({ coLoadingDepartureService: departure }));
// The checklist, note and history read the database: a stand-in, as for the copy.
vi.mock("../services/coLoadingMasterJob.service", () => ({ coLoadingMasterJobService: { get: vi.fn(), create: vi.fn(), link: vi.fn(), unlink: vi.fn(), putOn: vi.fn() } }));
vi.mock("../services/coLoadingNotices.service", () => ({ coLoadingNoticesService: { list: vi.fn(), record: vi.fn() } }));
vi.mock("../services/coLoadingLog.service", () => ({ coLoadingLogService: { log: vi.fn(), setTick: vi.fn(), setNote: vi.fn() } }));
vi.mock("../services/coLoadingSailing.service", () => ({ coLoadingSailingService: service }));

import * as controller from "../controllers/coLoadingSailing.controller";
import { coLoadingLogService } from "../services/coLoadingLog.service";

// Council Review 7, K18: Earnings is for managers and admins (Council Outlay 13, D14). The screen
// hides it from everyone else; these tests hold the server to refusing them, whatever the screen does.

type Handler = (req: Record<string, unknown>) => Promise<unknown>;
const call = (name: keyof typeof controller, req: Record<string, unknown> = {}) => (controller[name] as unknown as Handler)({ id: "s1", ...req });
const lines = [{ kind: "ocean", amount: 1000, currency: "EUR", note: "" }];

const MANAGERS_ONLY: [keyof typeof controller, keyof typeof service, Record<string, unknown>][] = [
  ["coLoadingSailingEarnings", "earnings", {}],
  ["coLoadingSailingProfits", "profits", {}],
  ["coLoadingSailingBoxCostsSave", "saveBoxCosts", { containerNo: 1, lines }],
  // A manager's "All invoices are in" of a box cost (Review 2 money M2).
  ["coLoadingSailingInvoicesIn", "setInvoicesIn", { kind: "ocean", confirmed: true, invoiced: [{ currency: "USD", amount: 1300 }] }],
  ["coLoadingSailingBoxCostChanges", "boxCostChanges", {}],
  // The month-end accrual list (Owl Council 2, F10).
  ["coLoadingAccruals", "accruals", { month: "2026-11" }],
];

describe("a sailing's money, asked for over the API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service.boxCostChanges.mockResolvedValue([]);
    service.profits.mockResolvedValue([]);
  });

  for (const [endpoint, method, req] of MANAGERS_ONLY) {
    it(`${endpoint}: a plain user is refused, and nothing is read or written`, async () => {
      who.role = "user";
      // The handler may refuse before it returns a promise: either way it must not go through.
      await expect((async () => call(endpoint, req))()).rejects.toMatchObject({ code: "permission_denied" });
      expect(service[method]).not.toHaveBeenCalled();
    });

    it(`${endpoint}: a manager, an admin and a superadmin get through`, async () => {
      for (const role of ["manager", "admin", "superadmin"]) {
        who.role = role;
        await call(endpoint, req);
      }
      expect(service[method]).toHaveBeenCalledTimes(3);
    });
  }

  it("reads the earnings and the profits for the caller's own company only", async () => {
    who.role = "manager";
    await call("coLoadingSailingEarnings");
    await call("coLoadingSailingProfits");
    expect(service.earnings).toHaveBeenCalledWith("s1", COMPANY);
    expect(service.profits).toHaveBeenCalledWith("s1", COMPANY, undefined);
  });

  it("saves box costs as the caller, with what the dialog showed", async () => {
    who.role = "manager";
    await call("coLoadingSailingBoxCostsSave", { containerNo: 1, lines, expected: lines });
    expect(service.saveBoxCosts).toHaveBeenCalledWith("s1", 1, lines, lines, expect.objectContaining({ userID: "u1", companyID: COMPANY, role: "manager" }), false, "");
    // Why they change after the sailing left goes on as written (owner's decision, 29 Dec 2026).
    await call("coLoadingSailingBoxCostsSave", { containerNo: 1, lines, expected: lines, reason: "Carrier's final invoice" });
    expect(service.saveBoxCosts).toHaveBeenLastCalledWith("s1", 1, lines, lines, expect.anything(), false, "Carrier's final invoice");
  });

  it("ticks \"All invoices are in\" as the caller, with the cost and the invoices the person saw (Review 2 money M2)", async () => {
    who.role = "manager";
    await call("coLoadingSailingInvoicesIn", { kind: "ocean", confirmed: false, invoiced: [{ currency: "USD", amount: 1300 }] });
    expect(service.setInvoicesIn).toHaveBeenCalledWith("s1", "ocean", false, [{ currency: "USD", amount: 1300 }], expect.objectContaining({ userID: "u1", companyID: COMPANY, role: "manager" }));
  });

  it("hands \"Confirm as they are\" on only when asked for (Test Council S2-05)", async () => {
    who.role = "manager";
    await call("coLoadingSailingBoxCostsSave", { containerNo: 1, lines, expected: lines, confirm: true });
    expect(service.saveBoxCosts).toHaveBeenLastCalledWith("s1", 1, lines, lines, expect.objectContaining({ userID: "u1" }), true, "");
  });

  it("lets everyone read what carries no money: the sailing, its list and its box utilization", async () => {
    who.role = "user";
    await call("coLoadingSailingGet");
    await call("coLoadingSailingList");
    await call("coLoadingSailingUtilization");
    expect(service.page).toHaveBeenCalledWith("s1", COMPANY);
    expect(service.list).toHaveBeenCalledWith("s1", COMPANY, undefined);
    expect(service.utilization).toHaveBeenCalledWith("s1", COMPANY);
  });

  it("hands the shipments to link on as sent: more than 200 are refused by the request's MaxLen, never cut short here", async () => {
    who.role = "user";
    const shipmentIds = Array.from({ length: 250 }, (_, i) => `id-${i}`);
    await call("coLoadingSailingLinkShipments", { shipmentIds });
    // Through the roll's link: one linked Loaded to a sailing that has left takes the day it left (Test Council S1-07).
    expect(roll.link).toHaveBeenCalledWith("s1", shipmentIds, expect.objectContaining({ companyID: COMPANY }), undefined, undefined, undefined, { reason: undefined, note: undefined });
    await call("coLoadingSailingLinkShipments", { shipmentIds: ["a"], reason: "Forgot to link", loadState: "loaded" });
    expect(roll.link).toHaveBeenLastCalledWith("s1", ["a"], expect.anything(), "Forgot to link", "loaded", undefined, { reason: undefined, note: undefined });
  });

  it("hands a stage change on with all it carries, and a removal or a mark with the Master Job tick (Test Council S1)", async () => {
    who.role = "user";
    // The houses to take off and those said to have sailed, as the dialog showed them (Review R1-M2).
    await call("coLoadingSailingStage", { stage: "departed", markLoaded: true, unmarked: 2, actualDeparture: "2026-11-25", leaveMasterJobIds: ["h1"], sailedInBoxIds: ["h2"], screeningReason: "Cleared by compliance" });
    expect(departure.setStage).toHaveBeenCalledWith(
      "s1",
      "departed",
      { markLoaded: true, unmarkedSeen: 2, actualDeparture: "2026-11-25", writeAtd: undefined, replaceAtd: undefined, leaveMasterJobIds: ["h1"], sailedInBoxIds: ["h2"], clearAtd: undefined, screeningReason: "Cleared by compliance" },
      expect.objectContaining({ userID: "u1", companyID: COMPANY, role: "user" }),
    );
    await call("coLoadingSailingUnlinkShipment", { shipmentId: "a", reason: "Cargo not ready", leaveMasterJob: true });
    expect(roll.remove).toHaveBeenLastCalledWith("s1", ["a"], "Cargo not ready", true, expect.anything(), true);
    await call("coLoadingSailingUnlinkShipments", { shipmentIds: ["a", "b"], reason: "Shipper cancelled" });
    expect(roll.remove).toHaveBeenLastCalledWith("s1", ["a", "b"], "Shipper cancelled", false, expect.anything());
    await call("coLoadingSailingLoadStates", { shipmentIds: ["a"], state: "short_shipped", leaveMasterJob: true, shortReason: "customs", shortNote: "x-ray" });
    expect(roll.mark).toHaveBeenLastCalledWith("s1", ["a"], "short_shipped", true, expect.objectContaining({ role: "user" }), undefined, { reason: "customs", note: "x-ray", loadedColli: undefined });
    // Left out, it stays left out: the page did not ask, which the mark refuses for one on the Master Job.
    await call("coLoadingSailingLoadStates", { shipmentIds: ["a"], state: "short_shipped" });
    expect(roll.mark).toHaveBeenLastCalledWith("s1", ["a"], "short_shipped", undefined, expect.anything(), undefined, expect.anything());
    await call("coLoadingSailingDeparture");
    expect(departure.preview).toHaveBeenCalledWith("s1", expect.objectContaining({ companyID: COMPANY }), { actualDeparture: undefined, markLoaded: undefined, replaceAtd: undefined, leaveMasterJobIds: undefined, sailedInBoxIds: undefined });
    // What Departed would write for the day, ticks and answers the dialog holds (Review R1-m10).
    await call("coLoadingSailingDeparture", { actualDeparture: "2026-11-25", markLoaded: true, replaceAtd: true, leaveMasterJobIds: ["h1"], sailedInBoxIds: ["h2"] });
    expect(departure.preview).toHaveBeenLastCalledWith("s1", expect.anything(), { actualDeparture: "2026-11-25", markLoaded: true, replaceAtd: true, leaveMasterJobIds: ["h1"], sailedInBoxIds: ["h2"] });
  });

  it("hands the hand-over note on with the note the screen showed, and none when the request leaves it out", async () => {
    who.role = "user";
    await call("coLoadingSailingNote", { note: "Mine", expected: "Before" });
    expect(coLoadingLogService.setNote).toHaveBeenCalledWith("s1", "Mine", "Before", expect.objectContaining({ userID: "u1", companyID: COMPANY }));
    await call("coLoadingSailingNote", { note: "Mine" });
    expect(coLoadingLogService.setNote).toHaveBeenLastCalledWith("s1", "Mine", null, expect.objectContaining({ companyID: COMPANY }));
  });

  it("hands \"Edit sailing\" on with the caller's role, which decides what they may change", async () => {
    who.role = "user";
    service.setDetails.mockResolvedValue({});
    await call("coLoadingSailingDetails", { containerCount: 1, cutoffDate: null });
    expect(service.setDetails).toHaveBeenCalledWith("s1", { containerCount: 1, cutoffDate: null }, expect.objectContaining({ role: "user", companyID: COMPANY }), null);
  });

  it("moves shipments as a roll, with only what was asked with it (Owl Council 2, L4)", async () => {
    roll.move.mockResolvedValue({ moved: 1, copied: 1, leftMasterJob: 0, notes: [] });
    await call("coLoadingSailingMoveShipment", { shipmentId: "a", toSailingId: "s2", reason: "Box full", copyFacts: true });
    expect(roll.move).toHaveBeenLastCalledWith("s1", ["a"], "s2", "Box full", { copyFacts: true, leaveMasterJob: false }, expect.objectContaining({ companyID: COMPANY }), true);
    await call("coLoadingSailingMoveShipments", { shipmentIds: ["a", "b"], toSailingId: "s2", reason: "Box full", leaveMasterJob: true });
    expect(roll.move).toHaveBeenLastCalledWith("s1", ["a", "b"], "s2", "Box full", { copyFacts: false, leaveMasterJob: true }, expect.objectContaining({ companyID: COMPANY }));
  });

  it("hands on the sailing as the form showed it, so a save over a colleague's change is refused (Owl Council 2, T6)", async () => {
    service.setDetails.mockResolvedValue({});
    const expected = { vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };
    await call("coLoadingSailingDetails", { containerCount: 1, cutoffDate: "2026-12-01", expected });
    expect(service.setDetails).toHaveBeenLastCalledWith("s1", { containerCount: 1, cutoffDate: "2026-12-01" }, expect.anything(), expected);
  });
});

describe("cancelling a sailing over the API (Council Outlay 19, K14)", () => {
  it("is for managers and admins, by the caller's own company; the dates go along unless said otherwise", async () => {
    const req = { reason: "Blank sailing", toSailingId: null };
    who.role = "user";
    await expect((async () => call("coLoadingSailingCancel", req))()).rejects.toMatchObject({ code: "permission_denied" });
    expect(cancelling.cancel).not.toHaveBeenCalled();
    who.role = "manager";
    await call("coLoadingSailingCancel", req);
    expect(cancelling.cancel).toHaveBeenCalledWith("s1", { ...req, copyFacts: true }, expect.objectContaining({ companyID: COMPANY, role: "manager" }));
  });

  it("lets everybody say where the rest went", async () => {
    who.role = "user";
    await call("coLoadingSailingRest", { shipmentId: "x", decision: "not_coming", seenAt: null });
    expect(resting.say).toHaveBeenCalledWith("s1", "x", { decision: "not_coming", seenAt: null }, expect.objectContaining({ companyID: COMPANY }));
  });
});
