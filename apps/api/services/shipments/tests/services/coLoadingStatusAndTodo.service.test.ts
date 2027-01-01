import { beforeEach, describe, expect, it, vi } from "vitest";

const sailings = vi.hoisted(() => ({ get: vi.fn(), getKept: vi.fn(), shipmentFacts: vi.fn(), linksForDeparture: vi.fn() }));
const services = vi.hoisted(() => ({ requireOpen: vi.fn() }));
const shipments = vi.hoisted(() => ({ update: vi.fn() }));
const todos = vi.hoisted(() => ({ add: vi.fn(), list: vi.fn(), setDone: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana" }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../repositories/coLoadingTodo.repository", () => ({ coLoadingTodoRepository: todos }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));

import { APIError } from "encore.dev/api";
import { coLoadingStatusService as statuses } from "../../services/coLoadingStatus.service";
import { coLoadingTodoService as todo } from "../../services/coLoadingTodo.service";

// A status for several shipments of a box (Council Outlay 19, K2) and what is kept to be put right by hand (T2), against stand-ins.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SAILING = "22222222-2222-4222-8222-222222222222";
const [A, B, C] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000c3"];
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const BILLING = "Billing [IMP]";

beforeEach(() => {
  vi.resetAllMocks();
  sailings.get.mockResolvedValue({ id: SAILING, serviceId: "svc" });
  sailings.getKept.mockResolvedValue({ id: SAILING, serviceId: "svc" });
  sailings.shipmentFacts.mockResolvedValue([
    { id: A, jobNumber: "CZ1", status: "Customs Clearance Pending [IMP]" },
    { id: B, jobNumber: "CZ2", status: BILLING },
    { id: C, jobNumber: "CZ3", status: "Cancelled Shipment" },
  ]);
});

describe("Set status", () => {
  it("writes each through the shipment's own save; one that has it is not counted, a cancelled one and a refusal are named", async () => {
    expect(await statuses.set(SAILING, [A, B, C], BILLING, USER)).toEqual({ set: 1, refused: [{ jobNumber: "CZ3", reason: expect.stringContaining("cancelled") }] });
    expect(shipments.update.mock.calls).toEqual([[A, COMPANY, { status: BILLING }, "u-user", "user"]]);
    shipments.update.mockRejectedValue(APIError.permissionDenied("Only its Person in Charge can change it."));
    expect(await statuses.set(SAILING, [A], BILLING, USER)).toEqual({ set: 0, refused: [{ jobNumber: "CZ1", reason: "Only its Person in Charge can change it." }] });
  });

  it("sets none when one is not on the sailing, the service is closed, or the status is no choice", async () => {
    await expect(statuses.set(SAILING, [A, "00000000-0000-4000-8000-0000000000d4"], BILLING, USER)).rejects.toMatchObject({ code: "not_found" });
    await expect(statuses.set(SAILING, [A], "Cancelled Shipment", USER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(statuses.set(SAILING, [], BILLING, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    services.requireOpen.mockRejectedValue(APIError.failedPrecondition("closed"));
    await expect(statuses.set(SAILING, [A], BILLING, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(shipments.update).not.toHaveBeenCalled();
  });
});

describe("To put right by hand", () => {
  it("keeps a step's notes under who took it, and a failure to keep them never fails the step", async () => {
    await todo.keep(SAILING, ["CZ1: not written"], USER);
    expect(todos.add).toHaveBeenCalledWith(SAILING, COMPANY, ["CZ1: not written"], { id: "u-user", name: "Jana" });
    await todo.keep(SAILING, [], USER);
    expect(todos.add).toHaveBeenCalledTimes(1);
    todos.add.mockRejectedValue(new Error("db down"));
    await expect(todo.keep(SAILING, ["CZ1: not written"], USER)).resolves.toBeUndefined();
  });

  it("ticks only what is on the company's own sailing", async () => {
    todos.setDone.mockResolvedValue(true);
    todos.list.mockResolvedValue([{ id: A, text: "CZ1: not written", byName: "Eva", createdAt: new Date("2026-12-01T08:00:00Z"), doneAt: new Date("2026-12-02T08:00:00Z"), doneByName: "Jana" }]);
    expect(await todo.setDone(SAILING, A, true, USER)).toEqual([{ id: A, text: "CZ1: not written", byName: "Eva", at: "2026-12-01T08:00:00.000Z", done: { byName: "Jana", at: "2026-12-02T08:00:00.000Z" } }]);
    todos.setDone.mockResolvedValue(false);
    await expect(todo.setDone(SAILING, A, true, USER)).rejects.toMatchObject({ code: "not_found" });
    sailings.getKept.mockResolvedValue(null);
    await expect(todo.list(SAILING, COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });
});
