import { beforeEach, describe, expect, it, vi } from "vitest";

const clients = vi.hoisted(() => ({ shipments: { _internalCoLoadingSailingsOf: vi.fn() }, loadingPlanner: { _internalSailingBoxPlan: vi.fn() } }));
const repos = vi.hoisted(() => ({ findById: vi.fn(), listForContainers: vi.fn(), findByIdsAny: vi.fn() }));
vi.mock("~encore/clients", () => ({ ...clients, invoicing: {}, auth: {}, customers: {} }));
vi.mock("../repositories/warehouseRecords.repository", async (original) => ({ ...(await original<object>()), containerRepository: { findById: repos.findById }, containerPositionRepository: { listForContainers: repos.listForContainers } }));
vi.mock("../repositories/gateMovement.repository", async (original) => ({ ...(await original<object>()), gateMovementRepository: { findByIdsAny: repos.findByIdsAny } }));

import { containerService } from "../services/container.service";

// The loading plan of a box where it is stuffed (Council Outlay 19, W7), against stand-ins.
const [BOX, COMPANY, JOB, SAILING] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
const PLAN = { plan: { id: "p" }, settings: {} };

beforeEach(() => {
  vi.resetAllMocks();
  repos.findById.mockResolvedValue({ id: BOX, number: "MSKU1234565", equipment: "40' HC" });
  repos.listForContainers.mockResolvedValue([{ movementId: "m1" }, { movementId: "m2" }]);
  repos.findByIdsAny.mockResolvedValue([{ shipmentId: JOB, deletedAt: null }, { shipmentId: "gone", deletedAt: new Date() }]);
  clients.shipments._internalCoLoadingSailingsOf.mockResolvedValue({ sailings: [{ shipmentId: JOB, sailingId: SAILING, serviceId: "s", name: "WEEK 51" }] });
  clients.loadingPlanner._internalSailingBoxPlan.mockResolvedValue({ box: PLAN });
});

describe("a container's loading plan", () => {
  it("is the one of the sailing its houses are booked on, read within the company", async () => {
    expect(await containerService.loadingPlan(BOX, COMPANY)).toEqual({ containerId: BOX, number: "MSKU1234565", equipment: "40' HC", onSailing: true, box: PLAN });
    expect(repos.findById).toHaveBeenCalledWith(BOX, COMPANY);
    expect(clients.loadingPlanner._internalSailingBoxPlan).toHaveBeenCalledWith({ sailingIds: [SAILING] });
  });

  it("is the one of the sailing most houses are on: one rolled on brings no other sailing's plan, and with no such sailing none is shown", async () => {
    const on = (shipmentId: string, sailingId: string) => ({ shipmentId, sailingId, serviceId: "s", name: sailingId });
    const sailings = [on(JOB, SAILING), on("j2", SAILING), on("j3", "other")];
    repos.findByIdsAny.mockResolvedValue(sailings.map((s) => ({ shipmentId: s.shipmentId, deletedAt: null })));
    clients.shipments._internalCoLoadingSailingsOf.mockResolvedValue({ sailings });
    expect(await containerService.loadingPlan(BOX, COMPANY)).toMatchObject({ onSailing: true, box: PLAN });
    expect(clients.loadingPlanner._internalSailingBoxPlan.mock.calls).toEqual([[{ sailingIds: [SAILING] }]]);
    clients.shipments._internalCoLoadingSailingsOf.mockResolvedValue({ sailings: [sailings[0], sailings[2]] });
    expect(await containerService.loadingPlan(BOX, COMPANY)).toMatchObject({ onSailing: true, severalSailings: true, box: null });
    expect(clients.loadingPlanner._internalSailingBoxPlan).toHaveBeenCalledTimes(1);
  });

  it("says there is none to look for without a sailing, and is not found for another company's box", async () => {
    clients.shipments._internalCoLoadingSailingsOf.mockResolvedValue({ sailings: [] });
    expect(await containerService.loadingPlan(BOX, COMPANY)).toMatchObject({ onSailing: false, box: null });
    expect(clients.loadingPlanner._internalSailingBoxPlan).not.toHaveBeenCalled();
    repos.findById.mockResolvedValue(null);
    await expect(containerService.loadingPlan(BOX, COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });

  it("says that it could not be read, never that there is no plan", async () => {
    clients.loadingPlanner._internalSailingBoxPlan.mockRejectedValue(new Error("down"));
    await expect(containerService.loadingPlan(BOX, COMPANY)).rejects.toMatchObject({ code: "unavailable" });
    clients.shipments._internalCoLoadingSailingsOf.mockRejectedValue(new Error("down"));
    await expect(containerService.loadingPlan(BOX, COMPANY)).rejects.toMatchObject({ code: "unavailable" });
  });
});
