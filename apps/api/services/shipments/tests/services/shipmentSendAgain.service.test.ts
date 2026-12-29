import { beforeEach, describe, expect, it, vi } from "vitest";

// system-31 fault 60: what a shipment could not pass on for good is shown to managers and sent again.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../repositories/shipmentPushOutbox.repository", () => ({ shipmentPushOutboxRepository: { failedOf: vi.fn(), requeueFailed: vi.fn(async () => []) } }));
vi.mock("../../repositories/shipmentEventOutbox.repository", () => ({ shipmentEventOutboxRepository: { failedOf: vi.fn(), requeueFailed: vi.fn(async () => []) } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { jobNumbersEvenDeleted: vi.fn() } }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: { create: vi.fn() } }));
vi.mock("../../services/shipmentPush.service", () => ({ deliverShipmentPushes: vi.fn() }));
vi.mock("../../services/shipmentEvents.service", () => ({ deliverShipmentEvents: vi.fn() }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ goneUsers: vi.fn(async () => []), serviceActor: vi.fn() }));

import { shipmentAuditRepository } from "../../repositories/shipmentAudit.repository";
import { shipmentEventOutboxRepository } from "../../repositories/shipmentEventOutbox.repository";
import { shipmentPushOutboxRepository } from "../../repositories/shipmentPushOutbox.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { deliverShipmentEvents } from "../../services/shipmentEvents.service";
import { deliverShipmentPushes } from "../../services/shipmentPush.service";
import { sendShipmentAgain, unsentShipments } from "../../services/shipmentSendAgain.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const LIVE = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const GONE = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const pushes = vi.mocked(shipmentPushOutboxRepository);
const deletes = vi.mocked(shipmentEventOutboxRepository);
const at = (hour: number) => new Date(Date.UTC(2026, 11, 28, hour));
const push = (id: string, hour: number, over: Record<string, unknown> = {}) =>
  ({ id, shipmentId: LIVE, target: "trucking", changes: { pickupDate: { from: "2026-12-30", to: "2026-12-31" } }, actingUserId: "jan", lastError: `error ${id}`, createdAt: at(hour), updatedAt: at(hour), ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  pushes.failedOf.mockResolvedValue([]);
  deletes.failedOf.mockResolvedValue([]);
  vi.mocked(shipmentRepository.jobNumbersEvenDeleted).mockResolvedValue([{ id: LIVE, jobNumber: "CZROAD00000004" }, { id: GONE, jobNumber: "CZROAD00000005" }]);
});

describe("what shipments could not pass on", () => {
  it("is a line for each shipment of the company, in words, the longest waiting first", async () => {
    pushes.failedOf.mockResolvedValue([push("p1", 9), push("p2", 10, { target: "warehouse", changes: { plateNumber: { from: "", to: "1AB" } } })]);
    deletes.failedOf.mockResolvedValue([{ id: "d1", shipmentId: GONE, lastError: "down", createdAt: at(8), updatedAt: at(8) }] as never);
    await expect(unsentShipments(COMPANY)).resolves.toEqual([
      { shipmentId: GONE, jobNumber: "CZROAD00000005", deleted: true, what: ["its deletion to the other modules"], lastError: "down", since: at(8).toISOString() },
      { shipmentId: LIVE, jobNumber: "CZROAD00000004", deleted: false, what: ["Pick-Up Date to Trucking", "Plate number to the warehouse"], lastError: "error p2", since: at(9).toISOString() },
    ]);
    expect(pushes.failedOf).toHaveBeenCalledWith(COMPANY, undefined);
    expect(deletes.failedOf).toHaveBeenCalledWith(COMPANY, undefined);
  });

  it("is sent again at once, logged, and answers what still failed", async () => {
    const row = push("p1", 9);
    pushes.failedOf.mockResolvedValueOnce([row]).mockResolvedValueOnce([row]);
    await expect(sendShipmentAgain(COMPANY, "eva", LIVE)).resolves.toBeNull();
    expect(pushes.requeueFailed).toHaveBeenCalledWith(COMPANY, ["p1"], null);
    expect(deliverShipmentPushes).toHaveBeenCalledWith(LIVE);
    expect(deliverShipmentEvents).not.toHaveBeenCalled();
    expect(shipmentAuditRepository.create).toHaveBeenCalledWith({ companyId: COMPANY, shipmentId: LIVE, userId: "eva", field: "sentAgain", oldValue: null, newValue: "Pick-Up Date to Trucking" });
  });

  it("publishes a deletion again", async () => {
    deletes.failedOf.mockResolvedValue([{ id: "d1", shipmentId: GONE, lastError: "down", createdAt: at(8), updatedAt: at(8) }] as never);
    await expect(sendShipmentAgain(COMPANY, "eva", GONE)).resolves.toMatchObject({ deleted: true });
    expect(deletes.requeueFailed).toHaveBeenCalledWith(COMPANY, ["d1"], null);
    expect(deliverShipmentEvents).toHaveBeenCalledWith(GONE);
  });

  it("is refused when nothing failed, also of another company's shipment", async () => {
    await expect(sendShipmentAgain(COMPANY, "eva", LIVE)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(sendShipmentAgain(COMPANY, "eva", "not-an-id")).rejects.toMatchObject({ code: "not_found" });
    expect(shipmentAuditRepository.create).not.toHaveBeenCalled();
  });
});
