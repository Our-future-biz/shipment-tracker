import { beforeEach, describe, expect, it, vi } from "vitest";

// The Master Job as the box's one record (Owl Council 2, L7 / W9): what a warehouse container is made
// from, and where the seal recorded at the warehouse's close goes back to.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { findByMczNumber: vi.fn() } }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: { get: vi.fn(), setContainers: vi.fn() } }));

import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobBoxService } from "../../services/masterJobBox.service";
import { APIError } from "../../../../lib/tests/encoreApi.stub";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const USER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";
const MJ = "5b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const H1 = "00000000-0000-4000-8000-0000000000a1";
const H2 = "00000000-0000-4000-8000-0000000000a2";

const detail = {
  masterJob: { id: MJ, mczNumber: "MCZCONSOL00000030", tradeDirection: "Export", freightMode: "Sea Freight", bookingNumber: "BKG-77", masterBolNumber: "MEDU1234567", vessel: "MSC ANNA", voyage: "123E", pod: "Shanghai (CNSHA)", shippingLine: "MSC" },
  containers: [
    { id: "l1", containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [H1] },
    { id: "l2", containerNumber: "TGHU1111110", sealNumber: "OLD1", type: "20' DC", shipmentIds: [H2] },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(masterJobService.get).mockResolvedValue(detail as never);
});

describe("a master job as a warehouse box", () => {
  it("is read by id or by its MCZ number, with its container lines and the houses on each", async () => {
    vi.mocked(masterJobRepository.findByMczNumber).mockResolvedValue({ id: MJ } as never);
    const [box] = await masterJobBoxService.boxes(COMPANY, { mczNumbers: [" MCZCONSOL00000030 "] });
    expect(masterJobRepository.findByMczNumber).toHaveBeenCalledWith("MCZCONSOL00000030", COMPANY);
    expect(box).toEqual({ ...detail.masterJob, containers: detail.containers.map(({ id: _id, ...l }) => l) });
    // One asked by id and by number is answered once; one not found is left out.
    expect(await masterJobBoxService.boxes(COMPANY, { ids: [MJ], mczNumbers: ["MCZCONSOL00000030"] })).toHaveLength(1);
    vi.mocked(masterJobService.get).mockRejectedValue(APIError.notFound("Master job not found"));
    expect(await masterJobBoxService.boxes(COMPANY, { ids: [MJ] })).toEqual([]);
  });
});

describe("the seal sent back", () => {
  it("goes onto the master job's line of that container - and so onto its houses - the other lines as they are", async () => {
    const res = await masterJobBoxService.sealBack(COMPANY, USER, MJ, "mscu 611 902-7", " CZ0084412 ");
    expect(res).toEqual({ mczNumber: "MCZCONSOL00000030", previous: "" });
    expect(masterJobService.setContainers).toHaveBeenCalledWith(
      MJ,
      COMPANY,
      [
        { id: "l1", containerNumber: "MSCU6119027", sealNumber: "CZ0084412", type: "40' HC", shipmentIds: [H1] },
        { id: "l2", containerNumber: "TGHU1111110", sealNumber: "OLD1", type: "20' DC", shipmentIds: [H2] },
      ],
      USER,
    );
  });

  it("writes nothing when the line holds that seal already", async () => {
    expect(await masterJobBoxService.sealBack(COMPANY, USER, MJ, "TGHU1111110", "OLD1")).toEqual({ mczNumber: "MCZCONSOL00000030", previous: "OLD1" });
    expect(masterJobService.setContainers).not.toHaveBeenCalled();
  });

  it("is refused for a container the master job does not list, and without a seal", async () => {
    await expect(masterJobBoxService.sealBack(COMPANY, USER, MJ, "MSKU1234565", "S1")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/has no container MSKU1234565/) });
    await expect(masterJobBoxService.sealBack(COMPANY, USER, MJ, "MSCU6119027", "  ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobBoxService.sealBack(COMPANY, USER, "not-an-id", "MSCU6119027", "S1")).rejects.toMatchObject({ code: "not_found" });
    expect(masterJobService.setContainers).not.toHaveBeenCalled();
  });
});
