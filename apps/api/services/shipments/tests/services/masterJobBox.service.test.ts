import { beforeEach, describe, expect, it, vi } from "vitest";

// The Master Job as the box's one record (Owl Council 2, L7 / W9): what a warehouse container is made
// from, and where the seal recorded at the warehouse's close goes back to.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { findByMczNumber: vi.fn(), getByIdForCompany: vi.fn() } }));
vi.mock("../../repositories/masterJobBox.repository", () => ({ masterJobBoxRepository: { facts: vi.fn() } }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: { get: vi.fn(), setContainerSeal: vi.fn(), clearContainerSeal: vi.fn() } }));

import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobBoxRepository, type MasterJobBoxFacts } from "../../repositories/masterJobBox.repository";
import { masterJobService } from "../../services/masterJob.service";
import { masterJobBoxService } from "../../services/masterJobBox.service";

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
  vi.mocked(masterJobRepository.getByIdForCompany).mockResolvedValue(detail.masterJob as never);
});

describe("a master job as a warehouse box", () => {
  const MJ2 = "5b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c03";
  const H3 = "00000000-0000-4000-8000-0000000000a3";
  const GONE = "00000000-0000-4000-8000-0000000000ff";
  const facts = (): MasterJobBoxFacts => ({
    masterJobs: [
      { ...detail.masterJob, loadType: "Consolidation" },
      { ...detail.masterJob, id: MJ2, mczNumber: "MCZFL00000031", loadType: "Full Load", freightMode: "", pod: "Hamburg (DEHAM)" },
    ],
    // The second line names a house that has left the master job since: it is not shown on it.
    lines: [
      { masterJobId: MJ, containerNumber: "MSCU6119027", sealNumber: "", type: "40' HC", shipmentIds: [H1] },
      { masterJobId: MJ, containerNumber: "TGHU1111110", sealNumber: "OLD1", type: "20' DC", shipmentIds: [H2, GONE] },
    ],
    houses: [
      { id: H1, masterJobId: MJ, jobNumber: "CZLCL00000001", freightMode: "Sea Freight", status: "active" },
      { id: H2, masterJobId: MJ, jobNumber: "CZLCL00000002", freightMode: "Sea Freight", status: CANCELLED_STATUS },
      { id: H3, masterJobId: MJ2, jobNumber: "CZFCL00000003", freightMode: "Sea Freight", status: "active" },
    ],
    // A Full Load's lines come from its houses' containers.
    houseContainers: [{ shipmentId: H3, containerNumber: "mscu 765 432-1", sealNumber: "S9", type: "40' HC" }],
  });

  it("is read by id or by its MCZ number, with its container lines and the houses on each", async () => {
    vi.mocked(masterJobBoxRepository.facts).mockResolvedValue(facts());
    vi.mocked(masterJobRepository.findByMczNumber).mockResolvedValue({ id: MJ } as never);
    const [box] = await masterJobBoxService.boxes(COMPANY, { mczNumbers: [" MCZCONSOL00000030 "] });
    expect(masterJobRepository.findByMczNumber).toHaveBeenCalledWith("MCZCONSOL00000030", COMPANY);
    expect(box).toEqual({ ...detail.masterJob, containers: detail.containers.map(({ id: _id, ...l }) => l), houses: [
      { shipmentId: H1, jobNumber: "CZLCL00000001", cancelled: false },
      { shipmentId: H2, jobNumber: "CZLCL00000002", cancelled: true },
    ] });
    // One asked by id and by number is answered once; one not found is left out.
    expect(await masterJobBoxService.boxes(COMPANY, { ids: [MJ], mczNumbers: ["MCZCONSOL00000030"] })).toHaveLength(1);
    vi.mocked(masterJobBoxRepository.facts).mockResolvedValue({ masterJobs: [], lines: [], houses: [], houseContainers: [] });
    expect(await masterJobBoxService.boxes(COMPANY, { ids: [MJ] })).toEqual([]);
  });

  // Review of fix step 4: the warehouse's Containers tab read a full master job detail per box, one after another.
  it("reads many master jobs in one read, a Full Load's lines from its houses' containers", async () => {
    vi.mocked(masterJobBoxRepository.facts).mockResolvedValue(facts());
    const boxes = await masterJobBoxService.boxes(COMPANY, { ids: [MJ2, MJ, "not-an-id"] });
    expect(masterJobBoxRepository.facts).toHaveBeenCalledTimes(1);
    expect(masterJobBoxRepository.facts).toHaveBeenCalledWith(COMPANY, [MJ2, MJ]);
    expect(masterJobService.get).not.toHaveBeenCalled();
    expect(boxes.map((b) => b.id)).toEqual([MJ2, MJ]);
    expect(boxes[0]).toMatchObject({ mczNumber: "MCZFL00000031", freightMode: "", containers: [{ containerNumber: "MSCU7654321", sealNumber: "S9", type: "40' HC", shipmentIds: [H3] }] });
  });
});

describe("the seal sent back", () => {
  const HOUSE = "00000000-0000-4000-8000-0000000000a9";

  it("goes onto the master job's line of that container alone, whatever else is saved meanwhile", async () => {
    vi.mocked(masterJobService.setContainerSeal).mockResolvedValue({ previous: "", onShipments: [{ shipmentId: HOUSE, seal: "OWN" }] });
    const res = await masterJobBoxService.sealBack(COMPANY, USER, MJ, "mscu 611 902-7", " CZ0084412 ");
    expect(res).toEqual({ mczNumber: "MCZCONSOL00000030", previous: "", onShipments: [{ shipmentId: HOUSE, seal: "OWN" }] });
    expect(masterJobService.setContainerSeal).toHaveBeenCalledWith(MJ, COMPANY, "MSCU6119027", "CZ0084412", USER);
  });

  it("is refused for a container the master job does not list, and without a seal", async () => {
    vi.mocked(masterJobService.setContainerSeal).mockResolvedValue(null);
    await expect(masterJobBoxService.sealBack(COMPANY, USER, MJ, "MSKU1234565", "S1")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/has no container MSKU1234565/) });
    vi.mocked(masterJobService.setContainerSeal).mockClear();
    await expect(masterJobBoxService.sealBack(COMPANY, USER, MJ, "MSCU6119027", "  ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobBoxService.sealBack(COMPANY, USER, "not-an-id", "MSCU6119027", "S1")).rejects.toMatchObject({ code: "not_found" });
    expect(masterJobService.setContainerSeal).not.toHaveBeenCalled();
  });

  it("comes off again when the close is voided, answering what the line held", async () => {
    vi.mocked(masterJobService.clearContainerSeal).mockResolvedValueOnce({ previous: "CZ0084412", onShipments: [{ shipmentId: HOUSE, seal: "OWN" }] }).mockResolvedValueOnce({ previous: "", onShipments: [] });
    const back = { seal: "OFFICE", onShipments: [{ shipmentId: HOUSE, seal: "OWN" }] };
    expect(await masterJobBoxService.sealOff(COMPANY, USER, MJ, "mscu 611 902-7", " CZ0084412 ", back)).toEqual({ mczNumber: "MCZCONSOL00000030", previous: "CZ0084412", onShipments: [{ shipmentId: HOUSE, seal: "OWN" }] });
    expect(masterJobService.clearContainerSeal).toHaveBeenCalledWith(MJ, COMPANY, "MSCU6119027", "CZ0084412", USER, back);
    // Asked again: nothing to take off, and no refusal.
    expect(await masterJobBoxService.sealOff(COMPANY, USER, MJ, "MSCU6119027", "CZ0084412")).toEqual({ mczNumber: "MCZCONSOL00000030", previous: "", onShipments: [] });
    vi.mocked(masterJobRepository.getByIdForCompany).mockResolvedValue(null as never);
    await expect(masterJobBoxService.sealOff(COMPANY, USER, MJ, "MSCU6119027", "CZ0084412")).rejects.toMatchObject({ code: "not_found" });
  });
});
