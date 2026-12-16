import { beforeEach, describe, expect, it, vi } from "vitest";

// The Due in list: Shipments' due jobs, less those that already have a live position. Both reads are faked.
const { dueInCall, liveAmong } = vi.hoisted(() => ({ dueInCall: vi.fn(), liveAmong: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalWarehouseDueIn: dueInCall }, auth: {}, invoicing: {} }));
vi.mock("../repositories/warehouseTask.repository", () => ({ warehouseTaskRepository: { liveShipmentIdsAmong: liveAmong } }));

import { dueInService } from "./dueIn.service";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const job = (id: string) => ({ shipmentId: id, jobNumber: `CZ-${id}`, customerName: "ACME", etaWarehouse: "2026-12-18", status: "active", dimensionsSummary: "" });

describe("the Due in list", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves out jobs that already have a live position", async () => {
    dueInCall.mockResolvedValue({ shipments: [job("a"), job("b"), job("c")], truncated: true });
    liveAmong.mockResolvedValue(["b"]);
    const out = await dueInService.dueIn(COMPANY);
    expect(dueInCall).toHaveBeenCalledWith({ companyId: COMPANY });
    expect(liveAmong).toHaveBeenCalledWith(COMPANY, ["a", "b", "c"]);
    expect(out.jobs.map((j) => j.shipmentId)).toEqual(["a", "c"]);
    expect(out.truncated).toBe(true);
  });

  it("keeps jobs whose position was deleted", async () => {
    // liveShipmentIdsAmong does not return deleted positions, so the job stays on the list.
    dueInCall.mockResolvedValue({ shipments: [job("a")], truncated: false });
    liveAmong.mockResolvedValue([]);
    expect((await dueInService.dueIn(COMPANY)).jobs.map((j) => j.shipmentId)).toEqual(["a"]);
  });

  it("asks nothing of the positions when nothing is due", async () => {
    dueInCall.mockResolvedValue({ shipments: [], truncated: false });
    expect(await dueInService.dueIn(COMPANY)).toEqual({ jobs: [], truncated: false });
    expect(liveAmong).not.toHaveBeenCalled();
  });
});
