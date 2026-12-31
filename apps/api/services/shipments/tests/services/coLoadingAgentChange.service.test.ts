import { beforeEach, describe, expect, it, vi } from "vitest";

const invoicing = vi.hoisted(() => ({ _internalAgentChargesChange: vi.fn() }));
const repo = vi.hoisted(() => ({ ask: vi.fn(), get: vi.fn(), waitingOf: vi.fn(), ofAgent: vi.fn(), waitingOn: vi.fn(), settle: vi.fn(), writeToSource: vi.fn() }));
const bookings = vi.hoisted(() => ({ get: vi.fn(), getOfCompany: vi.fn() }));
const queue = vi.hoisted(() => ({ cargoOf: vi.fn() }));
const sailings = vi.hoisted(() => ({ get: vi.fn(), sailingsOf: vi.fn(), shipmentsToLink: vi.fn(), cargoOfShipments: vi.fn(async () => new Map()) }));
const portal = vi.hoisted(() => ({ bookingAgent: vi.fn(), agentOf: vi.fn(), servicesOf: vi.fn() }));
const record = vi.hoisted(() => {
  const answered = vi.fn();
  return { add: vi.fn(), ofAgent: vi.fn(), answered, answer: async (settle: (tx: string) => Promise<void>, ...of: unknown[]) => { await settle("tx"); await answered("tx", ...of); } };
});
const roll = vi.hoisted(() => ({ remove: vi.fn() }));
const box = vi.hoisted(() => ({ boxTouched: vi.fn() }));
const shipments = vi.hoisted(() => ({ requireDetailsEditor: vi.fn(), getById: vi.fn(), update: vi.fn(), openInvoicesAmong: vi.fn() }));
const push = vi.hoisted(() => ({ deliverShipmentPushes: vi.fn(), oweAgentCharges: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ invoicing }));
vi.mock("../../db/db", () => ({ db: { transaction: (work: (tx: string) => unknown) => work("tx") } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jan" }));
vi.mock("../../repositories/coLoadingAgentChange.repository", () => ({ coLoadingAgentChangeRepository: repo }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: bookings }));
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ coLoadingAgentQueueRepository: queue }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../services/coLoadingAgent.service", () => ({ coLoadingAgentService: portal }));
vi.mock("../../services/coLoadingAgentLimit", () => ({ dayStart: () => new Date(0), requireUnderDaily: vi.fn(), withDailyLimit: (_of: object, _by: object, request: () => Promise<unknown>) => request() }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: record }));
vi.mock("../../services/coLoadingRoll.service", () => ({ coLoadingRollService: roll }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: box }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: { get: async (id: string) => ({ id }) } }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));
vi.mock("../../services/shipmentPush.service", () => push);

import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingAgentChangeService as service } from "../../services/coLoadingAgentChange.service";

// Who may ask to change an accepted booking, who may accept it, and what is written.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const AGENT = "aaaaaaaa-1111-4111-8111-111111111111";
const BOOKING = "dddddddd-4444-4444-8444-444444444444";
const CHANGE = "ffffffff-6666-4666-8666-666666666666";
const SHIPMENT = "eeeeeeee-5555-4555-8555-555555555555";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const SHOWN = "2026-12-31T10:00:00.000Z";
const agent = { userID: "ag1", companyID: COMPANY, role: "agent" };
const boss = { userID: "u1", companyID: COMPANY, role: "manager" };
const staff = { ...boss, role: "user" };
const freight = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
const was = { colli: 4, weightKg: 1200, volumeCbm: 5, packages: [], charges: [freight] };
const more = { ...was, colli: 6 };
const dearer = { ...was, charges: [{ ...freight, amount: 120 }] };
const booking = (over: object = {}) => ({ id: BOOKING, agentCustomerId: AGENT, sailingId: SAILING, kind: "routed", status: "accepted", shipmentId: SHIPMENT, shipper: "Tools", consignee: "Trade", colli: 4, weightKg: "1200", volumeCbm: "5", charges: [freight], more: null, ...over });
const change = (over: object = {}) => ({ id: CHANGE, companyId: COMPANY, serviceId: "lane", agentCustomerId: AGENT, source: "booking", sourceId: BOOKING, shipmentId: SHIPMENT, kind: "change", status: "waiting", was, asked: more, note: "", refusedReason: "", createdAt: new Date(SHOWN), decidedAt: null, updatedAt: new Date(SHOWN), ...over });
const shipment = (over: object = {}) => ({ id: SHIPMENT, jobNumber: "CZ1", status: "Booked", pcs: "4", totalWeightTons: "1.2", totalVolumeCbm: "5", cargoDimensions: [], containers: [], ...over });

beforeEach(() => {
  vi.resetAllMocks();
  portal.bookingAgent.mockResolvedValue(AGENT);
  portal.servicesOf.mockResolvedValue([{ id: "lane" }]);
  bookings.get.mockResolvedValue(booking());
  sailings.get.mockResolvedValue({ id: SAILING, serviceId: "lane", stage: "open", overNotified: false });
  sailings.sailingsOf.mockResolvedValue([{ shipmentId: SHIPMENT, sailingId: SAILING, vessel: "WEEK 2", voyage: "", loadState: "booked" }]);
  sailings.shipmentsToLink.mockResolvedValue([{ id: SHIPMENT, jobNumber: "CZ1", status: "Booked" }]);
  record.ofAgent.mockResolvedValue([{ id: SHIPMENT }]);
  repo.ask.mockResolvedValue(CHANGE);
  repo.get.mockResolvedValue(change());
  repo.settle.mockResolvedValue(true);
  roll.remove.mockResolvedValue({ notes: [] });
  shipments.getById.mockResolvedValue(shipment());
  shipments.openInvoicesAmong.mockResolvedValue(new Set());
  shipments.update.mockImplementation(async (...args: unknown[]) => (args[7] as { alongside(tx: string): Promise<void> }).alongside("tx"));
  invoicing._internalAgentChargesChange.mockResolvedValue({ outcome: "written" });
});

describe("the agent asks", () => {
  const ask = (kind = "change", cargo: typeof was | null = more, note = "") => service.ask("booking", BOOKING, kind, cargo, note, agent);

  it("for a change of its own accepted booking, kept with what was agreed", async () => {
    expect(await ask()).toEqual({ id: CHANGE });
    expect(repo.ask).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: SHIPMENT, kind: "change", was, asked: more }), COMPANY, expect.anything(), expect.any(Date), expect.any(Function));
    expect(record.add).toHaveBeenCalledWith("agent", expect.objectContaining({ did: "change", text: expect.stringContaining("6 colli (was 4)") }), agent);
  });

  it("for nothing of another agent's, of one not accepted, or of a shipment that names another agent since", async () => {
    bookings.get.mockResolvedValueOnce(null);
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });
    bookings.get.mockResolvedValueOnce(booking({ status: "waiting" }));
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });
    portal.servicesOf.mockResolvedValueOnce([]);
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });
    record.ofAgent.mockResolvedValueOnce([]);
    await expect(ask()).rejects.toMatchObject({ code: "not_found" });
    // Cargo we confirmed to it ourselves is no booking of its own.
    queue.cargoOf.mockResolvedValue({ ...booking({ status: "confirmed" }), sailingId: undefined, serviceId: "lane", askedById: null });
    await expect(service.ask("cargo", BOOKING, "change", more, "", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.ask).not.toHaveBeenCalled();
  });

  it("not without a difference, a reason to cancel, or once the box left; one request at a time", async () => {
    await expect(ask("change", was)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(ask("cancel", null)).rejects.toMatchObject({ code: "invalid_argument" });
    repo.ask.mockResolvedValueOnce("waiting");
    await expect(ask()).rejects.toThrow(/waits for us already/);
    sailings.get.mockResolvedValue({ id: SAILING, serviceId: "lane", stage: "departed" });
    await expect(ask()).rejects.toThrow(/has left/);
  });
});

describe("we accept", () => {
  it("new figures into Cargo Details, the booking and the box, in one turn", async () => {
    expect(await service.accept(CHANGE, SHOWN, staff)).toEqual({ jobNumber: "CZ1", over: false, notes: [] });
    expect(shipments.update.mock.calls[0]!.slice(0, 3)).toEqual([SHIPMENT, COMPANY, { pcs: "6", totalWeightTons: "1.2", totalVolumeCbm: "5" }]);
    expect(repo.settle).toHaveBeenCalledWith(CHANGE, COMPANY, SHOWN, { status: "accepted" }, expect.anything(), "tx");
    expect(repo.writeToSource).toHaveBeenCalledWith("tx", expect.objectContaining({ sourceId: BOOKING }), more);
    expect(box.boxTouched).toHaveBeenCalledWith(SAILING, COMPANY);
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
  });

  it("other amounts as a manager only, and not once they are invoiced", async () => {
    repo.get.mockResolvedValue(change({ asked: dearer }));
    await expect(service.accept(CHANGE, SHOWN, staff)).rejects.toMatchObject({ code: "permission_denied" });
    invoicing._internalAgentChargesChange.mockResolvedValueOnce({ outcome: "invoiced" });
    await expect(service.accept(CHANGE, SHOWN, boss)).rejects.toThrow(/on an invoice/);
    expect(repo.settle).not.toHaveBeenCalled();
    await service.accept(CHANGE, SHOWN, boss);
    expect(push.oweAgentCharges).toHaveBeenCalledWith("tx", expect.objectContaining({ shipmentId: SHIPMENT }), BOOKING, CHANGE);
    // Lines one of us changed by hand are left alone, and that is said.
    push.oweAgentCharges.mockClear();
    invoicing._internalAgentChargesChange.mockResolvedValueOnce({ outcome: "by_hand" });
    expect((await service.accept(CHANGE, SHOWN, boss)).notes).toEqual([expect.stringContaining("changed by hand")]);
    expect(push.oweAgentCharges).not.toHaveBeenCalled();
  });

  it("nothing answered or changed meanwhile, nor on a box that left", async () => {
    await expect(service.accept(CHANGE, "2026-12-31T11:00:00.000Z", boss)).rejects.toMatchObject({ code: "failed_precondition" });
    repo.settle.mockResolvedValueOnce(false);
    await expect(service.accept(CHANGE, SHOWN, boss)).rejects.toMatchObject({ code: "failed_precondition" });
    sailings.get.mockResolvedValue({ id: SAILING, serviceId: "lane", stage: "departed" });
    await expect(service.accept(CHANGE, SHOWN, boss)).rejects.toThrow(/only be refused/);
  });

  it("a cancellation: out of the box, then Cancelled with the agent's reason; never over an invoice", async () => {
    repo.get.mockResolvedValue(change({ kind: "cancel", asked: null, note: "Order withdrawn" }));
    await service.accept(CHANGE, SHOWN, staff);
    expect(roll.remove).toHaveBeenCalledWith(SAILING, [SHIPMENT], "Cancelled by the agent: Order withdrawn", true, staff);
    expect(shipments.update.mock.calls[0]![2]).toEqual({ status: CANCELLED_STATUS, cancelReason: "Cancelled by the agent: Order withdrawn" });
    expect(roll.remove.mock.invocationCallOrder[0]!).toBeLessThan(shipments.update.mock.invocationCallOrder[0]!);
    roll.remove.mockClear();
    shipments.openInvoicesAmong.mockResolvedValueOnce(new Set([SHIPMENT]));
    await expect(service.accept(CHANGE, SHOWN, boss)).rejects.toThrow(/open invoice/);
    shipments.openInvoicesAmong.mockRejectedValueOnce(new Error("down"));
    await expect(service.accept(CHANGE, SHOWN, boss)).rejects.toMatchObject({ code: "unavailable" });
    expect(roll.remove).not.toHaveBeenCalled();
  });
});

it("a refusal needs a reason, which the agent reads", async () => {
  await expect(service.refuse(CHANGE, SHOWN, " ", staff)).rejects.toMatchObject({ code: "invalid_argument" });
  await service.refuse(CHANGE, SHOWN, "Box is full", staff);
  expect(record.answered).toHaveBeenCalledWith("tx", expect.objectContaining({ agentText: "Your change of CZ1 was refused. Box is full", atOnce: true }), staff, { id: "u1", name: "Jan" });
  expect(shipments.update).not.toHaveBeenCalled();
});
