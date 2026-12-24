import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ holidays: { _internalHolidaysNational: vi.fn() } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: { withFreeTime: vi.fn(async () => []) } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { trackingAttentionCandidates: vi.fn() } }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({ shipmentCustomerNoticeRepository: { latestPerShipment: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/shipmentTrackingEvent.repository", () => ({
  shipmentTrackingEventRepository: { proposedOn: vi.fn(async () => []), latestPerShipment: vi.fn(async () => new Map()), arrivedAtHub: vi.fn(async () => new Set()), ofKinds: vi.fn(async () => []) },
}));

import { holidays } from "~encore/clients";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { trackingAttentionService } from "../../services/trackingAttention.service";

// Arrived on Monday 2 Nov 2026 and nothing since: "no onward" from 3 working days on.
const arrived = {
  id: "s1", jobNumber: "J1", customerId: "c1", customer: "Acme", tradeDirection: "Import", freightMode: "Sea Freight", department: "Operation Department", status: "Arrived [IMP]",
  estimatedDeparture: null, actualDeparture: null, estimatedArrival: null, actualArrival: "2026-11-02", etaWarehouse: null, warehouseReceivedDate: null, plannedDeliveryDate: null, actualDeliveryDate: null,
};
const kinds = async () => (await trackingAttentionService.list("co1", new Date("2026-11-05T10:00:00Z"))).items.flatMap((i) => i.flags.map((f) => f.kind));

beforeEach(() => {
  vi.mocked(shipmentRepository.trackingAttentionCandidates).mockResolvedValue([arrived] as never);
  vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: [] });
});

describe("the Tracking and billing card", () => {
  it("does not count the days off the company uploaded, as Shipments → Managers does not", async () => {
    expect(await kinds()).toContain("no_onward");
    vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: ["2026-11-04"] });
    expect(await kinds()).not.toContain("no_onward");
  });

  it("still answers when the holidays can't be read", async () => {
    vi.mocked(holidays._internalHolidaysNational).mockRejectedValue(new Error("down"));
    expect(await kinds()).toContain("no_onward");
  });
});
