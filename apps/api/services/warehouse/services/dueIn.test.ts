import { beforeEach, describe, expect, it, vi } from "vitest";

// The Due in list: Shipments' due jobs, less those that already have a live position. Both reads are faked.
const { dueInCall, liveAmong } = vi.hoisted(() => ({ dueInCall: vi.fn(), liveAmong: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { _internalWarehouseDueIn: dueInCall }, auth: {}, invoicing: {} }));
vi.mock("../repositories/warehouseTask.repository", () => ({ warehouseTaskRepository: { liveShipmentIdsAmong: liveAmong } }));

import { DUE_IN_MAX_PAGES, dueInService } from "./dueIn.service";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const job = (id: string) => ({ shipmentId: id, jobNumber: `CZ-${id}`, customerName: "ACME", etaWarehouse: "2026-12-18", status: "active", dimensionsSummary: "" });

describe("the Due in list", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves out jobs that already have a live position", async () => {
    dueInCall.mockResolvedValue({ shipments: [job("a"), job("b"), job("c")], truncated: false });
    liveAmong.mockResolvedValue(["b"]);
    const out = await dueInService.dueIn(COMPANY);
    expect(dueInCall).toHaveBeenCalledWith({ companyId: COMPANY, limit: 500, offset: 0 });
    expect(liveAmong).toHaveBeenCalledWith(COMPANY, ["a", "b", "c"]);
    expect(out.jobs.map((j) => j.shipmentId)).toEqual(["a", "c"]);
    expect(out.truncated).toBe(false);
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

  it("pages on when a whole page is live positions, and returns the jobs of the next page", async () => {
    const first = Array.from({ length: 3 }, (_, i) => job(`p${i}`));
    dueInCall.mockResolvedValueOnce({ shipments: first, truncated: true }).mockResolvedValueOnce({ shipments: [job("x"), job("y")], truncated: false });
    liveAmong.mockImplementation(async (_c: string, ids: string[]) => ids.filter((id) => id.startsWith("p")));
    const out = await dueInService.dueIn(COMPANY);
    expect(dueInCall).toHaveBeenNthCalledWith(2, { companyId: COMPANY, limit: 500, offset: 3 });
    expect(out.jobs.map((j) => j.shipmentId)).toEqual(["x", "y"]);
    expect(out.truncated).toBe(false);
  });

  it("says truncated when the page bound is hit", async () => {
    dueInCall.mockResolvedValue({ shipments: [job("p")], truncated: true });
    liveAmong.mockResolvedValue(["p"]);
    const out = await dueInService.dueIn(COMPANY);
    expect(dueInCall).toHaveBeenCalledTimes(DUE_IN_MAX_PAGES);
    expect(out).toEqual({ jobs: [], truncated: true });
  });

  it("lists 500 and says truncated when more are due", async () => {
    const many = Array.from({ length: 500 }, (_, i) => job(`j${i}`));
    dueInCall.mockResolvedValueOnce({ shipments: many, truncated: true });
    liveAmong.mockResolvedValue([]);
    const out = await dueInService.dueIn(COMPANY);
    expect(out.jobs).toHaveLength(500);
    expect(out.truncated).toBe(true);
    expect(dueInCall).toHaveBeenCalledTimes(1);
  });
});
