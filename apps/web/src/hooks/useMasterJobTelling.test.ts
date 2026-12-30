import { beforeEach, describe, expect, it, vi } from "vitest";

const shipments = vi.hoisted(() => ({ masterJobScheduleSave: vi.fn(), masterJobGet: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), api: { shipments } }));

import { APIError, ErrCode } from "@/lib/api";
import { saveSchedule } from "./useMasterJobTelling";

const lost = new TypeError("Failed to fetch");
const changed = new APIError(409, { code: ErrCode.Aborted, message: "changed meanwhile" });
const save = { masterJobId: "m1", fields: { vessel: "MSC BELLA", estimatedDeparture: "2027-01-09" }, expected: {}, reason: "Port strike", rolled: true };
const now = (vessel: string) => ({ masterJob: { vessel, estimatedDeparture: "2027-01-09" }, shipments: [{ status: "" }, { status: "Cancelled Shipment" }, { status: "", leftBehind: true }] });

beforeEach(() => vi.resetAllMocks());

// Checked on 30 Dec 2026: with the answer lost the second Save was refused, and the other master jobs on the vessel were left out.
describe("a new schedule whose answer was lost", () => {
  it("counts as saved when the master job has it, with the shipments it was rolled on", async () => {
    shipments.masterJobScheduleSave.mockRejectedValue(lost);
    shipments.masterJobGet.mockResolvedValue(now("MSC BELLA"));
    await expect(saveSchedule(save, new Set())).resolves.toEqual({ changed: true, rolled: 1 });
  });

  it("counts as saved on the next try too, when nothing could be read at first", async () => {
    const unclear = new Set<string>();
    shipments.masterJobScheduleSave.mockRejectedValueOnce(lost).mockRejectedValue(changed);
    shipments.masterJobGet.mockRejectedValueOnce(lost).mockResolvedValue(now("MSC BELLA"));
    await expect(saveSchedule(save, unclear)).rejects.toBe(lost);
    await expect(saveSchedule(save, unclear)).resolves.toMatchObject({ changed: true });
  });

  it("fails when it is not there, and a refusal that was answered is one, looked up by nobody", async () => {
    shipments.masterJobScheduleSave.mockRejectedValueOnce(lost).mockRejectedValue(changed);
    shipments.masterJobGet.mockResolvedValue(now("MSC ANNA"));
    await expect(saveSchedule(save, new Set())).rejects.toBe(lost);
    shipments.masterJobGet.mockClear();
    await expect(saveSchedule(save, new Set())).rejects.toBe(changed);
    expect(shipments.masterJobGet).not.toHaveBeenCalled();
  });
});
