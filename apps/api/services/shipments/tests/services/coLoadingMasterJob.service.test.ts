import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), boxShipments: vi.fn(), setMasterJobJudged: vi.fn(), sailingOfMasterJob: vi.fn(), clearMasterJob: vi.fn() }));
const masterJobs = vi.hoisted(() => ({ getByIdForCompany: vi.fn(), findByMczNumber: vi.fn(), mczNumbersByIds: vi.fn(), deleteEmpty: vi.fn() }));
const masterJobService = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn(), update: vi.fn(), linkShipments: vi.fn(), detachShipment: vi.fn() }));
const services = vi.hoisted(() => ({ requireOpen: vi.fn(), get: vi.fn() }));
const shipments = vi.hoisted(() => ({ requireDetailsEditor: vi.fn(), update: vi.fn() }));
const shipmentRows = vi.hoisted(() => ({ findByMasterJobId: vi.fn(), getByIdForCompany: vi.fn() }));
const cargoLines = vi.hoisted(() => ({ containers: vi.fn(), items: vi.fn(), dimensions: vi.fn() }));
const logged = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: logged }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana Nová" }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: masterJobs }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipmentRows }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: { listByShipmentIds: cargoLines.containers } }));
vi.mock("../../repositories/cargoItem.repository", () => ({ cargoItemRepository: { listByShipmentIds: cargoLines.items } }));
vi.mock("../../repositories/cargoDimension.repository", () => ({ cargoDimensionRepository: { listByShipmentIds: cargoLines.dimensions } }));
// What the warehouse says of the Master Job's export boxes (Test Council S5-Q4 (b)): nothing, unless a test says so.
const warehouse = vi.hoisted(() => ({ vgm: vi.fn(), hub: vi.fn() }));
vi.mock("../../services/coLoadingWarehouseFacts", () => ({ warehouseVgmOf: warehouse.vgm, hubBoxesOf: warehouse.hub }));

import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { coLoadingMasterJobService as service } from "../../services/coLoadingMasterJob.service";

// A sailing's Master Job (Council Outlay 14, C2) against stand-ins for the database and the Master
// Job's own code: what is refused before anything is made or written, the one Master Job per
// sailing - judged under the sailing's lock - and the one sailing per Master Job.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SAILING = "22222222-2222-4222-8222-222222222222";
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const sailing = (more = {}) => ({ id: SAILING, serviceId: "svc", vessel: "MSC Anna", voyage: "445W", departureDate: "2026-12-05", cutoffDate: "2026-12-01", masterJobId: null as string | null, ...more });
const cargo = (id: string, jobNumber: string, masterJobId: string | null = null, more = {}) => ({ id, jobNumber, customer: "Alfa", status: "Booked [IMP]", masterJobId, freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Import", loadState: "", ...more });
const made = { id: "mj-new", mczNumber: "MCZLCL00000012", vessel: "", voyage: "", estimatedDeparture: null, closingDate: null };
const detail = { masterJob: { id: "mj-new", mczNumber: "MCZLCL00000012", masterBolNumber: "", vessel: "MSC Anna", voyage: "445W" }, containers: [], shipments: [] };

// The repository holds the sailing's lock, hands the judge the sailing as it is then, and sets what `masterJob` gives.
const underLock = (now = sailing()) =>
  repo.setMasterJobJudged.mockImplementation(async (_id: string, _company: string, _by: unknown, judge: (row: unknown) => Promise<void>, masterJob: (tx: unknown) => Promise<unknown>) => {
    await judge(now);
    return masterJob(TX);
  });
/** The transaction the repository sets the sailing's Master Job in. */
const TX = { name: "the sailing's transaction" };

beforeEach(() => {
  vi.clearAllMocks();
  // An import service with no transit days, unless a test says otherwise; the warehouse shows nothing.
  services.get.mockResolvedValue({ id: "svc", mode: "sea_lcl", direction: "import", transitDays: null, hubDays: null });
  warehouse.vgm.mockResolvedValue({ shown: false, boxes: [] });
  repo.get.mockResolvedValue(sailing());
  repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL1"), cargo(B, "CZLCL2")]);
  repo.sailingOfMasterJob.mockResolvedValue(null);
  services.requireOpen.mockResolvedValue({ id: "svc" });
  shipments.requireDetailsEditor.mockResolvedValue(undefined);
  masterJobs.getByIdForCompany.mockResolvedValue(null);
  masterJobs.deleteEmpty.mockResolvedValue({ deleted: true });
  masterJobService.detachShipment.mockResolvedValue(undefined);
  masterJobService.linkShipments.mockResolvedValue(undefined);
  masterJobService.update.mockResolvedValue(undefined);
  shipmentRows.findByMasterJobId.mockResolvedValue([]);
  shipmentRows.getByIdForCompany.mockResolvedValue(null);
  shipments.update.mockResolvedValue(undefined);
  cargoLines.containers.mockResolvedValue([]);
  cargoLines.items.mockResolvedValue([]);
  cargoLines.dimensions.mockResolvedValue([]);
  masterJobService.create.mockResolvedValue(made);
  masterJobService.get.mockResolvedValue(detail);
  underLock();
});

describe("\"Create master job\" from a sailing", () => {
  it("makes it under the sailing's lock with the ticked shipments, gives it the sailing's facts and links them by its own rules", async () => {
    await service.create(SAILING, [A, B, A], USER);
    expect(repo.setMasterJobJudged).toHaveBeenCalledWith(SAILING, COMPANY, { id: "u-user", name: "Jana Nová" }, expect.any(Function), expect.any(Function));
    // Made in the transaction that gives it to the sailing: both are kept, or neither.
    expect(masterJobService.create).toHaveBeenCalledWith(COMPANY, "u-user", [A, B], {}, {}, TX);
    expect(masterJobService.update).toHaveBeenCalledWith("mj-new", COMPANY, { vessel: "MSC Anna", voyage: "445W", estimatedDeparture: "2026-12-05" }, "u-user");
    expect(masterJobService.linkShipments).toHaveBeenCalledWith("mj-new", COMPANY, [A, B], "u-user");
  });

  it("is refused while the sailing's Master Job is still there; one deleted since leaves it with none", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    masterJobs.getByIdForCompany.mockResolvedValue({ id: "mj-1" });
    await expect(service.create(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition", message: "This sailing has a Master Job already: unlink it first." });
    expect(masterJobService.create).not.toHaveBeenCalled();
    masterJobs.getByIdForCompany.mockResolvedValue(null);
    await service.create(SAILING, [A], USER);
    expect(masterJobService.create).toHaveBeenCalledTimes(1);
  });

  it("makes none when another create gave the sailing one while this one waited for its lock: no Master Job is left orphaned", async () => {
    underLock(sailing({ masterJobId: "mj-first" }));
    masterJobs.getByIdForCompany.mockImplementation(async (id: string) => (id === "mj-first" ? { id } : null));
    await expect(service.create(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobService.create).not.toHaveBeenCalled();
    expect(masterJobService.linkShipments).not.toHaveBeenCalled();
  });

  it("checks who may change each shipment's details before anything is made: one refusal makes nothing, and names every one refused", async () => {
    shipments.requireDetailsEditor.mockImplementation(async (id: string) => {
      if (id === B) throw APIError.permissionDenied("Only its Person in Charge changes CZLCL2's details.");
    });
    await expect(service.create(SAILING, [A, B], USER)).rejects.toMatchObject({ code: "permission_denied", message: "Only the user in Handled By or Holiday Cover, or a manager, can change CZLCL2. Nothing was put on the Master Job: untick it to go on with the others." });
    expect(shipments.requireDetailsEditor).toHaveBeenCalledWith(A, USER);
    expect(repo.setMasterJobJudged).not.toHaveBeenCalled();
    expect(masterJobService.create).not.toHaveBeenCalled();
  });

  it("refuses a shipment in another Master Job, and one no longer on the sailing", async () => {
    repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL1", "mj-other")]);
    await expect(service.create(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition", message: "CZLCL1 is in another Master Job: take it off that one first." });
    await expect(service.create(SAILING, [B], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobService.create).not.toHaveBeenCalled();
  });

  it("refuses shipments that cannot be on one Master Job before anything is made", async () => {
    repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL1"), cargo(B, "CZLCL2", null, { loadType: "Full Load" })]);
    await expect(service.create(SAILING, [A, B], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobService.create).not.toHaveBeenCalled();
  });

  it("refuses a shipment that is no longer of the sailing's kind, alone too: Link would refuse the Master Job made of it (fault 69)", async () => {
    repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL1", null, { loadType: "Full Load" })]);
    const refused = { code: "failed_precondition", message: expect.stringContaining("CZLCL1 is Full Load: only Sea LCL import shipments") };
    await expect(service.create(SAILING, [A], USER)).rejects.toMatchObject(refused);
    expect(repo.setMasterJobJudged).not.toHaveBeenCalled();
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    masterJobs.getByIdForCompany.mockResolvedValue({ id: "mj-1", mczNumber: "MCZ00000001" });
    await expect(service.putOn(SAILING, [A], USER)).rejects.toMatchObject(refused);
    expect(masterJobService.linkShipments).not.toHaveBeenCalled();
  });

  it("takes the Master Job back when its shipments cannot be linked, so the next try starts anew", async () => {
    masterJobService.linkShipments.mockRejectedValue(APIError.failedPrecondition("CZLCL2 cannot be linked"));
    shipmentRows.findByMasterJobId.mockResolvedValue([{ id: A }]);
    await expect(service.create(SAILING, [A, B], USER)).rejects.toMatchObject({ message: "CZLCL2 cannot be linked" });
    expect(masterJobService.detachShipment).toHaveBeenCalledWith(A, COMPANY, "u-user");
    expect(masterJobs.deleteEmpty).toHaveBeenCalledWith("mj-new", COMPANY, { id: "u-user", name: "Jana Nová" });
  });

  it("says the Master Job was made when it could not be taken back", async () => {
    masterJobService.linkShipments.mockRejectedValue(APIError.failedPrecondition("CZLCL2 cannot be linked."));
    masterJobs.deleteEmpty.mockResolvedValue({ deleted: false });
    await expect(service.create(SAILING, [A, B], USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZLCL2 cannot be linked. The Master Job MCZLCL00000012 was made and is on the sailing now: put the shipments on it there, or unlink it and delete it.",
    });
  });

  it("puts a Short-shipped shipment on only once confirmed, and gives it no say in what the Master Job starts with", async () => {
    repo.boxShipments.mockResolvedValue([cargo(A, "CZLCL1"), cargo(B, "CZLCL2", null, { loadState: "short_shipped" })]);
    await expect(service.create(SAILING, [A, B], USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("CZLCL2 is marked Short-shipped") });
    expect(masterJobService.create).not.toHaveBeenCalled();
    await service.create(SAILING, [A, B], USER, true);
    // It has no say in what the Master Job starts with.
    expect(masterJobService.create).toHaveBeenCalledWith(COMPANY, "u-user", [A], {}, {}, TX);
    expect(masterJobService.linkShipments).toHaveBeenCalledWith("mj-new", COMPANY, [A, B], "u-user");
  });

  it("is refused on a closed service: nothing is made", async () => {
    services.requireOpen.mockRejectedValue(Object.assign(new Error("closed"), { code: "failed_precondition" }));
    await expect(service.create(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.link(SAILING, "MCZLCL00000012", USER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.unlink(SAILING, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.putOn(SAILING, [A], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobService.create).not.toHaveBeenCalled();
    expect(repo.setMasterJobJudged).not.toHaveBeenCalled();
    expect(repo.clearMasterJob).not.toHaveBeenCalled();
    expect(masterJobService.linkShipments).not.toHaveBeenCalled();
  });
});

describe("linking an existing Master Job to a sailing", () => {
  const found = { id: "mj-7", mczNumber: "MCZLCL00000007" };
  beforeEach(() => masterJobs.findByMczNumber.mockResolvedValue(found));

  it("links it by its number, read in capitals", async () => {
    await service.link(SAILING, " mczlcl00000007 ", USER);
    expect(masterJobs.findByMczNumber).toHaveBeenCalledWith("MCZLCL00000007", COMPANY);
    expect(repo.setMasterJobJudged).toHaveBeenCalledTimes(1);
    expect(masterJobService.create).not.toHaveBeenCalled();
  });

  it("asks for the number when only spaces were sent, and looks for none", async () => {
    await expect(service.link(SAILING, "   ", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "Give the MCZ number of the Master Job to link." });
    expect(masterJobs.findByMczNumber).not.toHaveBeenCalled();
  });

  it("refuses one that is the Master Job of another sailing, naming it", async () => {
    repo.sailingOfMasterJob.mockResolvedValue(sailing({ id: "other", vessel: "WEEK 52", voyage: "" }));
    await expect(service.link(SAILING, "MCZLCL00000007", USER)).rejects.toMatchObject({ code: "failed_precondition", message: "MCZLCL00000007 is the Master Job of sailing WEEK 52 already." });
    expect(repo.setMasterJobJudged).not.toHaveBeenCalled();
  });

  it("refuses one of another kind: by air, a full load, the opposite direction - by its shipments when it says nothing itself", async () => {
    for (const odd of [{ freightMode: "Air Freight" }, { loadType: "Full Load" }, { tradeDirection: "Export" }]) {
      masterJobs.findByMczNumber.mockResolvedValue({ ...found, ...odd });
      await expect(service.link(SAILING, "MCZLCL00000007", USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("only Sea LCL import Master Jobs can be linked to this sailing.") });
    }
    masterJobs.findByMczNumber.mockResolvedValue(found);
    shipmentRows.findByMasterJobId.mockResolvedValue([cargo(A, "CZLCL9", "mj-7", { tradeDirection: "Export" })]);
    await expect(service.link(SAILING, "MCZLCL00000007", USER)).rejects.toMatchObject({ message: expect.stringContaining("holds CZLCL9, which is Export") });
    expect(shipmentRows.findByMasterJobId).toHaveBeenCalledWith("mj-7", COMPANY);
    expect(repo.setMasterJobJudged).not.toHaveBeenCalled();
  });

  it("refuses one another sailing took at the same moment, in a sentence: the database keeps one sailing per Master Job", async () => {
    repo.setMasterJobJudged.mockRejectedValue(Object.assign(new Error("duplicate key"), { cause: { code: "23505", constraint: "co_loading_sailing_one_master_job" } }));
    await expect(service.link(SAILING, "MCZLCL00000007", USER)).rejects.toMatchObject({ code: "failed_precondition", message: "MCZLCL00000007 was made the Master Job of another sailing meanwhile: nothing was linked." });
  });

  it("does not find a number the company has no Master Job of, nor a sailing gone by the time it is locked", async () => {
    masterJobs.findByMczNumber.mockResolvedValue(null);
    await expect(service.link(SAILING, "MCZLCL99", USER)).rejects.toMatchObject({ code: "not_found" });
    masterJobs.findByMczNumber.mockResolvedValue(found);
    repo.setMasterJobJudged.mockResolvedValue(null);
    await expect(service.link(SAILING, "MCZLCL00000007", USER)).rejects.toMatchObject({ code: "not_found" });
  });
});

// Test run MJ31, fault 68: a card open since before a colleague swapped the Master Job acted on the new one and named the old.
describe("a sailing's Master Job swapped by a colleague meanwhile", () => {
  const other = { code: "aborted", message: "The Master Job of this sailing is MCZLCL00000002 now, no longer the one shown here. Nothing was changed: look at it again." };
  beforeEach(() => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-2" }));
    repo.clearMasterJob.mockResolvedValue(true);
    masterJobs.mczNumbersByIds.mockResolvedValue(new Map([["mj-2", "MCZLCL00000002"]]));
    masterJobs.getByIdForCompany.mockResolvedValue({ id: "mj-2", mczNumber: "MCZLCL00000002" });
  });

  it("is not unlinked, and takes no shipment, for a card that shows the old one", async () => {
    await expect(service.unlink(SAILING, USER, "mj-1")).rejects.toMatchObject(other);
    await expect(service.putOn(SAILING, [A], USER, false, "mj-1")).rejects.toMatchObject(other);
    expect(repo.clearMasterJob).not.toHaveBeenCalled();
    expect(masterJobService.linkShipments).not.toHaveBeenCalled();
  });

  it("says so when it was unlinked already", async () => {
    repo.get.mockResolvedValue(sailing());
    await expect(service.unlink(SAILING, USER, "mj-1")).rejects.toThrow("already unlinked");
  });

  it("is, for the one shown - and for an older page that names none", async () => {
    for (const seen of ["mj-2", undefined]) {
      await service.unlink(SAILING, USER, seen);
      await service.putOn(SAILING, [A], USER, false, seen);
    }
    expect(repo.clearMasterJob).toHaveBeenCalledTimes(2);
    expect(repo.clearMasterJob).toHaveBeenCalledWith(SAILING, COMPANY, "MCZLCL00000002", { id: "u-user", name: "Jana Nová" }, "mj-2");
    expect(masterJobService.linkShipments).toHaveBeenCalledTimes(2);
  });

  it("is refused too when it is swapped while the unlink waits for the sailing's lock", async () => {
    repo.clearMasterJob.mockResolvedValue(false);
    await expect(service.unlink(SAILING, USER, "mj-2")).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("Nothing was unlinked") });
  });
});

describe("the sailing's vessel and dates on its Master Job, after the question", () => {
  const onSailing = { id: "mj-1", mczNumber: "MCZLCL00000001", vessel: "MSC Old", voyage: "445W", estimatedDeparture: "2026-12-05", closingDate: "2026-12-01", actualDeparture: null };
  const change = { field: "vessel", label: "Vessel", old: "MSC Old", next: "MSC Anna" };
  beforeEach(() => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    masterJobs.getByIdForCompany.mockResolvedValue(onSailing);
  });

  it("are written by the Master Job's own save, with who asks and what was seen", async () => {
    await service.copyFacts(SAILING, [change], USER);
    expect(masterJobService.update).toHaveBeenCalledWith("mj-1", COMPANY, { vessel: "MSC Anna" }, "u-user", { userID: "u-user", role: "user" }, { expected: { vessel: "MSC Old" } });
  });

  it("are refused when something changed since they were shown, or on a closed service: nothing is saved", async () => {
    await expect(service.copyFacts(SAILING, [{ ...change, old: "MSC Older" }], USER)).rejects.toMatchObject({ code: "aborted" });
    await expect(service.copyFacts(SAILING, [], USER)).rejects.toMatchObject({ code: "aborted" });
    services.requireOpen.mockRejectedValue(APIError.failedPrecondition("closed"));
    await expect(service.copyFacts(SAILING, [change], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobService.update).not.toHaveBeenCalled();
  });
});

describe("a sailing's Master Job, read", () => {
  it("counts no cancelled shipment, and says what of a split one is in each container", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    const box = (containerNumber: string, shipmentIds: string[]) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds });
    masterJobService.get.mockResolvedValue({
      ...detail,
      containers: [box("MSCU 111111-1", [A, B]), box("MSCU2222222", [A])],
      shipments: [{ id: A, jobNumber: "CZLCL1", status: "Booked [IMP]" }, { id: B, jobNumber: "CZLCL2", status: "Cancelled Shipment" }],
    });
    cargoLines.containers.mockResolvedValue([
      { id: "c1", shipmentId: A, containerNumber: "MSCU1111111", packages: "4", grossWeight: "900", volume: "3" },
      { id: "c2", shipmentId: A, containerNumber: "MSCU2222222", packages: "6", grossWeight: "1100", volume: "5" },
    ]);
    const read = await service.get(SAILING, COMPANY);
    expect(cargoLines.containers).toHaveBeenCalledWith([A], COMPANY);
    expect(read.masterJob!.shipmentCount).toBe(1);
    expect(read.masterJob!.containers.map((c) => c.parts)).toEqual([[{ shipmentId: A, colli: 4, weightKg: 900, volumeCbm: 3 }], [{ shipmentId: A, colli: 6, weightKg: 1100, volumeCbm: 5 }]]);
  });

  it("says which container a split shipment's dangerous goods are in only while every dangerous line is named and in one of them", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    const box = (containerNumber: string) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds: [A] });
    masterJobService.get.mockResolvedValue({ ...detail, containers: [box("MSCU1111111"), box("MSCU2222222")], shipments: [{ id: A, jobNumber: "CZLCL1", status: "Booked [IMP]" }] });
    const row = (id: string, containerNumber: string) => ({ id, shipmentId: A, containerNumber, packages: "1", grossWeight: "100", volume: "1" });
    cargoLines.containers.mockResolvedValue([row("c1", "MSCU1111111"), row("c2", "MSCU2222222"), row("c3", "")]);
    const line = (containerId: string | null, adr: object = {}) => ({ shipmentId: A, containerId, pieces: 1, weightPerPcKg: "100", volumePerPcM3: "1", adrUn: null, adrClass: null, adrPackingGroup: null, adrLimitedQuantity: false, ...adr });
    const goodsOf = async (...lines: object[]) => {
      cargoLines.dimensions.mockResolvedValueOnce(lines);
      return (await service.get(SAILING, COMPANY)).masterJob!.containers.map((c) => c.parts![0]!.adr);
    };
    const un = { adrUn: "1263", adrClass: "3" };
    expect(await goodsOf(line("c1", un), line("c2"))).toEqual([["UN 1263 · class 3"], []]);
    // Not known: in no container, in one that is not listed, or one more dangerous line that does not say what it is.
    expect(await goodsOf(line(null, un), line("c2"))).toEqual([undefined, undefined]);
    expect(await goodsOf(line("c3", un), line("c2"))).toEqual([undefined, undefined]);
    expect(await goodsOf(line("c1", un), line("c2", { adrLimitedQuantity: true }))).toEqual([undefined, undefined]);
    expect(await goodsOf(line("c1", un), line("c2", { adrPackingGroup: "II" }))).toEqual([undefined, undefined]);
    expect(await goodsOf(line("c1"), line("c2"))).toEqual([undefined, undefined]);
  });

  it("is none when the Master Job was deleted since", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-gone" }));
    masterJobService.get.mockRejectedValue(APIError.notFound("Master job not found"));
    expect((await service.get(SAILING, COMPANY)).masterJob).toBeNull();
  });

  it("fails as it is when the Master Job cannot be read: never shown as none", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-1" }));
    masterJobService.get.mockRejectedValue(new Error("db down"));
    await expect(service.get(SAILING, COMPANY)).rejects.toThrow("db down");
  });

  // Test Council S2-06: the manifest names the Master Job's houses not linked to the sailing; S2-12: the
  // sailing shows the carrier's ETA or the ATA once the Master Job carries one, with the hub day from it.
  const houses = [
    { id: A, jobNumber: "CZLCL1", status: "Booked [IMP]" },
    { id: "00000000-0000-4000-8000-0000000003c3", jobNumber: "CZLCL00000320", status: "Booked [IMP]" },
    { id: "00000000-0000-4000-8000-0000000004d4", jobNumber: "CZLCL00000330", status: "Cancelled Shipment" },
  ];
  const withDates = (dates: { estimatedArrival?: string | null; actualArrival?: string | null }) => ({ ...detail, masterJob: { ...detail.masterJob, ...dates }, shipments: houses });

  it("gives its houses by job number, the sailing's own or not, a cancelled one left out", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    masterJobService.get.mockResolvedValue(withDates({}));
    const read = await service.get(SAILING, COMPANY);
    expect(read.masterJob!.houses).toEqual([
      { shipmentId: A, jobNumber: "CZLCL1" },
      { shipmentId: "00000000-0000-4000-8000-0000000003c3", jobNumber: "CZLCL00000320" },
    ]);
    expect(read.masterJob).toMatchObject({ estimatedArrival: null, actualArrival: null, availableAtHub: null });
    // Nothing to work a hub day out from: no hub day. The service is read once, for whether the box is an export one.
    expect(services.get).toHaveBeenCalledTimes(1);
  });

  it("carries the VGM the warehouse sent on an export sailing's Master Job, read with the card - never for an import one", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    masterJobService.get.mockResolvedValue(withDates({}));
    const box = { number: "MSCU6119027", vgmSent: { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00.000Z" }, sentDiffers: true, gateOutAt: null };
    warehouse.vgm.mockResolvedValue({ shown: true, boxes: [box] });
    services.get.mockResolvedValue({ id: "svc", direction: "export", hubDays: null });
    const read = await service.get(SAILING, COMPANY);
    expect(read.masterJob!.vgm).toEqual({ boxes: [box] });
    expect(warehouse.vgm).toHaveBeenCalledWith("mj-new");
    // Not shown - the warehouse did not answer: left out.
    warehouse.vgm.mockResolvedValue({ shown: false, boxes: [] });
    expect((await service.get(SAILING, COMPANY)).masterJob).not.toHaveProperty("vgm");
    // An import sailing's box has no VGM: the warehouse is not asked.
    warehouse.vgm.mockClear();
    services.get.mockResolvedValue({ id: "svc", direction: "import", hubDays: null });
    expect((await service.get(SAILING, COMPANY)).masterJob).not.toHaveProperty("vgm");
    expect(warehouse.vgm).not.toHaveBeenCalled();
  });

  it("gives the carrier's ETA and the ATA as the Master Job holds them, and the hub day from the ATA - else the ETA - with the service's days to the hub", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    services.get.mockResolvedValue({ id: "svc", transitDays: 18, hubDays: 3 });
    // ETA Monday 21.12 + 3 days is Christmas Eve: the next working day, Monday 28.12.
    masterJobService.get.mockResolvedValue(withDates({ estimatedArrival: "2026-12-21", actualArrival: null }));
    expect((await service.get(SAILING, COMPANY)).masterJob).toMatchObject({ estimatedArrival: "2026-12-21", actualArrival: null, availableAtHub: "2026-12-28" });
    expect(services.get).toHaveBeenCalledWith("svc", COMPANY);
    // The ATA Thursday 17.12 + 3 is Sunday 20.12: Monday 21.12.
    masterJobService.get.mockResolvedValue(withDates({ estimatedArrival: "2026-12-21", actualArrival: "2026-12-17" }));
    expect((await service.get(SAILING, COMPANY)).masterJob).toMatchObject({ actualArrival: "2026-12-17", availableAtHub: "2026-12-21" });
    // No days to the hub on the service, or the service gone: no hub day, the ETA still given.
    services.get.mockResolvedValue({ id: "svc", transitDays: 18, hubDays: null });
    expect((await service.get(SAILING, COMPANY)).masterJob).toMatchObject({ actualArrival: "2026-12-17", availableAtHub: null });
    services.get.mockRejectedValue(APIError.notFound("Service not found"));
    expect((await service.get(SAILING, COMPANY)).masterJob).toMatchObject({ actualArrival: "2026-12-17", availableAtHub: null });
  });

  it("still answers when the service cannot be read just now, with no hub day: the card and the manifest never fail for want of it (Review 2, minor 9)", async () => {
    repo.get.mockResolvedValue(sailing({ masterJobId: "mj-new" }));
    masterJobService.get.mockResolvedValue(withDates({ estimatedArrival: "2026-12-21", actualArrival: null }));
    services.get.mockRejectedValue(new Error("db down"));
    const read = await service.get(SAILING, COMPANY);
    expect(read.masterJob).toMatchObject({ estimatedArrival: "2026-12-21", availableAtHub: null, houses: [{ shipmentId: A, jobNumber: "CZLCL1" }, expect.anything()] });
    expect(logged.warn).toHaveBeenCalledTimes(1);
  });
});
