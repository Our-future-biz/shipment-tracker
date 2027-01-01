import { beforeEach, describe, expect, it, vi } from "vitest";

// Whether a sailing's VGM is on record (Council Outlay 19, C3), against stand-ins for the database and the warehouse.
const seen = vi.hoisted(() => ({ filings: vi.fn(), planned: vi.fn(), masterJob: vi.fn(), houses: vi.fn(), warehouse: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: {} }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: {} }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: {} }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: seen.masterJob } }));
vi.mock("../../repositories/masterJobFiling.repository", () => ({ masterJobFilingRepository: { list: seen.filings } }));
vi.mock("../../repositories/masterJobPlannedContainer.repository", () => ({ masterJobPlannedContainerRepository: { list: seen.planned } }));
vi.mock("../../services/masterJobBoxFollow", () => ({ countedHouses: seen.houses }));
vi.mock("../../services/coLoadingWarehouseFacts", () => ({ warehouseVgmOf: seen.warehouse }));

import { vgmOnRecord } from "../../services/coLoadingBoxSeals";

const [MJ, COMPANY] = ["mj", "company"];
const sent = { filing: "vgmClosing", vessel: "MSC ANNA", voyage: "445W", shipmentIds: ["a", "b"] };
const box = (more: object = {}) => ({ number: "MSKU1", vgmSent: true, sentDiffers: false, gateOutAt: null, ...more });

beforeEach(() => {
  vi.resetAllMocks();
  seen.filings.mockResolvedValue([]);
  seen.planned.mockResolvedValue([]);
  seen.masterJob.mockResolvedValue({ id: MJ, vessel: "MSC Anna", voyage: "445w", actualDeparture: null, actualArrival: null });
  seen.houses.mockResolvedValue([{ id: "a", jobNumber: "CZ1" }, { id: "b", jobNumber: "CZ2" }]);
  seen.warehouse.mockResolvedValue({ shown: false, boxes: [] });
});

describe("the VGM of a sailing's box", () => {
  it("is on record once its Master Job has it marked as sent for the ship and the shipments in it now", async () => {
    seen.filings.mockResolvedValue([sent]);
    expect(await vgmOnRecord(MJ, COMPANY, 1)).toBe(true);
    expect(seen.warehouse).not.toHaveBeenCalled();
    // A shipment came into the box after it was sent, or it goes with another ship: to be sent again, as the Master Job says.
    seen.houses.mockResolvedValue([{ id: "a", jobNumber: "CZ1" }, { id: "b", jobNumber: "CZ2" }, { id: "c", jobNumber: "CZ3" }]);
    expect(await vgmOnRecord(MJ, COMPANY, 1)).toBe(false);
    seen.houses.mockResolvedValue([{ id: "a", jobNumber: "CZ1" }, { id: "b", jobNumber: "CZ2" }]);
    seen.masterJob.mockResolvedValue({ id: MJ, vessel: "MSC Bella", voyage: "1W", actualDeparture: null, actualArrival: null });
    expect(await vgmOnRecord(MJ, COMPANY, 1)).toBe(false);
  });

  it("is on record with a weight on every planned container, or sent from our own warehouse for every box", async () => {
    seen.planned.mockResolvedValue([{ vgmKg: "21500" }]);
    expect([await vgmOnRecord(MJ, COMPANY, 1), await vgmOnRecord(MJ, COMPANY, 2)]).toEqual([true, false]);
    seen.planned.mockResolvedValue([]);
    seen.warehouse.mockResolvedValue({ shown: true, boxes: [box(), box({ number: "MSKU2" })] });
    expect([await vgmOnRecord(MJ, COMPANY, 2), await vgmOnRecord(MJ, COMPANY, 3)]).toEqual([true, false]);
    // Sent, and weighed otherwise since.
    seen.warehouse.mockResolvedValue({ shown: true, boxes: [box({ sentDiffers: true })] });
    expect(await vgmOnRecord(MJ, COMPANY, 1)).toBe(false);
    expect(await vgmOnRecord(null, COMPANY, 1)).toBe(false);
  });
});
