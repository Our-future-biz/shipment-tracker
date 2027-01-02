import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The MBL Shipper / Consignee of a master job, linked to the Customer Database: run against
// stand-ins for the repositories, the shipment service and the customers service.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn() },
  // The master job's split as Invoicing has it, read after a house left it (Test Council S1-Q4).
  invoicing: { _internalMasterJobShipmentLeft: vi.fn(), invoicingMasterJobCosts: vi.fn(), _internalMasterJobCostCount: vi.fn() },
  warehouse: { _internalContainersOfMasterJobs: vi.fn() },
}));
// The line asking to process the split again goes into the leaving house's chat.
vi.mock("../../services/masterJobBoxFollow", () => ({ followBoxesInTurn: vi.fn(), recordedOfBoxes: vi.fn(async () => ({ numbers: new Map(), rows: [] })), numbersByHouse: () => new Map() }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../../repositories/cargoDimension.repository", () => ({ cargoDimensionRepository: { listByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../repositories/cargoItem.repository", () => ({ cargoItemRepository: { listByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../repositories/masterJob.repository", () => ({
  masterJobRepository: { getByIdForCompany: vi.fn(), updateForCompany: vi.fn(), shipmentCounts: vi.fn(), basicsByIds: vi.fn(), findByMczNumber: vi.fn(), searchMain: vi.fn(), turn: vi.fn(), liveByMasterBol: vi.fn(), mczNumbersByIds: vi.fn(), heldBy: vi.fn(), liveShipmentsByIds: vi.fn() },
}));
vi.mock("../../repositories/masterJobHistory.repository", () => ({ masterJobHistoryRepository: { add: vi.fn() } }));
vi.mock("../../services/masterJobHistory.service", () => ({ masterJobHistoryService: { noteOf: vi.fn(async () => ({ note: "", byName: "", at: null, ofSailing: false, ownNote: "" })) } }));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: {} }));
const renames = vi.hoisted(() => ({ renameContainersInTurn: vi.fn(async (_tx: unknown, _masterJob: unknown, renamed: ReadonlyMap<string, string>) => renamed.size > 0), deliverContainerRenames: vi.fn() }));
vi.mock("../../services/masterJobRenames.service", () => renames);
vi.mock("../../repositories/masterJobHouseKinds.repository", () => ({ masterJobHouseKindsRepository: { ofMasterJobs: vi.fn(async () => new Map()) } }));
// Where it stands is worked out by itself (tests/services/masterJobState.service.test.ts).
vi.mock("../../services/masterJobState.service", () => {
  const standing = { state: { stage: "booked", reached: 0, of: 0 }, marks: [], containerNumbers: [], houseNumbers: [], sailing: null };
  return { standingOfNew: () => standing, masterJobStandings: async (rows: { id: string }[]) => new Map(rows.map((r) => [r.id, standing])) };
});
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { findByMasterJobId: vi.fn(), getInTurn: vi.fn(), jobNumbersEvenDeleted: vi.fn() } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { leftBehindOf: vi.fn(), sailingOfMasterJob: vi.fn() } }));
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: { get: vi.fn() } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: {} }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: { listByShipmentId: vi.fn(async () => []) } }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: { update: vi.fn(), prepareUpdate: vi.fn(), setMasterJobInTurn: vi.fn(), openInvoicesAmong: vi.fn(), mayChangeDetails: vi.fn() } }));
// The company's users and the signed-in one's e-mail, which the auth service answers.
vi.mock("../../../../lib/companyUsers", async () => ({ companyUsers: vi.fn(), userEmailOf: vi.fn(), storedEmail: (await import("../../../../lib/personPick")).storedEmail }));
vi.mock("../../lib/userName", () => ({ userNameOf: vi.fn(async () => "Jan Novák") }));

import { customers, invoicing, warehouse } from "~encore/clients";
import { shipmentCommentRepository } from "../../repositories/shipmentComment.repository";
import { resplitNotice } from "../../lib/masterJobResplit";
import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { companyUsers, userEmailOf } from "../../../../lib/companyUsers";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../../repositories/coLoadingService.repository";
import { containerRepository } from "../../repositories/container.repository";
import { shipmentAuditRepository } from "../../repositories/shipmentAudit.repository";
import { masterJobContainerRepository } from "../../repositories/masterJobContainer.repository";
import { masterJobHouseKindsRepository } from "../../repositories/masterJobHouseKinds.repository";
import { cargoItemRepository } from "../../repositories/cargoItem.repository";
import { cargoDimensionRepository } from "../../repositories/cargoDimension.repository";
import { getTableColumns } from "drizzle-orm";
import { MASTER_JOB_SYNCED_FIELDS } from "../../lib/masterJobSync";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { MASTER_JOB_PEOPLE_REFUSAL, masterJobService } from "../../services/masterJob.service";
import { shipmentService } from "../../services/shipment.service";

const repository = vi.mocked(masterJobRepository);
const customerGet = vi.mocked(customers.customerGet);

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const USER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";
const JOB = "5b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const ALFA = "00000000-0000-0000-0000-0000000000a1";
const OTHER = "00000000-0000-0000-0000-0000000000d7";
const record = (over: Record<string, unknown> = {}) => ({
  id: JOB,
  companyId: COMPANY,
  mczNumber: "MCZ00000001",
  loadType: "",
  shipper: "",
  shipperId: null,
  consignee: "",
  consigneeId: null,
  createdAt: new Date("2026-10-26T10:00:00Z"),
  updatedAt: new Date("2026-10-26T10:00:00Z"),
  deletedAt: null,
  ...over,
});
const update = (data: Record<string, unknown>) => masterJobService.update(JOB, COMPANY, data as never, USER);
const written = () => repository.updateForCompany.mock.calls[0]![2] as Record<string, unknown>;
// The one transaction a save or a link writes in, and the shipments' updates written and followed up in it.
const TX = { tx: true };
const write = vi.fn();
const finish = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  // Under the lock the master job and the shipments are as they are read otherwise, unless a test says so.
  (repository.turn as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (id: string, companyId: string, _ids: string[], work: (tx: unknown, now: unknown) => unknown) =>
    work(TX, await repository.getByIdForCompany(id, companyId)),
  );
  vi.mocked(shipmentRepository.getInTurn).mockImplementation((_tx, id, companyId) => shipmentRepository.getByIdForCompany(id, companyId));
  vi.mocked(shipmentService.prepareUpdate).mockImplementation(async (id) => ({ write: async (tx) => void (await write(id, tx)), finish: async () => void (await finish(id)) }));
  repository.liveShipmentsByIds.mockImplementation(async (companyId, ids) => {
    const rows = await Promise.all(ids.map((id) => shipmentRepository.getByIdForCompany(id, companyId)));
    return rows.flatMap((row) => (row ? [row] : []));
  });
  vi.mocked(shipmentRepository.jobNumbersEvenDeleted).mockResolvedValue([]);
  vi.mocked(companyUsers).mockResolvedValue([]);
  vi.mocked(shipmentService.openInvoicesAmong).mockResolvedValue(new Set());
  // On no sailing, so nobody was left behind.
  vi.mocked(coLoadingSailingRepository.leftBehindOf).mockResolvedValue(new Set());
  vi.mocked(coLoadingSailingRepository.sailingOfMasterJob).mockResolvedValue(null as never);
  Object.assign(masterJobContainerRepository, { listByMasterJobId: vi.fn(async () => []), replaceInTurn: vi.fn(), unassignShipment: vi.fn() });
  Object.assign(containerRepository, { listByShipmentId: vi.fn(async () => []), listByShipmentIds: vi.fn(async () => []) });
  vi.mocked(cargoItemRepository.listByShipmentIds).mockResolvedValue([]);
  vi.mocked(cargoDimensionRepository.listByShipmentIds).mockResolvedValue([]);
  repository.heldBy.mockResolvedValue({ shipments: 0, cancelled: 0, documents: 0 });
  repository.liveByMasterBol.mockResolvedValue(null);
  vi.mocked(warehouse._internalContainersOfMasterJobs).mockResolvedValue({ containers: [] });
  repository.getByIdForCompany.mockResolvedValue(record() as never);
  repository.updateForCompany.mockImplementation(async (_id, _companyId, data) => record(data as Record<string, unknown>) as never);
  repository.shipmentCounts.mockResolvedValue(new Map());
  // No houses on the master job.
  vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([]);
  customerGet.mockResolvedValue({ customer: { id: ALFA, companyName: "Alfa s.r.o." } } as never);
});

describe("the reference", () => {
  it("takes the letters of the Load Type when one is set, keeping its number", async () => {
    const saved = await update({ loadType: "Consolidation" });
    expect(written()).toMatchObject({ loadType: "Consolidation", mczNumber: "MCZCONSOL00000001" });
    expect(saved.mczNumber).toBe("MCZCONSOL00000001");
  });

  it("stays as it is on a save without a Load Type", async () => {
    await update({ vessel: "ONE RELIABILITY" });
    expect(written()).not.toHaveProperty("mczNumber");
    await update({ loadType: "" });
    expect(repository.updateForCompany.mock.calls[1]![2]).not.toHaveProperty("mczNumber");
  });

  it("is not doubled when the same Load Type is saved again", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Full Load", mczNumber: "MCZFULL00000001" }) as never);
    await update({ loadType: "Full Load" });
    expect(written()).toMatchObject({ mczNumber: "MCZFULL00000001" });
  });
});

describe("only shipments of the master job's filling (Load Type)", () => {
  const S = "00000000-0000-0000-0000-0000000000c1";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const consol = record({ mczNumber: "MCZCONSOL00000001", loadType: "Consolidation" });

  it("refuses a CZFCL job on a CZCONSOL master before anything is linked", async () => {
    repository.findByMczNumber.mockResolvedValue(consol as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZFCL00000019", loadType: "Full Load", masterJobId: null }));
    repository.getByIdForCompany.mockResolvedValue(consol as never);
    await expect(masterJobService.attachShipment(S, COMPANY, "MCZCONSOL00000001", USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "CZFCL00000019 is Full Load and can't go on MCZCONSOL00000001: MCZCONSOL00000001 is a Consolidation master job - a shipment goes only on a master job of its own Load Type",
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
  });

  it("refuses a shipment that doesn't fit one put on the master job at the same moment (MJ30-1462)", async () => {
    repository.getByIdForCompany.mockResolvedValue(record() as never);
    repository.findByMczNumber.mockResolvedValue(record() as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZFCL00000019", loadType: "Full Load", masterJobId: null }));
    shipments.listByShipmentId = vi.fn();
    vi.spyOn(masterJobService as never, "joiningUpdate" as never).mockResolvedValue(null as never);
    (masterJobContainerRepository as unknown as Record<string, unknown>).listByMasterJobId = vi.fn(async () => []);
    // Read before the lock the master job is empty; under it another link's shipment is there.
    vi.mocked(shipmentRepository.findByMasterJobId).mockImplementation(async (_id, _c, tx) => (tx ? ([{ id: "s9", jobNumber: "CZLCL00000089", loadType: "Consolidation" }] as never) : []));
    await expect(masterJobService.attachShipment(S, COMPANY, "MCZ00000001", USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("links none of several when one does not fit", async () => {
    repository.getByIdForCompany.mockResolvedValue(consol as never);
    repository.findByMczNumber.mockResolvedValue(consol as never);
    const fits = "00000000-0000-0000-0000-0000000000c2";
    const rows: Record<string, unknown> = {
      [fits]: { id: fits, jobNumber: "CZLCL00000089", loadType: "Consolidation", masterJobId: null },
      [S]: { id: S, jobNumber: "CZFCL00000019", loadType: "Full Load", masterJobId: null },
    };
    shipments.getByIdForCompany = vi.fn(async (id: string) => rows[id]);
    // Only the one that doesn't fit is named in the details.
    await expect(masterJobService.linkShipments(JOB, COMPANY, [fits, S], USER)).rejects.toMatchObject({
      code: "failed_precondition",
      details: { notLinked: { reason: "does_not_fit", shipments: [{ id: S, jobNumber: "CZFCL00000019" }] } },
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
  });

  it("refuses a first Load Type that a shipment on the master job does not have, before anything is written", async () => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZFCL00000019", loadType: "Full Load" }] as never);
    await expect(update({ loadType: "Consolidation" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't become Consolidation: CZFCL00000019 on it is Full Load - take it off the master job first.",
    });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("tells its houses' mode leaving a cancelled house out - it goes nowhere - while their Load Types count every house", async () => {
    vi.mocked(masterJobHouseKindsRepository.ofMasterJobs).mockResolvedValue(
      new Map([
        [
          JOB,
          [
            { loadType: "Full Load", freightMode: "Road Freight", tradeDirection: "Export", status: "Booked" },
            { loadType: "Consolidation", freightMode: "Sea Freight", tradeDirection: "Import", status: "Cancelled Shipment" },
          ],
        ],
      ]),
    );
    const saved = await update({ vessel: "ONE RELIABILITY" });
    expect(saved.houseFreightMode).toBe("Road Freight");
    expect(saved.houseTradeDirection).toBe("Export");
    expect(saved.houseLoadTypes).toEqual(["Full Load", "Consolidation"]);
  });

  it("names the refused Load Type by its houses' mode on a master job with none of its own, as the screens do", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ freightMode: "" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ00000019", loadType: "Consolidation", freightMode: "Air Freight" }] as never);
    await expect(update({ loadType: "Full Load" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't become Single Shipment: CZ00000019 on it is Consolidation - take it off the master job first.",
    });
  });

  it("refuses a negative weight or volume", async () => {
    repository.getByIdForCompany.mockResolvedValue(record() as never);
    await expect(update({ totalWeightTons: "-5" })).rejects.toMatchObject({ code: "invalid_argument", message: "Total Weight can't be negative" });
    await expect(update({ totalVolumeCbm: "-7" })).rejects.toMatchObject({ code: "invalid_argument", message: "Total Volume can't be negative" });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("refuses a Freight Mode off the list before anything is read or written, and stores one in the list's spelling", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ freightMode: "" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([] as never);
    await expect(update({ freightMode: "Teleport" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/Freight Mode must be one of/) });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    await update({ freightMode: "sea" });
    expect(written()).toMatchObject({ freightMode: "Sea Freight" });
  });

  it("lets a save that sends the master job's Load Type back go through, leaving a house of another filling as it is", async () => {
    repository.getByIdForCompany.mockResolvedValue(consol as never);
    // Linked before the rule: a Full Load house on a Consolidation master job.
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZFCL00000019", loadType: "Full Load" }] as never);
    await expect(update({ loadType: "Consolidation", vessel: "ONE RELIABILITY" })).resolves.toMatchObject({ mczNumber: "MCZCONSOL00000001" });
    expect(written()).not.toHaveProperty("loadType");
    expect(written()).toMatchObject({ vessel: "ONE RELIABILITY" });
    expect(service.prepareUpdate).toHaveBeenCalledWith(S, COMPANY, { vessel: "ONE RELIABILITY" }, USER, undefined, "master_job", undefined, { judgedByMasterJob: true });
  });
});

describe("only shipments of the master job's freight mode", () => {
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const seaHouse = { id: "s1", jobNumber: "CZLCL00000089", loadType: "Consolidation", freightMode: "Sea Freight", status: "Booked", masterJobId: JOB };

  it("refuses a Freight Mode its houses are not of, reading them although the save writes nothing onto them, before anything is written", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ freightMode: "" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([seaHouse] as never);
    await expect(update({ freightMode: "Rail Freight" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't become Rail Freight: CZLCL00000089 on it is Sea Freight - take it off the master job first.",
    });
    expect(shipmentRepository.findByMasterJobId).toHaveBeenCalledWith(JOB, COMPANY);
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("refuses a rail job linked onto a sea master job before anything is linked", async () => {
    const seaMaster = record({ mczNumber: "MCZCONSOL00000001", loadType: "Consolidation", freightMode: "Sea Freight" });
    repository.getByIdForCompany.mockResolvedValue(seaMaster as never);
    repository.findByMczNumber.mockResolvedValue(seaMaster as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: "00000000-0000-0000-0000-0000000000c2", jobNumber: "CZRAIL00000005", loadType: "Consolidation", freightMode: "Rail Freight", masterJobId: null }));
    await expect(masterJobService.linkShipments(JOB, COMPANY, ["00000000-0000-0000-0000-0000000000c2"], USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "CZRAIL00000005 is Rail Freight and can't go on MCZCONSOL00000001: MCZCONSOL00000001 is a Sea Freight master job - a shipment goes only on a master job of its own freight mode",
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
  });
});

describe("the MBL Shipper and Consignee", () => {
  it("store the Customer Database's current name with the id, whatever text the save sends", async () => {
    await update({ shipperId: ALFA, shipper: "ALFA SRO", consigneeId: ALFA });
    expect(customerGet).toHaveBeenCalledWith({ id: ALFA });
    expect(written()).toMatchObject({ shipperId: ALFA, shipper: "Alfa s.r.o.", consigneeId: ALFA, consignee: "Alfa s.r.o." });
  });

  it("keep the text when unlinked", async () => {
    await update({ shipperId: null, shipper: "As on the MBL" });
    expect(customerGet).not.toHaveBeenCalled();
    expect(written()).toMatchObject({ shipperId: null, shipper: "As on the MBL" });
  });

  it("refuse an id that is no customer of the company, before anything is written", async () => {
    customerGet.mockRejectedValue(APIError.notFound("Customer not found"));
    await expect(update({ consigneeId: ALFA })).rejects.toMatchObject({ code: "invalid_argument", message: "Unknown consignee" });
    await expect(update({ shipperId: "not-an-id" })).rejects.toMatchObject({ code: "invalid_argument", message: "Unknown shipper" });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("are not looked up for a save that does not link them", async () => {
    await update({ vessel: "MSC Anna" });
    expect(customerGet).not.toHaveBeenCalled();
  });
});

describe("a save that writes onto the houses", () => {
  const house = (jobNumber: string, personInCharge: string) => ({ id: jobNumber, jobNumber, personInCharge, holidayCover: "" });
  const user = { userID: USER, role: "user" };
  const save = (data: Record<string, unknown>, editor?: { userID: string; role: string }) => masterJobService.update(JOB, COMPANY, data as never, USER, editor);

  beforeEach(() => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([house("CZ1", "a@x.cz"), house("CZ2", "b@x.cz")] as never);
    // The editor is CZ1's Person in Charge only.
    vi.mocked(shipmentService.mayChangeDetails).mockImplementation(async (h) => h.personInCharge === "a@x.cz");
  });

  it("is refused, naming the houses and writing nothing, unless the editor may change every one", async () => {
    await expect(save({ pol: "Hamburg" }, user)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("CZ2") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("writes the master job and every house in the one transaction, which holds them all, and follows up after it (MJ30-3347)", async () => {
    await save({ vessel: "MSC ANNA" });
    expect(repository.turn).toHaveBeenCalledWith(JOB, COMPANY, ["CZ1", "CZ2"], expect.any(Function), "");
    expect(repository.updateForCompany).toHaveBeenCalledWith(JOB, COMPANY, { vessel: "MSC ANNA" }, TX);
    expect(write.mock.calls).toEqual([["CZ1", TX], ["CZ2", TX]]);
    expect(finish.mock.calls).toEqual([["CZ1"], ["CZ2"]]);
    // A house that can't be written fails the save as a whole: nothing is followed up.
    finish.mockClear();
    write.mockRejectedValueOnce(new Error("lost connection"));
    await expect(save({ vessel: "MSC BELLA" })).rejects.toThrow("lost connection");
    expect(finish).not.toHaveBeenCalled();
  });

  it("stands when what follows it fails", async () => {
    finish.mockRejectedValue(new Error("customers down"));
    await expect(save({ vessel: "MSC ANNA" })).resolves.toMatchObject({ vessel: "MSC ANNA" });
    expect(finish).toHaveBeenCalledTimes(2);
  });

  it("is worked out anew when somebody saved the master job or a house of it meanwhile (MJ30-3285, MJ30-3286)", async () => {
    const later = new Date("2026-10-26T10:00:01Z");
    // Read empty, but a colleague chose the Load Type before this save got its lock: worked out again, it is refused.
    repository.getByIdForCompany.mockResolvedValueOnce(record() as never).mockResolvedValue(record({ loadType: "Consolidation", updatedAt: later }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([]);
    await expect(save({ loadType: "Full Load" })).rejects.toMatchObject({ code: "failed_precondition", message: "Load Type is already Consolidation and can't be changed" });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    // A house that changes every time: the save gives up, nothing written.
    let n = 0;
    vi.mocked(shipmentRepository.findByMasterJobId).mockImplementation(async () => [{ ...house("CZ1", "a@x.cz"), updatedAt: new Date(n++) }] as never);
    await expect(save({ vessel: "MSC ANNA" })).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("was changed meanwhile") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("goes through while colleagues keep saving other fields, working out again only the house that changed, Invoicing asked once a try", async () => {
    const at = (second: number) => new Date(Date.UTC(2026, 9, 26, 10, 0, second));
    // CZ2 is edited before each of the first six tries gets its lock.
    let saves = 0;
    vi.mocked(shipmentRepository.findByMasterJobId).mockImplementation(async (_id, _c, tx) => {
      if (tx && saves < 6) saves++;
      return [{ ...house("CZ1", "a@x.cz"), updatedAt: at(0) }, { ...house("CZ2", "b@x.cz"), updatedAt: at(saves) }] as never;
    });
    await expect(save({ actualDeparture: "2026-11-10" })).resolves.toMatchObject({ actualDeparture: "2026-11-10" });
    const prepared = vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[0]);
    expect(prepared.filter((id) => id === "CZ1")).toHaveLength(1);
    expect(prepared.filter((id) => id === "CZ2")).toHaveLength(7);
    expect(shipmentService.openInvoicesAmong).toHaveBeenCalledTimes(7);
    expect(shipmentService.openInvoicesAmong).toHaveBeenLastCalledWith(["CZ1", "CZ2"], COMPANY);
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls[0]![7]).toEqual({ judgedByMasterJob: true, invoiced: false });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("holds the houses in the order of their ids, whatever order they are listed in", async () => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([house("CZ2", "b@x.cz"), house("CZ1", "a@x.cz")] as never);
    await save({ pol: "Hamburg" });
    expect(write.mock.calls.map((c) => c[0])).toEqual(["CZ1", "CZ2"]);
  });

  it("goes through for a manager, and for someone who may change every house", async () => {
    await save({ pol: "Hamburg" }, { userID: USER, role: "manager" });
    expect(write).toHaveBeenCalledTimes(2);
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    await save({ pol: "Bremen" }, user);
    expect(write).toHaveBeenCalledTimes(4);
  });

  it("keeps the departments' own fields open, and a save not reaching the houses free", async () => {
    await save({ etaWarehouse: "2026-11-20" }, user);
    // Equipment stays on the master job.
    await save({ equipment: "40HC" }, user);
    expect(shipmentService.mayChangeDetails).not.toHaveBeenCalled();
  });

  it("writes the HUB onto every house, open to every user as the warehouse's field", async () => {
    await save({ hub: "Prague (CZPRG)" }, user);
    expect(written()).toMatchObject({ hub: "Prague (CZPRG)" });
    expect(write).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(shipmentService.prepareUpdate).mock.calls) expect(call[2]).toEqual({ hub: "Prague (CZPRG)" });
    expect(shipmentService.mayChangeDetails).not.toHaveBeenCalled();
  });

  it("holds a date from a house's Tracking tab to every house too, writing nothing when one isn't the person's", async () => {
    await expect(save({ actualArrival: "2026-11-20" }, user)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("CZ2") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("leaves the app's own writes, which name no editor, unchecked", async () => {
    await save({ actualArrival: "2026-11-20" });
    expect(shipmentService.mayChangeDetails).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("keeps no Warehouse Received of its own: each house's is set at its own gate, and none is copied onto the houses", () => {
    expect(getTableColumns(masterJobTable)).not.toHaveProperty("warehouseReceivedDate");
    expect(MASTER_JOB_SYNCED_FIELDS).not.toContain("warehouseReceivedDate");
  });

  it("checks every house on its own, before a caller writes anything", async () => {
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user)).rejects.toMatchObject({
      code: "permission_denied",
      // It may be about a shipment nothing is written on (a cancelled one, for Rolled), so it does not speak of a save that would change it.
      message: "Only the user in Handled By or Holiday Cover, or a manager, can change CZ2, and this is for a person who can change every shipment of the master job",
    });
    vi.mocked(shipmentRepository.findByMasterJobId).mockClear();
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, { userID: USER, role: "manager" })).resolves.toBeUndefined();
    expect(shipmentRepository.findByMasterJobId).not.toHaveBeenCalled();
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user)).resolves.toBeUndefined();
  });

  it("asks those in its box alone for what is said of the box - with none in it, every shipment still decides", async () => {
    const every = "every shipment of the master job";
    vi.mocked(shipmentRepository.findByMasterJobId).mockClear();
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValueOnce(true);
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user, [{ jobNumber: "CZ1" } as never])).resolves.toBeUndefined();
    expect(shipmentRepository.findByMasterJobId).not.toHaveBeenCalled();
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user, [])).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining(every) });
  });
});

describe("the master job's own Person in Charge and Holiday Cover", () => {
  const JAN = "jan@firma.cz";
  const EVA = "eva@firma.cz";
  const users = [
    { id: USER, email: JAN, displayName: "Jan Novák" },
    { id: "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03", email: EVA, displayName: "Eva Svobodová" },
  ];
  // The person saving is Jan, at user level unless said otherwise.
  const user = { userID: USER, role: "user" };
  const manager = { userID: USER, role: "manager" };
  const save = (data: Record<string, unknown>, editor?: { userID: string; role: string }) => masterJobService.update(JOB, COMPANY, data as never, USER, editor);
  const lastWritten = () => repository.updateForCompany.mock.calls.at(-1)![2] as Record<string, unknown>;
  const named = (personInCharge: string, holidayCover = "") => repository.getByIdForCompany.mockResolvedValue(record({ personInCharge, holidayCover }) as never);

  beforeEach(() => {
    vi.mocked(companyUsers).mockResolvedValue(users);
    vi.mocked(userEmailOf).mockResolvedValue(JAN);
    // Named nobody yet.
    named("");
  });

  it("stores a user of the company by e-mail, lower-cased", async () => {
    await save({ personInCharge: " Eva@Firma.CZ ", holidayCover: JAN }, user);
    expect(lastWritten()).toMatchObject({ personInCharge: EVA, holidayCover: JAN });
    // The users are read once for both.
    expect(companyUsers).toHaveBeenCalledTimes(1);
  });

  it("refuses anyone who is no user of the company, naming the field, before anything is written", async () => {
    await expect(save({ holidayCover: "petr@jinde.cz" }, user)).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Holiday Cover: pick a user of the company (by e-mail)",
    });
    await expect(save({ personInCharge: "Eva Svobodová" }, user)).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Handled By: pick a user of the company (by e-mail)",
    });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("clears a person with an empty value, without reading the users", async () => {
    named(EVA, JAN);
    await save({ personInCharge: "", holidayCover: "  " }, user);
    expect(lastWritten()).toMatchObject({ personInCharge: "", holidayCover: "" });
    expect(companyUsers).not.toHaveBeenCalled();
  });

  it("lets the value it holds pass as it is, an old one that is no user's e-mail too", async () => {
    named(`${EVA} — Eva Svobodová`, "Petr");
    // Jan is neither of them, but nothing changes: no check, no users read.
    await save({ personInCharge: `${EVA} — Eva Svobodová`, holidayCover: " Petr ", vessel: "MSC Anna" }, user);
    expect(lastWritten()).toMatchObject({ personInCharge: `${EVA} — Eva Svobodová`, holidayCover: "Petr", vessel: "MSC Anna" });
    expect(companyUsers).not.toHaveBeenCalled();
    expect(userEmailOf).not.toHaveBeenCalled();
  });

  it("are changed at user level only by the master job's Person in Charge or Holiday Cover, as on a shipment", async () => {
    // Eva is in charge, nobody covers: Jan may not name himself, and nothing is written.
    named(EVA);
    await expect(save({ holidayCover: JAN }, user)).rejects.toMatchObject({ code: "permission_denied", message: MASTER_JOB_PEOPLE_REFUSAL });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    // Refused before the users are read.
    expect(companyUsers).not.toHaveBeenCalled();
    // Eva herself may, and so may the Holiday Cover (an old value with a name after the e-mail counts).
    vi.mocked(userEmailOf).mockResolvedValue(EVA);
    await save({ holidayCover: JAN }, user);
    expect(lastWritten()).toMatchObject({ holidayCover: JAN });
    named(EVA, `${JAN} — Jan Novák`);
    vi.mocked(userEmailOf).mockResolvedValue(JAN);
    await save({ personInCharge: JAN }, user);
    expect(lastWritten()).toMatchObject({ personInCharge: JAN });
  });

  it("are open to a manager always, and to anyone while the master job names neither", async () => {
    named(EVA);
    await save({ personInCharge: JAN }, manager);
    expect(lastWritten()).toMatchObject({ personInCharge: JAN });
    expect(userEmailOf).not.toHaveBeenCalled();
    named("");
    await save({ personInCharge: EVA }, user);
    expect(lastWritten()).toMatchObject({ personInCharge: EVA });
    // Nobody to be: whoever saves needn't be looked up.
    expect(userEmailOf).not.toHaveBeenCalled();
  });

  it("leave the app's own writes, which name no editor, unchecked but still validated", async () => {
    named(EVA);
    await save({ holidayCover: JAN });
    expect(lastWritten()).toMatchObject({ holidayCover: JAN });
    expect(userEmailOf).not.toHaveBeenCalled();
    await expect(save({ holidayCover: "petr@jinde.cz" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("the houses a vendor invoice read by B/L is checked against", () => {
  it("are the master job's shipments with their House B/L, whether cancelled and their W/M", async () => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([
      { id: "s2", jobNumber: "CZ00000002", houseBolNumber: "GLSL26060963", status: "Cancelled Shipment", totalWeightTons: "1.5", totalVolumeCbm: "2" },
      { id: "s1", jobNumber: "CZ00000001", houseBolNumber: "GLSL26060771", status: "Arrived", totalWeightTons: "3", totalVolumeCbm: "1" },
    ] as never);
    await expect(masterJobService.invoiceHouses(JOB, COMPANY)).resolves.toEqual([
      { shipmentId: "s1", jobNumber: "CZ00000001", houseBolNumber: "GLSL26060771", cancelled: false, freightTon: 3, containers: [] },
      { shipmentId: "s2", jobNumber: "CZ00000002", houseBolNumber: "GLSL26060963", cancelled: true, freightTon: 2, containers: [] },
    ]);
    // What a master job's costs are split over stays as it was.
    await expect(masterJobService.houses(JOB, COMPANY)).resolves.toEqual([
      { shipmentId: "s1", jobNumber: "CZ00000001", freightTon: 3 },
      { shipmentId: "s2", jobNumber: "CZ00000002", freightTon: 2 },
    ]);
  });

  it("weigh their chargeable weight on an air master job, as it says or as its shipments do (Council Outlay 17, R3)", async () => {
    const house = (id: string, over: Record<string, unknown>) => ({ id, jobNumber: `CZ0000000${id.slice(1)}`, houseBolNumber: "", status: "Arrived", freightMode: "Air Freight", ...over });
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([
      house("s1", { totalWeightTons: "0.5", totalVolumeCbm: "10" }),
      house("s2", { totalWeightTons: "2", totalVolumeCbm: "4" }),
    ] as never);
    for (const [freightMode, air] of [["Air Freight", true], ["", true], ["Sea Freight", false]] as const) {
      repository.getByIdForCompany.mockResolvedValue(record({ freightMode }) as never);
      const { houses, byChargeableWeight } = await masterJobService.splitHouses(JOB, COMPANY);
      expect([freightMode, byChargeableWeight, houses.map((h) => h.freightTon)]).toEqual([freightMode, air, air ? [1.6667, 2] : [10, 4]]);
    }
  });
});

// User Council O10, owner's answer Q6: a master job made from houses starts with what they all agree on.
describe("creating a master job for chosen shipments", () => {
  const H1 = "00000000-0000-0000-0000-0000000000b1";
  const H2 = "00000000-0000-0000-0000-0000000000b2";
  const repo = masterJobRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const houses: Record<string, Record<string, unknown>> = {
    [H1]: { id: H1, freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation", pol: "CNNGB", pod: "DEHAM", vessel: "MSC ANNA", masterBolNumber: "MEDU1234567", masterBolType: "OBL" },
    [H2]: { id: H2, freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation", pol: "CNNGB", pod: "DEHAM", vessel: "MSC BELLA", masterBolNumber: "MEDU1234567", masterBolType: "OBL" },
  };

  beforeEach(() => {
    // The company's live shipments among the ids, as the one read gives them.
    repo.liveShipmentsByIds = vi.fn(async (companyId: string, ids: string[]) => (companyId === COMPANY ? ids.flatMap((id) => (houses[id] ? [houses[id]] : [])) : []));
    repo.createWithMczNumber = vi.fn(async (_companyId: string, createdBy: string, values: Record<string, unknown>) =>
      record({ mczNumber: values.loadType ? "MCZCONSOL00000009" : "MCZ00000009", createdBy, ...values }),
    );
    vi.mocked(userEmailOf).mockResolvedValue("anna@cto.cz");
  });

  it("stores what the houses agree on with the new master job, in its create - not the Master B/L of the master job they are on (step 3 review M3)", async () => {
    const { masterJob, reused } = await masterJobService.createForMasterBol(COMPANY, "", USER, [H1, H2]);
    expect(repo.createWithMczNumber).toHaveBeenCalledWith(COMPANY, "anna@cto.cz", {
      freightMode: "Sea Freight",
      tradeDirection: "Import",
      loadType: "Consolidation",
      pol: "CNNGB",
      pod: "DEHAM",
    }, undefined, USER);
    expect(reused).toBe(false);
    expect(masterJob.mczNumber).toBe("MCZCONSOL00000009");
    // Nothing is written onto the houses by the create: they are linked afterwards.
    expect(shipmentService.update).not.toHaveBeenCalled();
  });

  it("reads the company's live shipments in one read: an unknown id or one that is no id is left out, each id once", async () => {
    await masterJobService.create(COMPANY, USER, [H1, "not-an-id", "00000000-0000-0000-0000-0000000000ff", H1]);
    expect(repo.liveShipmentsByIds).toHaveBeenCalledTimes(1);
    expect(repo.liveShipmentsByIds).toHaveBeenCalledWith(COMPANY, [H1, "00000000-0000-0000-0000-0000000000ff"]);
    expect(repo.createWithMczNumber.mock.calls[0]![2]).toMatchObject({ vessel: "MSC ANNA", loadType: "Consolidation" });
  });

  it("refuses shipments that can't be on one master job before a number is used, and gives a cancelled one no say", async () => {
    houses[H2]!.loadType = "Full Load";
    await expect(masterJobService.create(COMPANY, USER, [H1, H2])).rejects.toMatchObject({ code: "failed_precondition", details: { notLinked: { reason: "does_not_fit", shipments: [] } } });
    expect(repo.createWithMczNumber).not.toHaveBeenCalled();
    Object.assign(houses[H2]!, { loadType: "Consolidation", status: "Cancelled Shipment" });
    await masterJobService.create(COMPANY, USER, [H1, H2]);
    expect(repo.createWithMczNumber.mock.calls[0]![2]).toMatchObject({ vessel: "MSC ANNA" });
    delete houses[H2]!.status;
  });

  it("made by a person, is refused by what would refuse the link right after, before a number is used", async () => {
    const editor = { userID: USER, role: "manager" };
    const make = (ids: string[], cancelledConfirmed?: boolean) => masterJobService.createForMasterBol(COMPANY, "", USER, ids, {}, { editor, cancelledConfirmed });
    const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
    service.mayChangeDetails = vi.fn(async () => true);
    const GONE = "00000000-0000-0000-0000-0000000000ff";
    vi.mocked(shipmentRepository.jobNumbersEvenDeleted).mockResolvedValue([{ id: GONE, jobNumber: "CZ00000009" }]);
    await expect(make([H1, GONE])).rejects.toMatchObject({ code: "not_found", details: { notLinked: { reason: "deleted", shipments: [{ id: GONE, jobNumber: "CZ00000009" }] } } });

    Object.assign(houses[H2]!, { jobNumber: "CZ00000002", status: "Cancelled Shipment" });
    await expect(make([H1, H2])).rejects.toMatchObject({
      message: "CZ00000002 is cancelled, so nothing was linked: confirm it to put it on the new master job",
      details: { notLinked: { reason: "cancelled", shipments: [{ id: H2, jobNumber: "CZ00000002" }] } },
    });
    service.mayChangeDetails = vi.fn(async () => false);
    await expect(make([H1], true)).rejects.toMatchObject({ code: "permission_denied", details: { notLinked: { reason: "not_allowed" } } });
    expect(repo.createWithMczNumber).not.toHaveBeenCalled();

    service.mayChangeDetails = vi.fn(async () => true);
    await make([H1, H2], true);
    expect(repo.createWithMczNumber).toHaveBeenCalledTimes(1);
    delete houses[H2]!.status;
    delete houses[H2]!.jobNumber;
  });

  it("is handled by whoever makes it, unless another user, or nobody, was said (Council Outlay 17, D9)", async () => {
    vi.mocked(companyUsers).mockResolvedValue([
      { id: USER, email: "Anna@cto.cz", displayName: "Anna" },
      { id: "u-eva", email: "eva@cto.cz", displayName: "Eva" },
    ]);
    const handledBy = async (fields: Record<string, string>) => {
      await masterJobService.createForMasterBol(COMPANY, "", USER, [], { fields });
      return repo.createWithMczNumber!.mock.lastCall![2].personInCharge;
    };
    expect(await handledBy({})).toBe("anna@cto.cz");
    expect(await handledBy({ personInCharge: "eva@cto.cz" })).toBe("eva@cto.cz");
    expect(await handledBy({ personInCharge: "" })).toBeUndefined();
    // A superadmin working as the company is no user of it.
    vi.mocked(companyUsers).mockResolvedValue([]);
    expect(await handledBy({})).toBeUndefined();
  });

  it("is empty without shipments, as before", async () => {
    repo.liveShipmentsByIds = vi.fn(async () => []);
    await masterJobService.create(COMPANY, USER);
    expect(repo.createWithMczNumber).toHaveBeenCalledWith(COMPANY, "anna@cto.cz", {}, undefined, USER);
  });

  it("keeps a Master B/L of signs alone on the new one, which finds none by it (MJ31-4110)", async () => {
    await masterJobService.createForMasterBol(COMPANY, " --- ", USER, [H1]);
    expect(repo.createWithMczNumber.mock.calls[0]![2]).toMatchObject({ masterBolNumber: "---", loadType: "Consolidation" });
  });

  it("is refused when a colleague put one of the shipments on another master job since the screen was read", async () => {
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    repository.mczNumbersByIds.mockResolvedValue(new Map([[OTHER, "MCZ00000077"]]));
    Object.assign(houses[H1]!, { jobNumber: "CZ00000001", masterJobId: OTHER });
    const make = (masterJobId: string | null) => masterJobService.create(COMPANY, USER, [H1], {}, { editor: { userID: USER, role: "manager" }, expected: [{ shipmentId: H1, masterJobId }] });
    await expect(make(null)).rejects.toMatchObject({ message: "CZ00000001 was put on MCZ00000077 meanwhile, so nothing was linked", details: { notLinked: { reason: "moved", shipments: [{ id: H1, jobNumber: "CZ00000001" }] } } });
    expect(repo.createWithMczNumber).not.toHaveBeenCalled();
    await make(OTHER);
    expect(repo.createWithMczNumber).toHaveBeenCalledTimes(1);
    delete houses[H1]!.jobNumber;
    delete houses[H1]!.masterJobId;
  });

  it("is made in the caller's transaction where one is given", async () => {
    repo.liveShipmentsByIds = vi.fn(async () => []);
    const tx = { name: "the sailing's transaction" };
    await masterJobService.create(COMPANY, USER, [], {}, {}, tx as never);
    expect(repo.createWithMczNumber).toHaveBeenCalledWith(COMPANY, "anna@cto.cz", {}, tx, USER);
  });
});

describe("a master job made or written from a document reading (DR faults 10, 11, 21)", () => {
  const repo = masterJobRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    repo.findOrCreateForMasterBol = vi.fn(async (_c: string, masterBolNumber: string, createdBy: string, values: Record<string, unknown>) => ({ row: record({ masterBolNumber, createdBy, ...values }), reused: false }));
    vi.mocked(userEmailOf).mockResolvedValue("anna@cto.cz");
  });

  it("starts with the fields read, checked and trimmed, blanks left out", async () => {
    await masterJobService.createForMasterBol(COMPANY, "MEDU1", USER, [], { fields: { vessel: " MSC ANNA ", voyage: "  ", freightMode: "sea" }, fromReading: true });
    expect(repo.findOrCreateForMasterBol!.mock.calls[0]![3]).toEqual({ vessel: "MSC ANNA", freightMode: "Sea Freight" });
  });

  it("leaves no master job behind when a field is refused", async () => {
    await expect(masterJobService.createForMasterBol(COMPANY, "MEDU1", USER, [], { fields: { freightMode: "Teleport" } })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobService.createForMasterBol(COMPANY, "MEDU1", USER, [], { fields: { closingDate: "2026-02-30" } })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("closingDate must be a date") });
    expect(repo.findOrCreateForMasterBol).not.toHaveBeenCalled();
  });

  it("refuses a save over a value changed since the user saw it, naming it", async () => {
    // Seen empty and read so, but changed by the time the save has its lock - and then as it is read at the start.
    repository.getByIdForCompany.mockResolvedValueOnce(record() as never).mockResolvedValue(record({ vessel: "MSC BELLA" }) as never);
    const save = (vessel: string) => masterJobService.update(JOB, COMPANY, { vessel: "MSC ANNA" }, USER, undefined, { expected: { vessel } });
    await expect(save("")).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("MCZ00000001 was changed meanwhile"), details: { changed: [{ field: "vessel", now: "MSC BELLA" }] } });
    await expect(save("")).rejects.toMatchObject({ code: "aborted", details: { changed: [{ field: "vessel", now: "MSC BELLA" }] } });
    await expect(save("MSC BELLA")).resolves.toMatchObject({ vessel: "MSC ANNA" });
    // A Load Type a colleague chose meanwhile is told as changed, not as locked.
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Consolidation" }) as never);
    await expect(masterJobService.update(JOB, COMPANY, { loadType: "Full Load" }, USER, undefined, { expected: { loadType: "" } })).rejects.toMatchObject({ code: "aborted", details: { changed: [{ field: "loadType", now: "Consolidation" }] } });
  });

  it("asks before a person gives the master job a Master B/L another one has (decision 2)", async () => {
    const manager = { userID: USER, role: "manager" };
    repository.liveByMasterBol.mockResolvedValue({ id: "mj-2", mczNumber: "MCZ00000002" });
    const save = (masterBolNumber: string, options = {}) => masterJobService.update(JOB, COMPANY, { masterBolNumber }, USER, manager, options);
    await expect(save("MEDU 1234567")).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("Master B/L MEDU 1234567 is on MCZ00000002 already"),
      details: { duplicateMasterBol: { id: "mj-2", mczNumber: "MCZ00000002" } },
    });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(repository.liveByMasterBol).toHaveBeenCalledWith(COMPANY, "MEDU 1234567", JOB, TX);
    await expect(save("MEDU 1234567", { confirmDuplicateMasterBol: true })).resolves.toMatchObject({ masterBolNumber: "MEDU 1234567" });
    // Its own, written another way, is no new one.
    repository.getByIdForCompany.mockResolvedValue(record({ masterBolNumber: "MEDU1234567" }) as never);
    await expect(save("medu-1234567")).resolves.toBeTruthy();
  });

  it("keeps the carrier's release on the master job: no shipment is written, and no day still to come is taken (Council Outlay 17, D6)", async () => {
    const release = { originalsReceivedDate: "2026-11-10", telexReleaseReceivedDate: "2026-11-11", deliveryOrderDate: "" };
    await expect(update(release)).resolves.toBeTruthy();
    expect(written()).toEqual({ ...release, deliveryOrderDate: null });
    expect(write).not.toHaveBeenCalled();
    expect(MASTER_JOB_SYNCED_FIELDS).not.toEqual(expect.arrayContaining(["deliveryOrderDate"]));
    await expect(update({ deliveryOrderDate: "2036-01-01" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("Delivery Order can't be a day still to come") });
    await expect(update({ originalsReceivedDate: "10.11.2026" })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("holds the fields to the lists, lengths and days of the screen (MJ30-0346, 0752, 0756, 0945, 3277)", async () => {
    const refused = async (data: Record<string, unknown>, message: string) =>
      expect(update(data)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining(message) });
    await refused({ loadType: "LCL" }, "Load Type must be one of Full Load");
    await refused({ actualArrival: "2036-01-01" }, "ATA can't be later than tomorrow");
    await refused({ estimatedArrival: "2062-01-01" }, "ETA: 2062 is more than 20 years from today");
    await refused({ masterBolNumber: "č".repeat(101) }, "Master B/L is too long (at most 100 characters)");
    await expect(masterJobService.createForMasterBol(COMPANY, "č".repeat(101), USER)).rejects.toMatchObject({ code: "invalid_argument" });
    // One stored before the rules is saved again as it is.
    repository.getByIdForCompany.mockResolvedValue(record({ actualArrival: "2036-01-01", tradeDirection: "Dovoz" }) as never);
    await expect(update({ actualArrival: "2036-01-01", tradeDirection: "Dovoz" })).resolves.toBeTruthy();
    // An air master job's Full Load is called as its page calls it.
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Full Load", freightMode: "Air Freight" }) as never);
    await expect(update({ loadType: "Consolidation" })).rejects.toMatchObject({ message: "Load Type is already Single Shipment and can't be changed" });
  });
});

describe("deleting an empty master job (owner's decision 5)", () => {
  const repo = masterJobRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const costs = vi.mocked(invoicing.invoicingMasterJobCosts);
  beforeEach(() => {
    costs.mockResolvedValue(view() as never);
    count.mockResolvedValue({ costs: 0 });
    repo.deleteEmpty = vi.fn(async () => ({ deleted: true, shipments: 0, documents: 0, undo: UNDO }));
    repo.restoreDeleted = vi.fn(async () => true);
  });
  const count = vi.mocked(invoicing._internalMasterJobCostCount);
  const UNDO = { deletedAt: new Date("2026-12-25T10:00:00Z"), mczNumber: "MCZ00000001", sailingIds: [] };
  const BY = { id: USER, name: "Jan Novák" };
  const view = (over: { lines?: unknown[]; stillCarried?: unknown[]; leftCarrying?: unknown[] } = {}) => ({ lines: over.lines ?? [], split: { stillCarried: over.stillCarried ?? [], leftCarrying: over.leftCarrying ?? [] } });

  it("refuses one a billed shipment that left still carries a share of, and one a warehouse container was made from (decision 10)", async () => {
    costs.mockResolvedValue(view({ stillCarried: [{ jobNumber: "CZLCL00000094" }] }) as never);
    vi.mocked(warehouse._internalContainersOfMasterJobs).mockResolvedValue({ containers: [{ id: "c", masterJobId: JOB, number: "OOLU7000057", gateOutAt: null }] });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't be deleted: CZLCL00000094 left it but is billed and still carries a share of its costs: credit its invoice first; the warehouse container OOLU7000057 was made from it",
    });
    expect(repo.deleteEmpty).not.toHaveBeenCalled();
  });

  it("takes off a share left on a shipment by a failure first", async () => {
    costs.mockResolvedValueOnce(view({ leftCarrying: [{ jobNumber: "CZ1" }] }) as never);
    await masterJobService.deleteEmpty(JOB, COMPANY, USER);
    expect(invoicing._internalMasterJobShipmentLeft).toHaveBeenCalledWith({ masterJobId: JOB });
    expect(repo.deleteEmpty).toHaveBeenCalled();
  });

  it("looks once more after it is deleted: a cost or a container that came at that moment brings it back (MJ30-0431, fault 23)", async () => {
    count.mockImplementation(async () => {
      expect(repo.deleteEmpty).toHaveBeenCalled();
      return { costs: 1 };
    });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("it has 1 cost.") });
    expect(repo.restoreDeleted).toHaveBeenCalledExactlyOnceWith(JOB, COMPANY, BY, UNDO);

    count.mockResolvedValue({ costs: 0 });
    vi.mocked(warehouse._internalContainersOfMasterJobs).mockResolvedValueOnce({ containers: [] }).mockResolvedValue({ containers: [{ id: "c", masterJobId: JOB, number: "OOLU7000057", gateOutAt: null }] });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("OOLU7000057") });
    expect(repo.restoreDeleted).toHaveBeenCalledTimes(2);
  });

  it("is brought back when that look can't be taken", async () => {
    count.mockRejectedValue(new Error("invoicing down"));
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("invoicing down");
    expect(repo.restoreDeleted).toHaveBeenCalledExactlyOnceWith(JOB, COMPANY, BY, UNDO);
  });

  it("says so when its sailing has got another Master Job before it is back", async () => {
    repo.restoreDeleted!.mockResolvedValue(false);
    count.mockResolvedValue({ costs: 1 });
    const off = "It is no longer on its Co-Loading sailing: that one got another Master Job meanwhile.";
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/it has 1 cost\..*[^.]\. It is no longer/) });
    count.mockRejectedValue(new Error("invoicing down"));
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining(off) });
  });

  it("deletes one nothing hangs on, in the caller's company", async () => {
    await masterJobService.deleteEmpty(JOB, COMPANY, USER);
    expect(repo.deleteEmpty).toHaveBeenCalledWith(JOB, COMPANY, BY, undefined);
    expect(repo.restoreDeleted).not.toHaveBeenCalled();
  });

  it("refuses one changed since the caller saw it", async () => {
    repo.deleteEmpty!.mockResolvedValue({ deleted: false, changed: true, shipments: 0, documents: 0 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER, "2026-12-23T08:00:00.000Z")).rejects.toMatchObject({ code: "aborted", message: "MCZ00000001 was changed meanwhile, so it was not deleted" });
  });

  it("refuses one with shipments, costs or documents, saying all it has at once (MJ30-0407)", async () => {
    repo.deleteEmpty!.mockResolvedValue({ deleted: false, shipments: 2, documents: 1 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 is not empty: it has 2 shipments and 1 document. Only a master job with no shipments, costs or documents can be deleted",
    });
    repo.deleteEmpty!.mockClear();
    costs.mockResolvedValue(view({ lines: [{}] }) as never);
    repository.heldBy.mockResolvedValue({ shipments: 1, cancelled: 0, documents: 1 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("it has 1 shipment, 1 cost and 1 document.");
    // Its page counts 0 shipments: the cancelled ones are named as such (MJ31-0511).
    repository.heldBy.mockResolvedValue({ shipments: 3, cancelled: 1, documents: 1 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("it has 2 shipments, 1 cancelled shipment, 1 cost and 1 document.");
    repository.heldBy.mockResolvedValue({ shipments: 1, cancelled: 1, documents: 1 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("it has 1 cancelled shipment, 1 cost and 1 document.");
    expect(repo.deleteEmpty).not.toHaveBeenCalled();
  });

  it("deletes nothing when Invoicing can't say, or the master job is not the company's", async () => {
    costs.mockRejectedValue(new Error("down"));
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("down");
    repository.getByIdForCompany.mockResolvedValue(null as never);
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.deleteEmpty).not.toHaveBeenCalled();
  });
});

// MJ31 fault 89: the Customer Database asks before a company is deleted.
describe("the master jobs that name a company", () => {
  it("are its live ones as Shipper or Consignee, by number; no company for what is no id", async () => {
    const id = "00000000-0000-0000-0000-0000000000e1";
    const namingParty = vi.fn(async () => [{ mczNumber: "MCZ1", shipper: false, consignee: true }, { mczNumber: "MCZ2", shipper: false, consignee: true }]);
    (masterJobRepository as unknown as Record<string, unknown>).namingParty = namingParty;
    expect(await masterJobService.partyUseOf(COMPANY, id)).toEqual({ mczNumbers: ["MCZ1", "MCZ2"], roles: ["Consignee"] });
    expect(namingParty).toHaveBeenCalledWith(COMPANY, id);
    expect(await masterJobService.partyUseOf(COMPANY, "c1")).toEqual({ mczNumbers: [], roles: [] });
    expect(namingParty).toHaveBeenCalledTimes(1);
  });
});

describe("attaching a shipment to a master job", () => {
  const S = "00000000-0000-0000-0000-0000000000c1";
  const OLD = "00000000-0000-0000-0000-0000000000d0";
  const NEW = "00000000-0000-0000-0000-0000000000d1";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;

  // The master job left holds no container of the house unless a test says so.
  const containers = masterJobContainerRepository as unknown as Record<string, ReturnType<typeof vi.fn> | undefined>;
  beforeEach(() => {
    containers.listByMasterJobId = vi.fn(async () => []);
    repository.findByMczNumber.mockResolvedValue(record({ id: NEW }) as never);
  });
  afterEach(() => {
    delete containers.listByMasterJobId;
  });

  it("takes the old master job's container off a house moved to another one, its cargo kept (mock test 4765)", async () => {
    const box = (containerNumber: string, shipmentIds: string[]) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds });
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "", masterJobId: OLD }));
    repository.getByIdForCompany.mockImplementation((async (id: string) => record({ id, loadType: "Consolidation" })) as never);
    containers.listByMasterJobId = vi.fn(async (id: string) =>
      id === OLD ? [box("MSKU1234565", [S, "other"]), box("OOLU1111110", ["other"])] : [box("TGHU7654329", [S])],
    );
    const row = (id: string, containerNumber: string) => ({ id, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "" });
    // The house's own container, which no master job gave it, stays.
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [row("a", "MSKU1234565"), row("b", "CMAU2222220")]);
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await masterJobService.attachShipment(S, "c1", "MCZ00000010", "u1");
    expect(service.setMasterJobInTurn).toHaveBeenCalledWith(TX, expect.objectContaining({ id: S, masterJobId: OLD }), expect.objectContaining({ id: NEW }), "u1");
    expect(write).toHaveBeenCalledWith(S, TX);
    expect(unassign).toHaveBeenCalledWith(OLD, "c1", S);
    const call = service.prepareUpdate.mock.calls[0]!;
    const lines = (call[2] as { containers: { id: string; containerNumber: string }[] }).containers;
    expect(lines.map((c) => c.containerNumber)).toEqual(["TGHU7654329", "CMAU2222220"]);
    // The new master job's container came in place of the old one's.
    expect(call[7]).toEqual({ keepCargoOfRemovedContainers: true, cargoOfRemovedTo: lines[0]!.id, judgedByMasterJob: true });
    unassign.mockRestore();
  });

  it("leaves a Full Load house its container, whatever master job it comes from: it is the house's own", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "", masterJobId: OLD, loadType: "Full Load" }));
    // From a plain MCZ, with the container on its list, onto an MCZFULL one, which takes its containers from the houses.
    repository.getByIdForCompany.mockImplementation((async (id: string) => record({ id, loadType: id === OLD ? "" : "Full Load" })) as never);
    containers.listByMasterJobId = vi.fn(async (id: string) => (id === OLD ? [{ containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", shipmentIds: [S] }] : []));
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [
      { id: "a", containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", teu: "2", packages: "12", packageType: "", grossWeight: "3400", volume: "18.5" },
    ]);
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await masterJobService.attachShipment(S, "c1", "MCZFULL00000010", "u1");
    // The master job's values reach it, its containers are not part of the write.
    expect(service.prepareUpdate).toHaveBeenCalledTimes(1);
    expect(service.prepareUpdate.mock.calls[0]![2]).not.toHaveProperty("containers");
    unassign.mockRestore();
  });

  it("stays where it was when the house refuses the master job's values, and the refusal is the answer", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId: OLD }));
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => []);
    repository.getByIdForCompany.mockImplementation((async (id: string) => record({ id, vessel: "MSC ANNA" })) as never);
    const refused = Object.assign(new Error("tax date can't change"), { code: "failed_precondition" });
    service.prepareUpdate.mockRejectedValue(refused);
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await expect(masterJobService.attachShipment(S, "c1", "MCZ00000010", "u1")).rejects.toBe(refused);
    // Not put on the new master job without its values; still on the old one's containers.
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    expect(unassign).not.toHaveBeenCalled();
    unassign.mockRestore();
  });

  it("refuses a number no master job has (deleted meanwhile), without making a new one", async () => {
    repository.findByMczNumber.mockResolvedValue(null);
    await expect(masterJobService.attachShipment(S, "c1", "MCZFULL00000020", "u1")).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("MCZFULL00000020 was not found") });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
  });

  it("is not taken off another master job than the one the person's screen showed it on (MJ31-1580)", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZ1", masterJobId: NEW }));
    repository.mczNumbersByIds.mockResolvedValue(new Map([[NEW, "MCZ00000005"]]));
    await expect(masterJobService.detachShipment(S, COMPANY, USER, OLD)).rejects.toMatchObject({ code: "aborted", message: "CZ1 was put on MCZ00000005 meanwhile, so nothing was removed: look at it again" });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    // The one it is on, and an old page that names none.
    await masterJobService.detachShipment(S, COMPANY, USER, NEW.toUpperCase());
    await masterJobService.detachShipment(S, COMPANY, USER);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
  });

  it("is taken off by the master job's id in capitals too (MJ30-3339)", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW }) as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZ1", masterJobId: NEW }));
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    const get = vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
    await masterJobService.unlinkShipment(NEW.toUpperCase(), "c1", S, USER);
    expect(service.setMasterJobInTurn).toHaveBeenCalledWith(TX, expect.objectContaining({ id: S }), null, USER);
    expect(get).toHaveBeenCalledWith(NEW, "c1");
    unassign.mockRestore();
    get.mockRestore();
  });

  it("loses the master job's container when it is taken off and keeps the cargo that stood on it (decision 21)", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Consolidation" }) as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZ1", masterJobId: NEW, loadType: "Consolidation", pcs: "", typeOfPackages: "Cartons", totalWeightTons: null, totalVolumeCbm: null }));
    containers.listByMasterJobId = vi.fn(async () => [{ containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [S, "other"] }]);
    const row = (id: string, containerNumber: string, over = {}) => ({ id, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "", ...over });
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [row("a", "MSKU1234565", { packages: "12", packageType: "Pallets", grossWeight: "3400", volume: "18.5" }), row("b", "CMAU2222220")]);
    await masterJobService.detachShipment(S, COMPANY, USER);
    const call = service.prepareUpdate.mock.calls[0]!;
    // Its own container stays; the figures are those it showed with the other, the package type too.
    expect(call[2]).toEqual({ containers: [expect.objectContaining({ id: "b" })], pcs: "12", typeOfPackages: "Pallets", totalWeightTons: "3.4", totalVolumeCbm: "18.5" });
    expect(call[7]).toEqual({ keepCargoOfRemovedContainers: true });
    expect(write).toHaveBeenCalledWith(S, TX);
    expect(masterJobContainerRepository.unassignShipment).toHaveBeenCalledWith(NEW, COMPANY, S, TX);
    // A Full Load's container is the shipment's own.
    service.prepareUpdate.mockClear();
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Full Load" }) as never);
    await masterJobService.detachShipment(S, COMPANY, USER);
    expect(service.prepareUpdate).not.toHaveBeenCalled();
  });

  it("is taken off with what it holds under the lock: cargo lines saved meanwhile are worked out anew", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Consolidation" }) as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZ1", masterJobId: NEW, loadType: "Consolidation" }));
    vi.mocked(cargoItemRepository.listByShipmentIds).mockResolvedValueOnce([]).mockResolvedValue([{ id: "i", pieces: "8" }] as never);
    await masterJobService.detachShipment(S, COMPANY, USER);
    expect(repository.turn).toHaveBeenCalledTimes(2);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(1);
  });

  it("writes the master job's values onto it as a person's write, so its ETA Warehouse/HUB reaches the gate", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "", masterJobId: NEW }));
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Full Load", etaWarehouse: "2026-11-24" }) as never);
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => []);
    await masterJobService.attachShipment(S, COMPANY, "MCZFULL00000010", USER);
    // No container list is sent, so no cargo is asked to stay either.
    expect(service.prepareUpdate).toHaveBeenCalledWith(S, COMPANY, expect.objectContaining({ etaWarehouse: "2026-11-24" }), USER, undefined, "master_job", undefined, { keepCargoOfRemovedContainers: false, judgedByMasterJob: true });
  });

  it("keeps a house's cargo lines when the Master Job takes a container off it (Review 2, the R1-M3 harm by this path)", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId: NEW }));
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Consolidation" }) as never);
    // The house holds two of the Master Job's containers; the Master Job now assigns it only the first.
    const row = (id: string, containerNumber: string) => ({ id, shipmentId: S, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "8", packageType: "Pallets", grossWeight: "1,500", volume: "12.5" });
    (containerRepository as unknown as Record<string, unknown>).listByShipmentIds = vi.fn(async () => [row("c1", "MSKU1234565"), row("c2", "TGHU7654329")]);
    containers.listByMasterJobId = vi.fn(async () => [
      { containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [S] },
      { containerNumber: "TGHU7654329", sealNumber: "", type: "40' HC", shipmentIds: [S] },
    ]);
    shipments.findByMasterJobId = vi.fn(async () => [{ id: S, jobNumber: "CZ00000001" }]);
    const get = vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
    await masterJobService.setContainers(NEW, COMPANY, [
      { containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [S] },
      { containerNumber: "TGHU7654329", sealNumber: "", type: "40' HC", shipmentIds: [] },
    ], USER);
    get.mockRestore();
    const call = service.prepareUpdate.mock.calls[0]!;
    // What stood on the one taken off stays beside the other, on a line with no container.
    expect((call[2] as { containers: { containerNumber: string; packages: string }[] }).containers.map((c) => [c.containerNumber, c.packages])).toEqual([["MSKU1234565", "8"], ["", "8"]]);
    expect(call[7]).toEqual({ keepCargoOfRemovedContainers: true });
  });
});

describe("linking several shipments to a master job at once", () => {
  const S2 = "00000000-0000-0000-0000-0000000000c2";
  const S3 = "00000000-0000-0000-0000-0000000000c3";
  const OLD = "00000000-0000-0000-0000-0000000000d0";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const ship = (id: string, jobNumber: string, over: Record<string, unknown> = {}) => ({
    id,
    jobNumber,
    masterJobId: OLD,
    tradeDirection: "Import",
    department: "",
    actualArrival: null,
    actualDeparture: null,
    ...over,
  });
  const leftShare = vi.mocked(invoicing._internalMasterJobShipmentLeft);
  const link = (ids: string[]) => masterJobService.linkShipments(JOB, COMPANY, ids, USER);

  beforeEach(() => {
    // The master job has arrived; CZ00000002 is invoiced and has no ATA yet, CZ00000003 is not invoiced.
    repository.getByIdForCompany.mockResolvedValue(record({ actualArrival: "2026-11-10" }) as never);
    const rows: Record<string, ReturnType<typeof ship>> = { [S2]: ship(S2, "CZ00000002"), [S3]: ship(S3, "CZ00000003") };
    shipments.getByIdForCompany = vi.fn(async (id: string) => rows[id]);
    service.openInvoicesAmong = vi.fn(async (ids: string[]) => new Set(ids.filter((id) => id === S2)));
    (masterJobContainerRepository as unknown as Record<string, unknown>).listByMasterJobId = vi.fn(async () => []);
    vi.spyOn(masterJobService as never, "joiningUpdate" as never).mockImplementation((async (s: { id: string }) => ({ write: async (tx: unknown) => void (await write(s.id, tx)), finish: async () => {} })) as never);
    vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it("links none of them when one is invoiced and the master job's ATA would change its tax date", async () => {
    await expect(link([S3, S2])).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZ00000002 is already invoiced, so it can't take this master job's ATA / ATD — credit the invoice first; none of the shipments was linked",
      details: { notLinked: { reason: "invoiced", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    // CZ00000003 stays where it was too, on its old master job's containers and costs.
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(leftShare).not.toHaveBeenCalled();
  });

  it("links an invoiced one whose tax date stays as it is, and the others", async () => {
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, id === S2 ? "CZ00000002" : "CZ00000003", id === S2 ? { actualArrival: "2026-11-10" } : {}));
    await link([S3, S2]);
    // Both links and their values are written in the one transaction (MJ30-3349), in the order of their ids.
    expect(repository.turn).toHaveBeenCalledTimes(1);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
    expect(write.mock.calls).toEqual([[S2, TX], [S3, TX]]);
    // They left their old master job, so it gives up their share of its costs.
    expect(leftShare).toHaveBeenCalledWith({ masterJobId: OLD });
  });

  it("names every one in the way by its job number, the deleted ones first (MJ30-1294)", async () => {
    vi.mocked(shipmentRepository.jobNumbersEvenDeleted).mockResolvedValue([{ id: S2, jobNumber: "CZ00000002" }]);
    shipments.getByIdForCompany = vi.fn(async (id: string) => (id === S3 ? ship(S3, "CZ00000003") : undefined));
    await expect(link([S2, S3])).rejects.toMatchObject({
      code: "not_found",
      message: "CZ00000002 was deleted meanwhile, so nothing was linked",
      details: { notLinked: { reason: "deleted", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    expect(shipmentRepository.jobNumbersEvenDeleted).toHaveBeenCalledWith([S2], COMPANY);
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
  });

  it("refuses a person who may not change them, naming all of them (MJ30-1276)", async () => {
    service.mayChangeDetails = vi.fn(async () => false);
    await expect(masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor: { userID: USER, role: "user" } })).rejects.toMatchObject({
      code: "permission_denied",
      details: { notLinked: { reason: "not_allowed", shipments: [{ id: S2, jobNumber: "CZ00000002" }, { id: S3, jobNumber: "CZ00000003" }] } },
    });
  });

  it("refuses those a colleague put on another master job since the person's screen was read (MJ31-1581)", async () => {
    const editor = { userID: USER, role: "manager" };
    service.openInvoicesAmong = vi.fn(async () => new Set());
    service.mayChangeDetails = vi.fn(async () => true);
    repository.mczNumbersByIds.mockResolvedValue(new Map([[OLD, "MCZ00000005"]]));
    const seen = (masterJobId: string | null) => masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor, expected: [{ shipmentId: S2, masterJobId }, { shipmentId: S3, masterJobId: OLD }] });
    await expect(seen(null)).rejects.toMatchObject({
      message: "CZ00000002 was put on MCZ00000005 meanwhile, so nothing was linked",
      details: { notLinked: { reason: "moved", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    await seen(OLD);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
    // Taken off meanwhile, or on this master job already: nothing of a colleague's is undone.
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, "CZ00000002", { masterJobId: id === S2 ? null : JOB }));
    await expect(seen(OTHER)).resolves.toBeTruthy();
  });

  it("asks a person about one that was Short-shipped on this master job, and links it once confirmed (MJ31-1590)", async () => {
    const editor = { userID: USER, role: "manager" };
    service.openInvoicesAmong = vi.fn(async () => new Set());
    service.mayChangeDetails = vi.fn(async () => true);
    vi.mocked(coLoadingSailingRepository.leftBehindOf).mockResolvedValue(new Set([S2]));
    await expect(masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZ00000002 did not sail in the container of MCZ00000001 (Short-shipped), so nothing was linked: confirm it to put it on it",
      details: { notLinked: { reason: "short_shipped", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    await masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor, confirmShortShipped: true });
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
    // Co-Loading's own link asks by itself, naming no editor.
    await link([S2]);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(3);
  });

  it("refuses a shipment of another kind on the master job of a sailing, as Co-Loading does (MJ31-3104)", async () => {
    const editor = { userID: USER, role: "manager" };
    service.openInvoicesAmong = vi.fn(async () => new Set());
    service.mayChangeDetails = vi.fn(async () => true);
    vi.mocked(coLoadingSailingRepository.sailingOfMasterJob).mockResolvedValue({ id: "sail", serviceId: "svc", vessel: "WEEK 51", voyage: "" } as never);
    vi.mocked(coLoadingServiceRepository.get).mockResolvedValue({ id: "svc", mode: "sea_lcl", direction: "import" } as never);
    const kinds: Record<string, Record<string, unknown>> = { [S2]: { freightMode: "Air Freight", loadType: "" }, [S3]: { freightMode: "Sea Freight", loadType: "Consolidation" } };
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, id === S2 ? "CZ00000002" : "CZ00000003", kinds[id]));
    const put = (ids: string[]) => masterJobService.linkShipments(JOB, COMPANY, ids, USER, { editor });
    await expect(put([S2])).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZ00000002 is Air Freight: MCZ00000001 is the Master Job of sailing WEEK 51, which takes only shipments of its own kind, so nothing was linked",
      details: { notLinked: { reason: "does_not_fit", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    kinds[S2] = { freightMode: "Sea Freight", loadType: "Full Load" };
    await expect(put([S2])).rejects.toMatchObject({ message: expect.stringContaining("CZ00000002 is Full Load") });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    await put([S3]);
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(1);
  });

  it("asks a person about a cancelled one, and links it once confirmed (decision 7)", async () => {
    const editor = { userID: USER, role: "manager" };
    service.openInvoicesAmong = vi.fn(async () => new Set());
    service.mayChangeDetails = vi.fn(async () => true);
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, id === S2 ? "CZ00000002" : "CZ00000003", id === S2 ? { status: "Cancelled Shipment" } : {}));
    await expect(masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZ00000002 is cancelled, so nothing was linked: confirm it to put it on MCZ00000001",
      details: { notLinked: { reason: "cancelled", shipments: [{ id: S2, jobNumber: "CZ00000002" }] } },
    });
    expect(service.setMasterJobInTurn).not.toHaveBeenCalled();
    await masterJobService.linkShipments(JOB, COMPANY, [S2, S3], USER, { editor, cancelledConfirmed: true });
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
  });

  it("is worked out anew when a colleague saves a shipment's containers or cargo lines alone meanwhile", async () => {
    service.openInvoicesAmong = vi.fn(async () => new Set());
    const rows = vi.fn().mockResolvedValueOnce([{ id: "a", grossWeight: "100" }]).mockResolvedValue([{ id: "a", grossWeight: "200" }]);
    Object.assign(containerRepository, { listByShipmentIds: rows });
    await link([S2, S3]);
    expect(rows).toHaveBeenCalledWith([S2, S3], COMPANY, TX);
    expect(repository.turn).toHaveBeenCalledTimes(2);
    // Nothing was written in the first turn.
    expect(service.setMasterJobInTurn).toHaveBeenCalledTimes(2);
    vi.mocked(cargoItemRepository.listByShipmentIds).mockResolvedValueOnce([]).mockResolvedValue([{ id: "i" }] as never);
    await link([S2, S3]);
    expect(repository.turn).toHaveBeenCalledTimes(4);
  });

  it("asks Invoicing once which ever had an invoice, and looks the person's e-mail up once", async () => {
    const open = { bookingNumber: "", invoicingStatus: "", jobNumberFinal: false, loadType: "Consolidation" };
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Consolidation" }) as never);
    const S4 = "00000000-0000-0000-0000-0000000000c4";
    // The third is booked: its reference is final, so it is not asked about.
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, id === S2 ? "CZLCL00000002" : id === S3 ? "CZLCL00000003" : "CZLCL00000004", { ...open, bookingNumber: id === S4 ? "MAEU1" : "" }));
    service.everInvoicedAmong = vi.fn(async () => new Set([S2]));
    vi.mocked(userEmailOf).mockResolvedValue("a@x.cz");
    service.mayChangeDetails = vi.fn(async (_s: unknown, _u: string, _r: string, emailOf: () => Promise<string>) => (await emailOf()) === "a@x.cz");
    const joining = vi.spyOn(masterJobService as never, "joiningUpdate" as never);
    await masterJobService.linkShipments(JOB, COMPANY, [S2, S3, S4], USER, { editor: { userID: USER, role: "user" } });
    expect(service.everInvoicedAmong).toHaveBeenCalledExactlyOnceWith([S2, S3]);
    expect((joining.mock.calls as unknown[][]).map((c) => c[7])).toEqual([{ hadInvoice: true }, { hadInvoice: false }, {}]);
    expect(service.mayChangeDetails).toHaveBeenCalledTimes(3);
    expect(userEmailOf).toHaveBeenCalledTimes(1);
  });

  it("takes at most 500 at once", async () => {
    await expect(link(Array.from({ length: 501 }, () => S2))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("gives one left behind the master job's values but its vessel and actual days (decision 12)", async () => {
    vi.mocked(coLoadingSailingRepository.leftBehindOf).mockResolvedValue(new Set([S2]));
    repository.getByIdForCompany.mockResolvedValue(record({ vessel: "MSC ANNA", actualArrival: "2026-11-10", pol: "Shanghai (CNSHA)" }) as never);
    const joining = vi.spyOn(masterJobService as never, "joiningUpdate" as never);
    // CZ00000002 is invoiced, but the ATA does not reach it.
    await link([S2, S3]);
    expect((joining.mock.calls as unknown[][]).map((c) => c[2])).toEqual([
      { pol: "Shanghai (CNSHA)" },
      { pol: "Shanghai (CNSHA)", vessel: "MSC ANNA", actualArrival: "2026-11-10" },
    ]);
  });
});

describe("a master job's containers and its shipments' as one save", () => {
  const S = "00000000-0000-0000-0000-0000000000c1";
  const user = { userID: USER, role: "manager" };
  const box = (containerNumber: string, over: Record<string, unknown> = {}) => ({ id: `l-${containerNumber}`, containerNumber, sealNumber: "", type: "40' HC", shipmentIds: [] as string[], ...over });
  const row = (id: string, containerNumber: string, over: Record<string, unknown> = {}) => ({ id, shipmentId: S, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "", ...over });
  const store = (list: unknown[]) => Object.assign(masterJobContainerRepository, { listByMasterJobId: vi.fn(async () => list) });
  const houseHas = (...rows: unknown[]) => Object.assign(containerRepository, { listByShipmentIds: vi.fn(async () => rows) });
  const save = (lines: unknown[], expected?: unknown[], renamed?: { from: string; to: string }[]) => masterJobService.setContainers(JOB, COMPANY, lines as never, USER, user, expected as never, renamed);
  const stored = () => vi.mocked(masterJobContainerRepository.replaceInTurn).mock.calls.at(-1)![3];
  const houseRows = () => (vi.mocked(shipmentService.prepareUpdate).mock.calls.at(-1)![2] as unknown as { containers: Record<string, unknown>[] }).containers;

  beforeEach(() => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ00000001", pcs: "", typeOfPackages: "" }] as never);
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it("refuses a list changed since the page read it, with the one there is; an assignment to a shipment that left is no change", async () => {
    store([box("MSKU1234565", { sealNumber: "WH1", shipmentIds: [S] })]);
    const seen = [box("MSKU1234565", { shipmentIds: [S] })];
    await expect(save([box("MSKU1234565", { type: "20' GP", shipmentIds: [S] })], seen)).rejects.toMatchObject({
      code: "aborted",
      details: { containers: [{ containerNumber: "MSKU1234565", sealNumber: "WH1", shipmentIds: [S] }] },
    });
    expect(masterJobContainerRepository.replaceInTurn).not.toHaveBeenCalled();
    await save([box("MSKU1234565", { sealNumber: "WH2", shipmentIds: [S] })], [box("MSKU1234565", { sealNumber: "WH1", shipmentIds: [S, "gone"] })]);
    expect(stored()).toMatchObject([{ sealNumber: "WH2" }]);
  });

  it("gives a seal to the container whose number was corrected on the shipment, not beside it (SH31-1822)", async () => {
    const history = vi.mocked(shipmentAuditRepository.listByShipmentId).mockResolvedValueOnce([{ oldValue: JSON.stringify([row("c1", "MSKU1234565")]) }] as never);
    store([box("MSKU1234565", { shipmentIds: [S] })]);
    houseHas(row("c1", "TGHU7654329", { packages: "12" }));
    await save([box("MSKU1234565", { sealNumber: "S7", shipmentIds: [S] })]);
    expect(history).toHaveBeenCalledWith(S, COMPANY, ["containers"], expect.any(Number));
    expect(houseRows()).toEqual([expect.objectContaining({ id: "c1", containerNumber: "TGHU7654329", sealNumber: "S7", packages: "12" })]);
  });

  it("lets an old page add, but not take a seal or a container off (MJ30-2624)", async () => {
    store([box("MSKU1234565", { sealNumber: "WH1" })]);
    await expect(save([box("MSKU1234565")])).rejects.toMatchObject({ code: "aborted" });
    await expect(save([])).rejects.toMatchObject({ code: "aborted" });
    await save([box("MSKU1234565", { sealNumber: "WH1" }), box("TGHU7654329", { id: undefined })]);
    expect(stored()).toHaveLength(2);
  });

  it("writes the list and the shipments in one transaction, worked out anew when a seal came meanwhile", async () => {
    let reads = 0;
    houseHas(row("c1", "MSKU1234565"));
    // The second read, under the lock, finds the warehouse's seal.
    Object.assign(masterJobContainerRepository, { listByMasterJobId: vi.fn(async () => [box("MSKU1234565", { sealNumber: reads++ === 0 ? "" : "WH1", shipmentIds: [S] })]) });
    await expect(save([box("MSKU1234565", { type: "20' GP", shipmentIds: [S] })], [box("MSKU1234565", { shipmentIds: [S] })])).rejects.toMatchObject({ code: "aborted" });
    expect(masterJobContainerRepository.replaceInTurn).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();

    store([box("MSKU1234565", { shipmentIds: [S] })]);
    await save([box("MSKU1234565", { type: "20' GP", shipmentIds: [S] })], [box("MSKU1234565", { shipmentIds: [S] })]);
    expect(vi.mocked(masterJobContainerRepository.replaceInTurn).mock.calls.at(-1)![0]).toBe(TX);
    expect(write).toHaveBeenCalledWith(S, TX);
  });

  it("puts the warehouse's seal onto its container alone, tried again over a colleague's save", async () => {
    let reads = 0;
    Object.assign(masterJobContainerRepository, {
      listByMasterJobId: vi.fn(async () => (reads++ === 0 ? [box("MSKU1234565")] : [box("MSKU1234565"), box("TGHU7654329", { sealNumber: "NEW" })])),
    });
    await expect(masterJobService.setContainerSeal(JOB, COMPANY, "msku 123456-5", "WH1", USER)).resolves.toEqual({ previous: "", onShipments: [] });
    expect(stored()).toMatchObject([{ containerNumber: "MSKU1234565", sealNumber: "WH1" }, { containerNumber: "TGHU7654329", sealNumber: "NEW" }]);
    await expect(masterJobService.setContainerSeal(JOB, COMPANY, "OOLU1111110", "WH1", USER)).resolves.toBeNull();
    // The seal it has already: nothing is written.
    vi.mocked(masterJobContainerRepository.replaceInTurn).mockClear();
    await expect(masterJobService.setContainerSeal(JOB, COMPANY, "TGHU7654329", "NEW", USER)).resolves.toEqual({ previous: "NEW", onShipments: [] });
    expect(masterJobContainerRepository.replaceInTurn).not.toHaveBeenCalled();
  });

  it("puts the warehouse's seal onto every shipment of a shared container, also when the first has it already", async () => {
    const S2 = "00000000-0000-0000-0000-0000000000c2";
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Full Load", mczNumber: "MCZFULL00000001" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1" }, { id: S2, jobNumber: "CZ2" }] as never);
    const other = row("c3", "TGHU7654329", { sealNumber: "OWN" });
    houseHas(row("c1", "MSKU1234565", { sealNumber: "WH1" }), row("c2", "MSKU1234565", { shipmentId: S2, sealNumber: "OLD", type: "40' DV", packages: "12" }), other);
    await expect(masterJobService.setContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER)).resolves.toEqual({ previous: "WH1", onShipments: [{ shipmentId: S2, seal: "OLD" }] });
    // Only the one that lacks it is written, and nothing else of its container.
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[0])).toEqual([S2]);
    expect(houseRows()).toEqual([expect.objectContaining({ id: "c2", sealNumber: "WH1", type: "40' DV", packages: "12" })]);
    // Both have it: nothing is written.
    vi.mocked(shipmentService.prepareUpdate).mockClear();
    repository.turn.mockClear();
    houseHas(row("c1", "MSKU1234565", { sealNumber: "WH1" }), row("c2", "MSKU1234565", { shipmentId: S2, sealNumber: "WH1" }), other);
    await masterJobService.setContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER);
    expect(repository.turn).not.toHaveBeenCalled();
    // Another seal goes onto both, and not onto the other container.
    await expect(masterJobService.setContainerSeal(JOB, COMPANY, "MSKU1234565", "WH2", USER)).resolves.toEqual({ previous: "WH1", onShipments: [] });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => (c[2] as unknown as { containers: { id: string; sealNumber: string }[] }).containers.map((l) => [l.id, l.sealNumber]))).toEqual([
      [["c1", "WH2"], ["c3", "OWN"]],
      [["c2", "WH2"]],
    ]);
  });

  it("takes the seal of a voided close off its container alone, and off the shipments that hold it (fault 230)", async () => {
    const S2 = "00000000-0000-0000-0000-0000000000c2";
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1" }, { id: S2, jobNumber: "CZ2" }] as never);
    store([box("MSKU1234565", { sealNumber: "WH1", shipmentIds: [S, S2] }), box("TGHU7654329", { sealNumber: "WH1" })]);
    // The second shipment's own seal was typed there since.
    houseHas(row("c1", "MSKU1234565", { sealNumber: "WH1", packages: "12" }), row("c2", "MSKU1234565", { shipmentId: S2, sealNumber: "TYPED" }));
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "msku 123456-5", "WH1", USER)).resolves.toEqual({ previous: "WH1", onShipments: [] });
    expect(stored()).toMatchObject([{ containerNumber: "MSKU1234565", sealNumber: "" }, { containerNumber: "TGHU7654329", sealNumber: "WH1" }]);
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[0])).toEqual([S]);
    expect(houseRows()).toEqual([expect.objectContaining({ id: "c1", sealNumber: "", packages: "12" })]);
  });

  it("leaves a seal typed on the master job since, also one that came while the old was being taken off; asked again does nothing", async () => {
    let reads = 0;
    Object.assign(masterJobContainerRepository, { listByMasterJobId: vi.fn(async () => [box("MSKU1234565", { sealNumber: reads++ === 0 ? "WH1" : "NEW" })]) });
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER)).resolves.toEqual({ previous: "NEW", onShipments: [] });
    store([box("MSKU1234565")]);
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER)).resolves.toEqual({ previous: "", onShipments: [] });
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "OOLU1111110", "WH1", USER)).resolves.toEqual({ previous: "", onShipments: [] });
    expect(masterJobContainerRepository.replaceInTurn).not.toHaveBeenCalled();
  });

  // MJ31 fault 72: the close wrote its seal over the office's, and its void left none at all.
  it("puts back what the office had there, each shipment's own too, but not onto one that has another by now", async () => {
    const [S2, S3] = ["00000000-0000-0000-0000-0000000000c2", "00000000-0000-0000-0000-0000000000c3"];
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1" }, { id: S2, jobNumber: "CZ2" }, { id: S3, jobNumber: "CZ3" }] as never);
    store([box("MSKU1234565", { sealNumber: "WH1", shipmentIds: [S, S2, S3] }), box("TGHU7654329", { sealNumber: "WH1" })]);
    houseHas(
      row("c1", "MSKU1234565", { sealNumber: "WH1", packages: "12" }),
      row("c2", "MSKU1234565", { shipmentId: S2, sealNumber: "WH1" }),
      row("c3", "MSKU1234565", { shipmentId: S3, sealNumber: "TYPED" }),
    );
    const back = { seal: "OFFICE", onShipments: [{ shipmentId: S2, seal: "OWN" }, { shipmentId: S3, seal: "OWN3" }] };
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER, back)).resolves.toEqual({ previous: "WH1", onShipments: [{ shipmentId: S2, seal: "OWN" }] });
    expect(stored()).toMatchObject([{ containerNumber: "MSKU1234565", sealNumber: "OFFICE" }, { containerNumber: "TGHU7654329", sealNumber: "WH1" }]);
    const written = vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => [c[0], (c[2] as unknown as { containers: { sealNumber: string }[] }).containers.map((l) => l.sealNumber)]);
    expect(written).toEqual([[S, ["OFFICE"]], [S2, ["OWN"]]]);
  });

  it("takes it off every shipment of a Full Load's shared container", async () => {
    const S2 = "00000000-0000-0000-0000-0000000000c2";
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Full Load", mczNumber: "MCZFULL00000001" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1" }, { id: S2, jobNumber: "CZ2" }] as never);
    houseHas(row("c1", "MSKU1234565", { sealNumber: "WH1" }), row("c2", "MSKU1234565", { shipmentId: S2, sealNumber: "WH1" }), row("c3", "TGHU7654329", { sealNumber: "OWN" }));
    await expect(masterJobService.clearContainerSeal(JOB, COMPANY, "MSKU1234565", "WH1", USER)).resolves.toEqual({ previous: "WH1", onShipments: [] });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => (c[2] as unknown as { containers: { id: string; sealNumber: string }[] }).containers.map((l) => [l.id, l.sealNumber]))).toEqual([
      [["c1", ""], ["c3", "OWN"]],
      [["c2", ""]],
    ]);
  });

  it("is worked out anew when a colleague saves a shipment's cargo or dimension lines alone meanwhile", async () => {
    const was = box("MSKU1234565", { shipmentIds: [S] });
    store([was]);
    houseHas(row("c1", "MSKU1234565", { packages: "10", grossWeight: "1000" }));
    vi.mocked(cargoDimensionRepository.listByShipmentIds).mockResolvedValueOnce([]).mockResolvedValue([{ id: "d", containerId: "c1", pieces: "8", weightPerPcKg: "50" }] as never);
    await save([box("MSKU1234565")], [was]);
    expect(repository.turn).toHaveBeenCalledTimes(2);
    // The update worked out from the lines before is not used again.
    expect(shipmentService.prepareUpdate).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps what the shipment's container holds when its number is corrected, by the page's word or the line's id (MJ30-1062)", async () => {
    houseHas(row("c1", "MSKU1234560", { packages: "12", grossWeight: "3400" }));
    const was = box("MSKU1234560", { shipmentIds: [S] });
    store([was]);
    await save([box("MSKU1234565", { id: undefined, shipmentIds: [S] })], [was], [{ from: "MSKU1234560", to: "MSKU1234565" }]);
    expect(houseRows()).toEqual([expect.objectContaining({ id: "c1", containerNumber: "MSKU1234565", packages: "12", grossWeight: "3400" })]);
    // The container plan and Invoicing's cost lines follow it, as the person who corrected it.
    expect(renames.renameContainersInTurn).toHaveBeenLastCalledWith(expect.anything(), { id: JOB, companyId: COMPANY }, new Map([["MSKU1234565", "MSKU1234560"]]), { userId: USER, role: user.role });
    expect(renames.deliverContainerRenames).toHaveBeenCalledExactlyOnceWith(JOB);
    await save([box("MSKU1234565", { id: was.id, shipmentIds: [S] })], [was]);
    expect(houseRows()).toEqual([expect.objectContaining({ id: "c1", containerNumber: "MSKU1234565" })]);
    // Another container in its place is another container: it takes what stood on it, its cargo lines too (MJ31 fault 32).
    await save([box("MSKU1234565", { id: undefined, shipmentIds: [S] })], [was]);
    expect(houseRows()).toEqual([expect.objectContaining({ containerNumber: "MSKU1234565", packages: "12", grossWeight: "3400" })]);
    expect(houseRows()[0]!.id).not.toBe("c1");
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.at(-1)![7]).toMatchObject({ keepCargoOfRemovedContainers: true, cargoOfRemovedTo: houseRows()[0]!.id });
  });

  it("refuses a Full Load container nobody has, and Full Load while one is loose (decision 6)", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ loadType: "Full Load", mczNumber: "MCZFULL00000001" }) as never);
    await expect(save([box("MSKU1234565")])).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZFULL00000001 is a Full Load master job, so every container needs a shipment: assign MSKU1234565 to one or remove it. Nothing was saved",
      details: { unassignedContainers: ["MSKU1234565"] },
    });
    // Nor is one given to a shipment that is not on it.
    await expect(save([box("MSKU1234565", { shipmentIds: ["gone"] })])).rejects.toMatchObject({ code: "aborted" });

    repository.getByIdForCompany.mockResolvedValue(record() as never);
    store([box("MSKU1234565", { shipmentIds: ["gone"] }), box("TGHU7654329", { shipmentIds: [S] })]);
    await expect(update({ loadType: "Full Load" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't become Full Load yet: MSKU1234565 has no shipment. Assign it to one or remove it first",
      details: { unassignedContainers: ["MSKU1234565"] },
    });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
  });

  it("refuses Full Load while a container was taken off the shipment it is assigned to: it would vanish (MJ31-1342)", async () => {
    store([box("MSKU1234565", { shipmentIds: [S] }), box("TGHU7654329", { shipmentIds: [S] })]);
    houseHas(row("c1", "TGHU7654329"));
    await expect(update({ loadType: "Full Load" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 can't become Full Load yet: MSKU1234565 is not on the shipment any more. Add it there again or remove it from Container Details first",
    });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    // One whose number was corrected there is the same container.
    vi.mocked(shipmentAuditRepository.listByShipmentId).mockResolvedValueOnce([{ oldValue: JSON.stringify([row("c2", "MSKU1234565")]) }] as never);
    houseHas(row("c1", "TGHU7654329"), row("c2", "OOLU1111110"));
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZFCL00000001", loadType: "Full Load", freightMode: "Sea Freight", tradeDirection: "Import", bookingNumber: "" }] as never);
    await expect(update({ loadType: "Full Load" })).resolves.toBeTruthy();
  });

  it("refuses to give a container to a shipment that left meanwhile, instead of dropping it in silence (MJ31-1376)", async () => {
    vi.mocked(shipmentRepository.jobNumbersEvenDeleted).mockResolvedValue([{ id: OTHER, jobNumber: "CZ00000003" }]);
    const was = box("MSKU1234565", { shipmentIds: [S] });
    store([was]);
    await expect(save([box("MSKU1234565", { shipmentIds: [S, OTHER] })], [was])).rejects.toMatchObject({
      code: "aborted",
      message: "CZ00000003 is not on the master job any more, so nothing was saved: choose the shipments again and save again",
      details: { containers: [{ containerNumber: "MSKU1234565", shipmentIds: [S] }] },
    });
    expect(masterJobContainerRepository.replaceInTurn).not.toHaveBeenCalled();
    // One it was given to before it left, and one whose number is corrected in the same save, only goes with it.
    const before = box("MSKU1234565", { shipmentIds: [S, OTHER] });
    await save([{ ...before, sealNumber: "S1" }], [before]);
    expect(stored()).toMatchObject([{ sealNumber: "S1", shipmentIds: [S] }]);
    await save([{ ...before, containerNumber: "TGHU7654329" }], [before], [{ from: "MSKU1234565", to: "TGHU7654329" }]);
    expect(stored()).toMatchObject([{ containerNumber: "TGHU7654329", shipmentIds: [S] }]);
  });

  it("asks only for the shipments whose containers change", async () => {
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(false);
    const was = box("MSKU1234565", { shipmentIds: [S] });
    store([was]);
    houseHas(row("c1", "MSKU1234565"));
    const person = { userID: USER, role: "user" };
    await masterJobService.setContainers(JOB, COMPANY, [was, box("TGHU7654329")] as never, USER, person, [was] as never);
    expect(shipmentService.prepareUpdate).not.toHaveBeenCalled();
    await expect(masterJobService.setContainers(JOB, COMPANY, [box("MSKU1234565")] as never, USER, person, [was] as never)).rejects.toMatchObject({ code: "permission_denied" });
  });
});

describe("the master job of a Co-Loading sailing", () => {
  const S = "00000000-0000-0000-0000-0000000000c1";
  const S2 = "00000000-0000-0000-0000-0000000000c2";
  beforeEach(() => {
    vi.mocked(coLoadingSailingRepository.sailingOfMasterJob).mockResolvedValue({ id: "sail", serviceId: "svc", vessel: "WEEK 51", voyage: "" } as never);
    vi.mocked(coLoadingServiceRepository.get).mockResolvedValue({ id: "svc", mode: "sea_lcl", direction: "import" } as never);
  });

  it("stays of the sailing's kind (decision 15), and one that never was may be put right", async () => {
    await expect(update({ tradeDirection: "Export" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("MCZ00000001 is the Master Job of sailing WEEK 51, so nothing was saved") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    await update({ tradeDirection: "Import" });
    repository.getByIdForCompany.mockResolvedValue(record({ freightMode: "Air Freight", tradeDirection: "Export" }) as never);
    await expect(update({ tradeDirection: "Import" })).resolves.toBeTruthy();
  });

  it("does not write its vessel and ATD onto a Short-shipped shipment, nor ask its people for them (decision 12)", async () => {
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1" }, { id: S2, jobNumber: "CZ2" }] as never);
    vi.mocked(coLoadingSailingRepository.leftBehindOf).mockResolvedValue(new Set([S2]));
    await update({ vessel: "MSC ANNA", actualDeparture: "2026-11-10" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[0])).toEqual([S]);
    vi.mocked(shipmentService.prepareUpdate).mockClear();
    await update({ vessel: "MSC BELLA", pod: "Hamburg (DEHAM)" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[2])).toEqual([{ vessel: "MSC BELLA", pod: "Hamburg (DEHAM)" }, { pod: "Hamburg (DEHAM)" }]);
  });

  it("writes vessel and voyage as one where the shipment shows another ship", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ vessel: "MSC ANNA", voyage: "1E" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1", vessel: "MSC ANNA", voyage: "1E" }, { id: S2, jobNumber: "CZ2", vessel: "RT Own", voyage: "9X" }] as never);
    await update({ voyage: "2E" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[2])).toEqual([{ voyage: "2E" }, { voyage: "2E", vessel: "MSC ANNA" }]);
  });

  it("leaves the voyages of its shipments when its vessel is only written otherwise, and blanks them for another ship", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ vessel: "MSC Zofie", voyage: "" }) as never);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([{ id: S, jobNumber: "CZ1", vessel: "MSC Zofie", voyage: "451W" }, { id: S2, jobNumber: "CZ2", vessel: "", voyage: "451W" }] as never);
    await update({ vessel: "MSC ŽOFIE" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[2])).toEqual([{ vessel: "MSC ŽOFIE" }, { vessel: "MSC ŽOFIE" }]);
    vi.mocked(shipmentService.prepareUpdate).mockClear();
    await update({ vessel: "MSC BELLA" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => c[2])).toEqual([{ vessel: "MSC BELLA", voyage: "" }, { vessel: "MSC BELLA" }]);
  });

  it("clears a time alone only on the shipments of the same day, the Short-shipped ones too", async () => {
    repository.getByIdForCompany.mockResolvedValue(record({ closingDate: "2026-12-30", closingTime: "14:00" }) as never);
    const S3 = "00000000-0000-0000-0000-0000000000c3";
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([
      { id: S, jobNumber: "CZ1", closingDate: "2026-12-30", closingTime: "14:00" },
      { id: S2, jobNumber: "CZ2", closingDate: "2026-12-28", closingTime: "10:00" },
      { id: S3, jobNumber: "CZ3", closingDate: "2026-12-28", closingTime: "10:00" },
    ] as never);
    vi.mocked(coLoadingSailingRepository.leftBehindOf).mockResolvedValue(new Set([S3]));
    await update({ closingTime: "" });
    expect(vi.mocked(shipmentService.prepareUpdate).mock.calls.map((c) => [c[0], c[2]])).toEqual([[S, { closingTime: "" }]]);
  });

  describe("a Short-shipped mark taken back", () => {
    const boss = { userID: USER, role: "manager" };
    const house = (over: Record<string, unknown> = {}) => ({ id: S, jobNumber: "CZ1", masterJobId: JOB, tradeDirection: "Export", department: "", vessel: "RT Own", voyage: "9X", actualDeparture: null, actualArrival: null, ...over });
    beforeEach(() => {
      repository.getByIdForCompany.mockResolvedValue(record({ vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10", actualArrival: null, pol: "Shanghai (CNSHA)" }) as never);
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house()) });
      vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    });

    it("gives the shipment the vessel, voyage, ATD and ATA the master job has, in one write", async () => {
      await expect(masterJobService.giveBoxFacts(S, COMPANY, boss)).resolves.toBeNull();
      expect(shipmentService.prepareUpdate).toHaveBeenCalledExactlyOnceWith(S, COMPANY, { vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10" }, USER, undefined, "master_job", undefined, { judgedByMasterJob: true, invoiced: false });
      expect(repository.turn).toHaveBeenCalledWith(JOB, COMPANY, [S], expect.any(Function));
      expect(write.mock.calls).toEqual([[S, TX]]);
      expect(finish.mock.calls).toEqual([[S]]);
    });

    it("leaves it the voyage of the same vessel where the master job has none", async () => {
      repository.getByIdForCompany.mockResolvedValue(record({ vessel: "MSC ANNA", voyage: "" }) as never);
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ vessel: "MSC Anna", voyage: "451W" })) });
      await masterJobService.giveBoxFacts(S, COMPANY, boss);
      expect(vi.mocked(shipmentService.prepareUpdate).mock.calls[0]![2]).toEqual({ vessel: "MSC ANNA" });
    });

    it("writes none of them on an invoiced one whose tax date would change, nor for one who may not change it, and says why", async () => {
      vi.mocked(shipmentService.openInvoicesAmong).mockResolvedValue(new Set([S]));
      await expect(masterJobService.giveBoxFacts(S, COMPANY, boss)).resolves.toContain("credit the invoice first");
      vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(false);
      await expect(masterJobService.giveBoxFacts(S, COMPANY, boss)).resolves.toContain("Holiday Cover");
      expect(write).not.toHaveBeenCalled();
      // Its dates are those already: the invoice is not in the way.
      vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ actualDeparture: "2026-11-10" })) });
      vi.mocked(shipmentService.openInvoicesAmong).mockClear();
      await expect(masterJobService.giveBoxFacts(S, COMPANY, boss)).resolves.toBeNull();
      expect(write).toHaveBeenCalledTimes(1);
    });

    it("takes back what the box gave one that did not sail in it, in one write, and says what", async () => {
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10", status: "Booked [IMP]" })) });
      await expect(masterJobService.takeBoxFactsBack(S, COMPANY, boss)).resolves.toEqual({ why: null, was: { vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10" }, ownVessel: "" });
      expect(shipmentService.prepareUpdate).toHaveBeenCalledExactlyOnceWith(S, COMPANY, { vessel: "", voyage: "", actualDeparture: null }, USER, undefined, "master_job", undefined, { judgedByMasterJob: true, invoiced: false });
      expect(write.mock.calls).toEqual([[S, TX]]);
      expect(finish.mock.calls).toEqual([[S]]);
    });

    it("takes nothing back from one with values of its own, a cancelled one, or an invoiced one whose tax date would go", async () => {
      await expect(masterJobService.takeBoxFactsBack(S, COMPANY, boss)).resolves.toMatchObject({ why: null, was: {} });
      const sailed = { vessel: "MSC ANNA", voyage: "1000Y", actualDeparture: "2026-11-10" };
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ ...sailed, status: "Cancelled Shipment" })) });
      await expect(masterJobService.takeBoxFactsBack(S, COMPANY, boss)).resolves.toMatchObject({ why: null, was: {} });
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ ...sailed, status: "Booked [EXP]" })) });
      vi.mocked(shipmentService.openInvoicesAmong).mockResolvedValue(new Set([S]));
      await expect(masterJobService.takeBoxFactsBack(S, COMPANY, boss)).resolves.toMatchObject({ why: expect.stringContaining("credit the invoice first"), was: {} });
      expect(write).not.toHaveBeenCalled();
    });

    it("names the vessel it keeps when only its dates were the box's (MJ32-6579)", async () => {
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ vessel: "OLD SHIP", voyage: "9W", actualDeparture: "2026-11-10", status: "Booked [IMP]" })) });
      await expect(masterJobService.takeBoxFactsBack(S, COMPANY, boss)).resolves.toEqual({ why: null, was: { actualDeparture: "2026-11-10" }, ownVessel: "OLD SHIP 9W" });
    });

    it("writes nothing on one that is on no master job any more", async () => {
      Object.assign(shipmentRepository, { getByIdForCompany: vi.fn(async () => house({ masterJobId: null })) });
      await expect(masterJobService.giveBoxFacts(S, COMPANY, boss)).resolves.toBeNull();
      expect(repository.turn).not.toHaveBeenCalled();
    });
  });
});

describe("a house leaving a master job whose costs were split (Test Council S1-Q4 (b))", () => {
  const S = "00000000-0000-0000-0000-0000000000c1";
  const OLD = "00000000-0000-0000-0000-0000000000d0";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const split = (written: number, inSync: boolean) => ({ split: { written, inSync, sellingOnInvoices: 0, billedKept: [] } });
  const post = vi.mocked(shipmentCommentRepository.createForCompany);

  beforeEach(() => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZLCL00000299", masterJobId: OLD }));
    vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    repository.getByIdForCompany.mockResolvedValue(record({ id: OLD, mczNumber: "MCZCONSOL00000030", personInCharge: "petra@cto.cz", holidayCover: "" }) as never);
    vi.mocked(companyUsers).mockResolvedValue([{ id: "u-petra", email: "petra@cto.cz", displayName: "Petra" }]);
  });

  afterEach(() => vi.restoreAllMocks());

  it("asks the master job's Handled By to process the split again, in the chat of the house that left, as the one who took it off", async () => {
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(3, false) as never);
    await masterJobService.detachShipment(S, COMPANY, USER);
    // Its share is taken off first: what the split still holds is read after that.
    expect(invoicing._internalMasterJobShipmentLeft).toHaveBeenCalledWith({ masterJobId: OLD });
    expect(invoicing.invoicingMasterJobCosts).toHaveBeenCalledWith({ masterJobId: OLD });
    expect(post).toHaveBeenCalledWith(COMPANY, {
      shipmentId: S,
      authorId: USER,
      message: expect.stringContaining("CZLCL00000299 left Master Job MCZCONSOL00000030, whose costs were split into shares."),
      mentionedUserIds: ["u-petra"],
    });
  });

  it("says nothing when the costs were never split, or the split still holds without it", async () => {
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(0, false) as never);
    await masterJobService.detachShipment(S, COMPANY, USER);
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(4, true) as never);
    await masterJobService.detachShipment(S, COMPANY, USER);
    expect(post).not.toHaveBeenCalled();
  });

  it("takes the house off all the same when the split cannot be read, and writes as the company when no person is named", async () => {
    vi.mocked(invoicing.invoicingMasterJobCosts).mockRejectedValue(new Error("invoicing down"));
    await masterJobService.detachShipment(S, COMPANY);
    expect(service.setMasterJobInTurn).toHaveBeenCalledWith(TX, expect.objectContaining({ id: S, masterJobId: OLD }), null, "u-system");
    expect(post).not.toHaveBeenCalled();
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(2, false) as never);
    await masterJobService.detachShipment(S, COMPANY);
    expect(post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ authorId: "u-system" }));
  });

  it("asks the same of one Short-shipped but kept on it, and of one back in the box, in its own words", async () => {
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(3, false) as never);
    const house = { id: S, jobNumber: "CZLCL00000299" };
    await masterJobService.splitFollowsBox(OLD, COMPANY, [house], "left_behind", USER);
    await masterJobService.splitFollowsBox(OLD, COMPANY, [house], "back_in_box", USER);
    const said = post.mock.calls.map((c) => c[1].message);
    expect(said[0]).toContain("CZLCL00000299 is Short-shipped: it did not go in the box of Master Job MCZCONSOL00000030");
    expect(said[1]).toContain("CZLCL00000299 is in the box of Master Job MCZCONSOL00000030 again");
    for (const m of said) expect(m).toContain("Process the split again on MCZCONSOL00000030's Costs Breakdown.");
  });

  it("asks for a handling agent's mark too, whose account may read neither our costs nor our users", async () => {
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(3, false) as never);
    const usersRead = vi.mocked(companyUsers).mock.calls.length;
    await masterJobService.splitFollowsBox(OLD, COMPANY, [{ id: S, jobNumber: "CZLCL00000299" }], "left_behind", USER, "agent");
    const company = { userID: "u-system", companyID: COMPANY, role: "user" };
    expect(invoicing.invoicingMasterJobCosts).toHaveBeenLastCalledWith({ masterJobId: OLD }, { authData: company });
    expect(vi.mocked(companyUsers).mock.calls.slice(usersRead)).toEqual([[company]]);
    expect(post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ authorId: USER, mentionedUserIds: ["u-petra"] }));
  });

  it("tags the master job's people, never the one who took the house off", () => {
    const users = [{ id: "u-petra", email: "petra@cto.cz", displayName: "Petra" }, { id: "u-eva", email: "eva@cto.cz", displayName: "" }];
    const notice = resplitNotice({ jobNumber: "CZLCL00000299" }, { mczNumber: "MCZCONSOL00000030", personInCharge: "petra@cto.cz", holidayCover: "eva@cto.cz — Eva" }, users, "u-petra");
    expect(notice.tagged.map((u) => u.id)).toEqual(["u-eva"]);
    expect(notice.message.split("\n")[1]).toBe("Process the split again on MCZCONSOL00000030's Costs Breakdown.");
  });
});

describe("the basics of master jobs (for Accounts Payable)", () => {
  it("are the company's live master jobs among the ids, each id once; ids that are no ids are left out", async () => {
    const found = [{ id: JOB, mczNumber: "MCZ00000006", personInCharge: "jana@firma.cz", holidayCover: "", shipmentIds: [] }];
    repository.basicsByIds.mockResolvedValue(found);
    await expect(masterJobService.basics(COMPANY, [JOB, JOB.toUpperCase(), "MCZ00000006"])).resolves.toEqual(found);
    expect(repository.basicsByIds).toHaveBeenCalledWith(COMPANY, [JOB]);
  });

  it("ask nothing for no ids, and refuse more than 500", async () => {
    await expect(masterJobService.basics(COMPANY, ["nope"])).resolves.toEqual([]);
    await expect(masterJobService.basics(COMPANY, [])).resolves.toEqual([]);
    expect(repository.basicsByIds).not.toHaveBeenCalled();
    const many = Array.from({ length: 501 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    await expect(masterJobService.basics(COMPANY, many)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

// Mock test S21-041: the top bar listed a sea master job's old carrier code by the airport's name.
describe("the main search in master jobs", () => {
  it("names a sea master job's ports by their port name - by its houses' mode when it has none - and an air one's as stored", async () => {
    const old = { masterBolNumber: "", vessel: "", voyage: "", pol: "Shanghai Hongqiao International Apt (CNSHA)", pod: "Hamburg (DEHAM)" };
    repository.searchMain.mockResolvedValue({
      rows: [
        { ...old, id: "m1", mczNumber: "MCZ00000001", freightMode: "Sea Freight" },
        { ...old, id: "m2", mczNumber: "MCZ00000002", freightMode: "" },
        { ...old, id: "m3", mczNumber: "MCZ00000003", freightMode: "Air Freight" },
      ],
      total: 3,
    } as never);
    repository.shipmentCounts.mockResolvedValue(new Map([["m1", 2]]));
    vi.mocked(masterJobHouseKindsRepository.ofMasterJobs).mockResolvedValue(new Map([["m2", [{ loadType: "Full Load", freightMode: "Sea Freight", tradeDirection: "Import", status: "Booked" }]]]));
    const { items } = await masterJobService.searchMain(COMPANY, "shanghai", 5);
    expect(items.map((i) => [i.pol, i.pod, i.shipmentCount])).toEqual([
      ["Shanghai (CNSHA)", "Hamburg (DEHAM)", 2],
      ["Shanghai (CNSHA)", "Hamburg (DEHAM)", 0],
      ["Shanghai Hongqiao International Apt (CNSHA)", "Hamburg (DEHAM)", 0],
    ]);
  });
});
