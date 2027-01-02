import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The standing of master jobs put together from its reads, run against stand-ins for the repositories.
vi.mock("../../db/db", () => ({ db: {} }));
vi.mock("../../repositories/masterJobState.repository", () => ({ masterJobStateRepository: { houses: vi.fn(), ownContainers: vi.fn(), houseContainers: vi.fn(), sailings: vi.fn() } }));
vi.mock("../../repositories/handOverJobs.repository", () => ({ handOverJobsRepository: { openMasterJobs: vi.fn() } }));
vi.mock("../../repositories/masterJobFiling.repository", () => ({ masterJobFilingRepository: { list: vi.fn() } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { leftBehindOfEach: vi.fn() } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { reviewFactsByShipmentIds: vi.fn() } }));
vi.mock("../../services/companyHolidays", () => ({ companyHolidays: vi.fn() }));

import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { handOverJobsRepository } from "../../repositories/handOverJobs.repository";
import { masterJobFilingRepository } from "../../repositories/masterJobFiling.repository";
import { masterJobStateRepository } from "../../repositories/masterJobState.repository";
import { shipmentAttachmentRepository } from "../../repositories/shipmentAttachment.repository";
import { COCKPIT_MASTER_JOB_LIMIT } from "../../lib/cockpitThresholds";
import type { MasterJobRecord } from "../../schemas/masterJob.schema";
import { companyHolidays } from "../../services/companyHolidays";
import { masterJobStandings, masterJobsForManagers, standingOfNew } from "../../services/masterJobState.service";

const repo = vi.mocked(masterJobStateRepository);
const files = vi.mocked(shipmentAttachmentRepository.reviewFactsByShipmentIds);
const row = (over: Partial<MasterJobRecord>) =>
  ({ id: "m1", loadType: "Consolidation", freightMode: "", tradeDirection: "", masterBolNumber: "B1", masterBolType: "", personInCharge: "eva@firma.cz", ...over }) as MasterJobRecord;
const house = (id: string, over: object = {}) =>
  ({ id, masterJobId: "m1", jobNumber: `CZLCL${id}`, status: "", invoicingStatus: "", tradeDirection: "Import", freightMode: "Sea Freight", department: "", estimatedArrival: "2026-12-31", actualArrival: null, actualDeliveryDate: null, warehouseReceivedDate: null, mrn: "", customsDeadline: "", customsProcedure: "", vgm: "", ams: "", isf: "", ...over }) as never;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-30T10:00:00Z") });
  for (const read of Object.values(repo)) if (vi.isMockFunction(read)) read.mockResolvedValue([]);
  files.mockResolvedValue([]);
  vi.mocked(masterJobFilingRepository.list).mockResolvedValue([]);
  vi.mocked(coLoadingSailingRepository.leftBehindOfEach).mockResolvedValue(new Map());
  vi.mocked(companyHolidays).mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the standing of master jobs", () => {
  it("reads nothing for none, names the ones asked about, and the whole company's at once", async () => {
    expect(await masterJobStandings([], "co")).toEqual(new Map());
    expect(repo.houses).not.toHaveBeenCalled();
    await masterJobStandings([row({})], "co");
    expect(repo.houses).toHaveBeenLastCalledWith("co", ["m1"]);
    await masterJobStandings([row({})], "co", { everyOne: true });
    expect(repo.sailings).toHaveBeenLastCalledWith("co", undefined);
  });

  it("goes by its shipments' mode and direction while it has none, and reads the files of those asked about only", async () => {
    repo.houses.mockResolvedValue([house("1"), house("2", { estimatedArrival: "2027-03-01" })]);
    const got = (await masterJobStandings([row({ estimatedArrival: "2026-12-31" })], "co")).get("m1")!;
    expect(files).toHaveBeenCalledWith(["1"], "co");
    expect(got.marks.map((m) => m.text)).toEqual(["ETA tomorrow · no container number", "ETA tomorrow · 1 of 2 without customs paperwork"]);
    expect(got.houseNumbers).toEqual(["CZLCL1", "CZLCL2"]);
  });

  it("takes a Full Load's containers from its shipments that go, and finds it by every number", async () => {
    repo.houses.mockResolvedValue([house("1"), house("2", { status: "Cancelled Shipment" })]);
    repo.houseContainers.mockResolvedValue([
      { masterJobId: "m1", shipmentId: "1", containerNumber: "TESU2061527" },
      { masterJobId: "m1", shipmentId: "2", containerNumber: "" },
    ]);
    const missing = async (loadType: string) => (await masterJobStandings([row({ loadType, estimatedArrival: "2026-12-31" })], "co")).get("m1")!;
    const full = await missing("Full Load");
    expect(full.containerNumbers).toEqual(["TESU2061527"]);
    expect(full.marks.some((m) => m.key === "no_container")).toBe(false);
    // One that goes and has none typed in yet stands for a missing number.
    repo.houses.mockResolvedValue([house("1"), house("3")]);
    expect((await missing("Full Load")).marks.some((m) => m.key === "no_container")).toBe(true);
    // With no Load Type of its own it goes by its shipments', until it has containers itself.
    repo.houses.mockResolvedValue([house("1", { loadType: "Full Load" }), house("2", { status: "Cancelled Shipment", loadType: "Full Load" })]);
    expect((await missing("")).marks.some((m) => m.key === "no_container")).toBe(false);
    repo.ownContainers.mockResolvedValue([{ masterJobId: "m1", containerNumber: "" }]);
    expect((await missing("")).marks.some((m) => m.key === "no_container")).toBe(true);
    repo.ownContainers.mockResolvedValue([]);
    // A consolidation's box is on the master job itself.
    expect((await missing("Consolidation")).marks.some((m) => m.key === "no_container")).toBe(true);
  });

  it("names its sailing, and gives each master job its own", async () => {
    repo.sailings.mockResolvedValue([{ masterJobId: "m2", id: "s1", serviceId: "v1", name: "MSC Anna 445W" }]);
    repo.houses.mockResolvedValue([house("1", { actualDeliveryDate: "2026-12-29" })]);
    const all = await masterJobStandings([row({}), row({ id: "m2" })], "co", { everyOne: true });
    expect(all.get("m1")).toMatchObject({ sailing: null, state: { stage: "delivered", reached: 1, of: 1 } });
    expect(all.get("m2")).toMatchObject({ sailing: { id: "s1", serviceId: "v1", name: "MSC Anna 445W" }, state: { stage: "booked", reached: 0, of: 0 }, houseNumbers: [] });
  });

  it("gives Shipments → Managers each as it goes, with how many marks it has", async () => {
    vi.mocked(handOverJobsRepository.openMasterJobs).mockResolvedValue([row({ mczNumber: "MCZ1", personInCharge: "" }), row({ id: "m2", mczNumber: "MCZ2" })]);
    repo.houses.mockResolvedValue([house("1", { masterJobId: "m1" })]);
    const got = await masterJobsForManagers("co", (read) => read());
    expect(got.capped).toBe(false);
    expect(got.masterJobs.map((m) => [m.number, m.freightMode, m.tradeDirection, m.marks > 0])).toEqual([["MCZ1", "Sea Freight", "Import", true], ["MCZ2", "", "", false]]);
  });

  // Checked on 30 Dec 2026: one waiting for another box kept its first one from ever being Done.
  it("leaves out a shipment left behind: neither its state nor its marks wait for it", async () => {
    vi.mocked(coLoadingSailingRepository.leftBehindOfEach).mockResolvedValue(new Map([["m1", new Set(["2"])]]));
    repo.houses.mockResolvedValue([house("1", { invoicingStatus: "Invoiced" }), house("2")]);
    vi.mocked(handOverJobsRepository.openMasterJobs).mockResolvedValue([row({ personInCharge: "" }), row({ id: "m2" })]);
    const got = (await masterJobStandings([row({ estimatedArrival: "2026-12-31" })], "co")).get("m1")!;
    expect(got).toMatchObject({ state: { stage: "done", of: 1 }, marks: [], houseNumbers: ["CZLCL1", "CZLCL2"] });
    expect(files).toHaveBeenCalledWith([], "co");
    expect((await masterJobsForManagers("co", (read) => read())).masterJobs.map((m) => m.id)).toEqual(["m2"]);
    // Not invoiced yet, it is told apart for the managers' rows. Left by all, it goes by its own dates.
    repo.houses.mockResolvedValue([house("1", { actualDeliveryDate: "2026-12-29" }), house("2")]);
    expect((await masterJobsForManagers("co", (read) => read())).masterJobs[0]).toMatchObject({ id: "m1", leftBehind: new Set(["2"]) });
    repo.houses.mockResolvedValue([house("2")]);
    expect((await masterJobStandings([row({})], "co")).get("m1")!.state).toEqual({ stage: "booked", reached: 0, of: 0 });
  });

  it("reads the newest for the managers' page, and says when there are more", async () => {
    const many = Array.from({ length: COCKPIT_MASTER_JOB_LIMIT + 1 }, (_, i) => row({ id: `m${i}` }));
    vi.mocked(handOverJobsRepository.openMasterJobs).mockResolvedValue(many);
    const got = await masterJobsForManagers("co", (read) => read());
    expect(handOverJobsRepository.openMasterJobs).toHaveBeenLastCalledWith("co", COCKPIT_MASTER_JOB_LIMIT + 1);
    expect([got.capped, got.masterJobs.length, got.masterJobs[0]!.id]).toEqual([true, COCKPIT_MASTER_JOB_LIMIT, "m1"]);
  });

  it("knows a new one without a read", () => {
    expect(standingOfNew(row({ personInCharge: "" }))).toMatchObject({ state: { stage: "booked", reached: 0, of: 0 }, marks: [{ key: "nobody" }], sailing: null });
    expect(repo.houses).not.toHaveBeenCalled();
  });
});
