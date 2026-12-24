import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The MBL Shipper / Consignee of a master job, linked to the Customer Database: run against
// stand-ins for the repositories, the shipment service and the customers service.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn() },
  // The master job's split as Invoicing has it, read after a house left it (Test Council S1-Q4).
  invoicing: { _internalMasterJobShipmentLeft: vi.fn(), invoicingMasterJobCosts: vi.fn() },
}));
// The line asking to process the split again goes into the leaving house's chat.
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async (companyID: string) => ({ userID: "u-system", companyID, role: "user" }) }));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../../repositories/cargoDimension.repository", () => ({ cargoDimensionRepository: { listByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../repositories/cargoItem.repository", () => ({ cargoItemRepository: { listByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../repositories/masterJob.repository", () => ({
  masterJobRepository: { getByIdForCompany: vi.fn(), updateForCompany: vi.fn(), shipmentCounts: vi.fn(), basicsByIds: vi.fn(), findByMczNumber: vi.fn(), searchMain: vi.fn() },
}));
vi.mock("../../repositories/masterJobContainer.repository", () => ({ masterJobContainerRepository: {} }));
vi.mock("../../repositories/masterJobHouseKinds.repository", () => ({ masterJobHouseKindsRepository: { ofMasterJobs: vi.fn(async () => new Map()) } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { findByMasterJobId: vi.fn() } }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: {} }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: { update: vi.fn(), isInvoiced: vi.fn(), mayChangeDetails: vi.fn() } }));
// The company's users and the signed-in one's e-mail, which the auth service answers.
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: vi.fn(), userEmailOf: vi.fn() }));
vi.mock("../../lib/userName", () => ({ userNameOf: vi.fn(async () => "Jan Novák") }));

import { customers, invoicing } from "~encore/clients";
import { shipmentCommentRepository } from "../../repositories/shipmentComment.repository";
import { resplitNotice } from "../../lib/masterJobResplit";
import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { companyUsers, userEmailOf } from "../../../../lib/companyUsers";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { containerRepository } from "../../repositories/container.repository";
import { masterJobContainerRepository } from "../../repositories/masterJobContainer.repository";
import { masterJobHouseKindsRepository } from "../../repositories/masterJobHouseKinds.repository";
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

beforeEach(() => {
  vi.resetAllMocks();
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
  const S = "00000000-0000-0000-0000-0000000000s1";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const consol = record({ mczNumber: "MCZCONSOL00000001", loadType: "Consolidation" });

  it("refuses a CZFCL job on a CZCONSOL master before anything is linked", async () => {
    repository.findByMczNumber.mockResolvedValue(consol as never);
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZFCL00000019", loadType: "Full Load", masterJobId: null }));
    service.linkMasterJob = vi.fn();
    await expect(masterJobService.attachShipment(S, COMPANY, "MCZCONSOL00000001", USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "CZFCL00000019 is Full Load and can't go on MCZCONSOL00000001: MCZCONSOL00000001 is a Consolidation master job - a shipment goes only on a master job of its own Load Type",
    });
    expect(service.linkMasterJob).not.toHaveBeenCalled();
  });

  it("links none of several when one does not fit", async () => {
    repository.getByIdForCompany.mockResolvedValue(consol as never);
    repository.findByMczNumber.mockResolvedValue(consol as never);
    const rows: Record<string, unknown> = {
      s1: { id: "s1", jobNumber: "CZLCL00000089", loadType: "Consolidation", masterJobId: null },
      s2: { id: "s2", jobNumber: "CZFCL00000019", loadType: "Full Load", masterJobId: null },
    };
    shipments.getByIdForCompany = vi.fn(async (id: string) => rows[id]);
    service.linkMasterJob = vi.fn();
    await expect(masterJobService.linkShipments(JOB, COMPANY, ["s1", "s2"], USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(service.linkMasterJob).not.toHaveBeenCalled();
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
            { loadType: "Full Load", freightMode: "Road Freight", status: "Booked" },
            { loadType: "Consolidation", freightMode: "Sea Freight", status: "Cancelled Shipment" },
          ],
        ],
      ]),
    );
    const saved = await update({ vessel: "ONE RELIABILITY" });
    expect(saved.houseFreightMode).toBe("Road Freight");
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
    service.update = vi.fn();
    await expect(update({ loadType: "Consolidation", vessel: "ONE RELIABILITY" })).resolves.toMatchObject({ mczNumber: "MCZCONSOL00000001" });
    expect(written()).not.toHaveProperty("loadType");
    expect(written()).toMatchObject({ vessel: "ONE RELIABILITY" });
    expect(service.update).toHaveBeenCalledWith(S, COMPANY, { vessel: "ONE RELIABILITY" }, USER, undefined, "master_job");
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
    shipments.getByIdForCompany = vi.fn(async () => ({ id: "s2", jobNumber: "CZRAIL00000005", loadType: "Consolidation", freightMode: "Rail Freight", masterJobId: null }));
    service.linkMasterJob = vi.fn();
    await expect(masterJobService.linkShipments(JOB, COMPANY, ["s2"], USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "CZRAIL00000005 is Rail Freight and can't go on MCZCONSOL00000001: MCZCONSOL00000001 is a Sea Freight master job - a shipment goes only on a master job of its own freight mode",
    });
    expect(service.linkMasterJob).not.toHaveBeenCalled();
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
    vi.mocked(shipmentService.isInvoiced).mockResolvedValue(false);
    // The editor is CZ1's Person in Charge only.
    vi.mocked(shipmentService.mayChangeDetails).mockImplementation(async (h) => h.personInCharge === "a@x.cz");
  });

  it("is refused, naming the houses and writing nothing, unless the editor may change every one", async () => {
    await expect(save({ pol: "Hamburg" }, user)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("CZ2") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(shipmentService.update).not.toHaveBeenCalled();
  });

  it("goes through for a manager, and for someone who may change every house", async () => {
    await save({ pol: "Hamburg" }, { userID: USER, role: "manager" });
    expect(shipmentService.update).toHaveBeenCalledTimes(2);
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    await save({ pol: "Bremen" }, user);
    expect(shipmentService.update).toHaveBeenCalledTimes(4);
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
    expect(shipmentService.update).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(shipmentService.update).mock.calls) expect(call[2]).toEqual({ hub: "Prague (CZPRG)" });
    expect(shipmentService.mayChangeDetails).not.toHaveBeenCalled();
  });

  it("holds a date from a house's Tracking tab to every house too, writing nothing when one isn't the person's", async () => {
    await expect(save({ actualArrival: "2026-11-20" }, user)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("CZ2") });
    expect(repository.updateForCompany).not.toHaveBeenCalled();
    expect(shipmentService.update).not.toHaveBeenCalled();
  });

  it("leaves the app's own writes, which name no editor, unchecked", async () => {
    await save({ actualArrival: "2026-11-20" });
    expect(shipmentService.mayChangeDetails).not.toHaveBeenCalled();
    expect(shipmentService.update).toHaveBeenCalledTimes(2);
  });

  it("keeps no Warehouse Received of its own: each house's is set at its own gate, and none is copied onto the houses", () => {
    expect(getTableColumns(masterJobTable)).not.toHaveProperty("warehouseReceivedDate");
    expect(MASTER_JOB_SYNCED_FIELDS).not.toContain("warehouseReceivedDate");
  });

  it("checks every house on its own, before a caller writes anything", async () => {
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("CZ2") });
    vi.mocked(shipmentRepository.findByMasterJobId).mockClear();
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, { userID: USER, role: "manager" })).resolves.toBeUndefined();
    expect(shipmentRepository.findByMasterJobId).not.toHaveBeenCalled();
    vi.mocked(shipmentService.mayChangeDetails).mockResolvedValue(true);
    await expect(masterJobService.assertMayChangeEveryHouse(JOB, COMPANY, user)).resolves.toBeUndefined();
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
    const { cargoDimensionRepository } = await import("../../repositories/cargoDimension.repository");
    vi.mocked(cargoDimensionRepository.listByShipmentIds).mockResolvedValue([]);
    vi.mocked(shipmentRepository.findByMasterJobId).mockResolvedValue([
      { id: "s2", jobNumber: "CZ00000002", houseBolNumber: "GLSL26060963", status: "Cancelled Shipment", totalWeightTons: "1.5", totalVolumeCbm: "2" },
      { id: "s1", jobNumber: "CZ00000001", houseBolNumber: "GLSL26060771", status: "Arrived", totalWeightTons: "3", totalVolumeCbm: "1" },
    ] as never);
    await expect(masterJobService.invoiceHouses(JOB, COMPANY)).resolves.toEqual([
      { shipmentId: "s1", jobNumber: "CZ00000001", houseBolNumber: "GLSL26060771", cancelled: false, freightTon: 3 },
      { shipmentId: "s2", jobNumber: "CZ00000002", houseBolNumber: "GLSL26060963", cancelled: true, freightTon: 2 },
    ]);
    // What a master job's costs are split over stays as it was.
    await expect(masterJobService.houses(JOB, COMPANY)).resolves.toEqual([
      { shipmentId: "s1", jobNumber: "CZ00000001", freightTon: 3 },
      { shipmentId: "s2", jobNumber: "CZ00000002", freightTon: 2 },
    ]);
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
    });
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

  it("is empty without shipments, as before", async () => {
    repo.liveShipmentsByIds = vi.fn(async () => []);
    await masterJobService.create(COMPANY, USER);
    expect(repo.createWithMczNumber).toHaveBeenCalledWith(COMPANY, "anna@cto.cz", {});
  });
});

describe("a master job made or written from a document reading (DR faults 10, 11, 21)", () => {
  const repo = masterJobRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const box = (over: Record<string, unknown> = {}) => ({ containerNumber: "MSKU1234565", sealNumber: "S1", type: "40HC", shipmentIds: [], ...over }) as never;

  beforeEach(() => {
    repo.findOrCreateForMasterBol = vi.fn(async (_c: string, masterBolNumber: string, createdBy: string, values: Record<string, unknown>) => ({ row: record({ masterBolNumber, createdBy, ...values }), reused: false }));
    repo.updateJudged = vi.fn(async (_id: string, _c: string, data: Record<string, unknown>, judge: (now: unknown) => void) => {
      judge(record({ vessel: "MSC BELLA" }));
      return record(data);
    });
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
    repository.getByIdForCompany.mockResolvedValue(record() as never);
    const save = (vessel: string) => masterJobService.update(JOB, COMPANY, { vessel: "MSC ANNA" }, USER, undefined, { expected: { vessel } });
    await expect(save("")).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("MCZ00000001 was changed meanwhile"), details: { changed: [{ field: "vessel", now: "MSC BELLA" }] } });
    await expect(save("MSC BELLA")).resolves.toMatchObject({ vessel: "MSC ANNA" });
  });

  it("refuses containers over a list changed since the page read it, writing nothing", async () => {
    const boxes = masterJobContainerRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
    boxes.listByMasterJobId = vi.fn(async () => [box()]);
    boxes.replaceForMasterJob = vi.fn();
    await expect(masterJobService.setContainers(JOB, COMPANY, [box({ sealNumber: "S2" })], USER, undefined, [])).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("containers changed meanwhile") });
    expect(boxes.replaceForMasterJob).not.toHaveBeenCalled();
  });
});

describe("deleting an empty master job (owner's decision 5)", () => {
  const repo = masterJobRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const costs = vi.mocked(invoicing.invoicingMasterJobCosts);
  beforeEach(() => {
    costs.mockResolvedValue({ lines: [] } as never);
    repo.deleteEmpty = vi.fn(async () => ({ deleted: true, shipments: 0, documents: 0 }));
  });

  it("deletes one nothing hangs on, in the caller's company", async () => {
    await masterJobService.deleteEmpty(JOB, COMPANY, USER);
    expect(repo.deleteEmpty).toHaveBeenCalledWith(JOB, COMPANY, { id: USER, name: "Jan Novák" }, undefined);
  });

  it("refuses one changed since the caller saw it", async () => {
    repo.deleteEmpty!.mockResolvedValue({ deleted: false, changed: true, shipments: 0, documents: 0 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER, "2026-12-23T08:00:00.000Z")).rejects.toMatchObject({ code: "aborted", message: "MCZ00000001 was changed meanwhile, so it was not deleted" });
  });

  it("refuses one with costs before anything else, and one with shipments or documents, saying what it has", async () => {
    repo.deleteEmpty!.mockResolvedValue({ deleted: false, shipments: 2, documents: 1 });
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "MCZ00000001 is not empty: it has 2 shipments and 1 document. Only a master job with no shipments, costs or documents can be deleted",
    });
    repo.deleteEmpty!.mockClear();
    costs.mockResolvedValue({ lines: [{}] } as never);
    await expect(masterJobService.deleteEmpty(JOB, COMPANY, USER)).rejects.toThrow("it has 1 cost.");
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

describe("attaching a shipment to a master job", () => {
  const S = "00000000-0000-0000-0000-0000000000s1";
  const OLD = "00000000-0000-0000-0000-0000000000m0";
  const NEW = "00000000-0000-0000-0000-0000000000m1";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;

  // The master job left holds no container of the house unless a test says so.
  const containers = masterJobContainerRepository as unknown as Record<string, ReturnType<typeof vi.fn> | undefined>;
  beforeEach(() => {
    containers.listByMasterJobId = vi.fn(async () => []);
  });
  afterEach(() => {
    delete containers.listByMasterJobId;
  });

  it("takes the old master job's container off a house moved to another one, its cargo kept (mock test 4765)", async () => {
    const box = (containerNumber: string, shipmentIds: string[]) => ({ containerNumber, sealNumber: "", type: "40' HC", shipmentIds });
    let masterJobId = OLD;
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId }));
    service.linkMasterJob = vi.fn(async () => {
      masterJobId = NEW;
      return { id: S, masterJobId };
    });
    repository.getByIdForCompany.mockImplementation((async (id: string) => record({ id, loadType: "Consolidation" })) as never);
    containers.listByMasterJobId = vi.fn(async (id: string) =>
      id === OLD ? [box("MSKU1234565", [S, "other"]), box("OOLU1111110", ["other"])] : [box("TGHU7654329", [S])],
    );
    const row = (id: string, containerNumber: string) => ({ id, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "" });
    // The house's own container, which no master job gave it, stays.
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [row("a", "MSKU1234565"), row("b", "CMAU2222220")]);
    service.update = vi.fn();
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await masterJobService.attachShipment(S, "c1", "MCZ00000010", "u1");
    const call = service.update.mock.calls[0]!;
    expect((call[2] as { containers: { containerNumber: string }[] }).containers.map((c) => c.containerNumber)).toEqual(["TGHU7654329", "CMAU2222220"]);
    expect(call[7]).toEqual({ keepCargoOfRemovedContainers: true });
    unassign.mockRestore();
  });

  it("leaves a Full Load house its container, whatever master job it comes from: it is the house's own", async () => {
    let masterJobId = OLD;
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId, loadType: "Full Load" }));
    service.linkMasterJob = vi.fn(async () => {
      masterJobId = NEW;
      return { id: S, masterJobId };
    });
    // From a plain MCZ, with the container on its list, onto an MCZFULL one, which takes its containers from the houses.
    repository.getByIdForCompany.mockImplementation((async (id: string) => record({ id, loadType: id === OLD ? "" : "Full Load" })) as never);
    containers.listByMasterJobId = vi.fn(async (id: string) => (id === OLD ? [{ containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", shipmentIds: [S] }] : []));
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [
      { id: "a", containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", teu: "2", packages: "12", packageType: "", grossWeight: "3400", volume: "18.5" },
    ]);
    service.update = vi.fn();
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await masterJobService.attachShipment(S, "c1", "MCZFULL00000010", "u1");
    // The master job's values reach it, its containers are not part of the write.
    expect(service.update).toHaveBeenCalledTimes(1);
    expect(service.update.mock.calls[0]![2]).not.toHaveProperty("containers");
    unassign.mockRestore();
  });

  it("goes back to where it was when the house refuses the master job's values, and the refusal is the answer", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId: OLD }));
    shipments.putOnMasterJob = vi.fn(async (): Promise<unknown> => ({ id: S }));
    shipments.updateForCompany = vi.fn(async () => ({ id: S }));
    service.linkMasterJob = vi.fn(async () => ({ id: S, masterJobId: NEW }));
    const refused = Object.assign(new Error("tax date can't change"), { code: "failed_precondition" });
    const sync = vi.spyOn(masterJobService as never, "syncShipment" as never).mockRejectedValue(refused as never);
    const unassign = vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    await expect(masterJobService.attachShipment(S, "c1", "MCZ00000010", "u1")).rejects.toBe(refused);
    // Not left on the new master job without its values; still on the old one's containers.
    expect(shipments.putOnMasterJob).toHaveBeenCalledWith(S, "c1", OLD);
    expect(shipments.updateForCompany).not.toHaveBeenCalled();
    expect(unassign).not.toHaveBeenCalled();
    // Never back onto one deleted meanwhile: it is on none then.
    shipments.putOnMasterJob.mockResolvedValue("gone");
    await expect(masterJobService.attachShipment(S, "c1", "MCZ00000010", "u1")).rejects.toBe(refused);
    expect(shipments.updateForCompany).toHaveBeenCalledWith(S, "c1", { masterJobId: null });
    sync.mockRestore();
    unassign.mockRestore();
  });

  it("writes the master job's values onto it as a person's write, so its ETA Warehouse/HUB reaches the gate", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId: NEW }));
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Full Load", etaWarehouse: "2026-11-24" }) as never);
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => []);
    service.update = vi.fn();
    await (masterJobService as unknown as { syncShipment: (id: string, c: string, u: string) => Promise<void> }).syncShipment(S, COMPANY, USER);
    // No container list is sent, so no cargo is asked to stay either.
    expect(service.update).toHaveBeenCalledWith(S, COMPANY, expect.objectContaining({ etaWarehouse: "2026-11-24" }), USER, undefined, "master_job", undefined, { keepCargoOfRemovedContainers: false });
  });

  it("keeps a house's cargo lines when the Master Job takes a container off it (Review 2, the R1-M3 harm by this path)", async () => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, masterJobId: NEW }));
    repository.getByIdForCompany.mockResolvedValue(record({ id: NEW, loadType: "Consolidation" }) as never);
    // The house holds two of the Master Job's containers; the Master Job now assigns it only the first.
    const row = (id: string, containerNumber: string) => ({ id, containerNumber, sealNumber: "", type: "40' HC", teu: "2", packages: "", packageType: "", grossWeight: "", volume: "" });
    (containerRepository as unknown as Record<string, unknown>).listByShipmentId = vi.fn(async () => [row("c1", "MSKU1234565"), row("c2", "TGHU7654329")]);
    const containers = masterJobContainerRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
    const before = containers.listByMasterJobId;
    containers.listByMasterJobId = vi.fn(async () => [
      { containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [S] },
      { containerNumber: "TGHU7654329", sealNumber: "", type: "40' HC", shipmentIds: [S] },
    ]);
    containers.replaceForMasterJob = vi.fn(async () => true);
    shipments.findByMasterJobId = vi.fn(async () => [{ id: S, jobNumber: "CZ00000001" }]);
    service.update = vi.fn();
    const get = vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
    await masterJobService.setContainers(NEW, COMPANY, [
      { containerNumber: "MSKU1234565", sealNumber: "", type: "40' HC", shipmentIds: [S] },
      { containerNumber: "TGHU7654329", sealNumber: "", type: "40' HC", shipmentIds: [] },
    ], USER);
    get.mockRestore();
    delete containers.replaceForMasterJob;
    containers.listByMasterJobId = before;
    const call = service.update.mock.calls[0]!;
    expect((call[2] as { containers: { containerNumber: string }[] }).containers.map((c) => c.containerNumber)).toEqual(["MSKU1234565"]);
    expect(call[7]).toEqual({ keepCargoOfRemovedContainers: true });
  });
});

describe("linking several shipments to a master job at once", () => {
  const OLD = "00000000-0000-0000-0000-0000000000m0";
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
    const rows: Record<string, ReturnType<typeof ship>> = { s2: ship("s2", "CZ00000002"), s3: ship("s3", "CZ00000003") };
    shipments.getByIdForCompany = vi.fn(async (id: string) => rows[id]);
    shipments.updateForCompany = vi.fn(async (id: string) => rows[id]);
    service.linkMasterJob = vi.fn(async (id: string) => ({ ...rows[id], masterJobId: JOB }));
    service.isInvoiced = vi.fn(async (id: string) => id === "s2");
    vi.spyOn(masterJobService as never, "containersGivenTo" as never).mockResolvedValue([] as never);
    vi.spyOn(masterJobService as never, "syncShipment" as never).mockResolvedValue(undefined as never);
    vi.spyOn(masterJobService as never, "unassignFromContainers" as never).mockResolvedValue(undefined as never);
    vi.spyOn(masterJobService, "get").mockResolvedValue({} as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it("links none of them when one is invoiced and the master job's ATA would change its tax date", async () => {
    await expect(link(["s3", "s2"])).rejects.toMatchObject({
      code: "failed_precondition",
      message: "CZ00000002 is already invoiced, so it can't take this master job's ATA / ATD — credit the invoice first; none of the shipments was linked",
    });
    // CZ00000003 stays where it was too, on its old master job's containers and costs.
    expect(service.linkMasterJob).not.toHaveBeenCalled();
    expect(shipments.updateForCompany).not.toHaveBeenCalled();
    expect(leftShare).not.toHaveBeenCalled();
  });

  it("links an invoiced one whose tax date stays as it is, and the others", async () => {
    shipments.getByIdForCompany = vi.fn(async (id: string) => ship(id, id === "s2" ? "CZ00000002" : "CZ00000003", id === "s2" ? { actualArrival: "2026-11-10" } : {}));
    await link(["s3", "s2"]);
    expect(service.linkMasterJob).toHaveBeenCalledTimes(2);
    // They left their old master job, so it gives up their share of its costs.
    expect(leftShare).toHaveBeenCalledWith({ masterJobId: OLD });
  });
});

describe("a house leaving a master job whose costs were split (Test Council S1-Q4 (b))", () => {
  const S = "00000000-0000-0000-0000-0000000000s1";
  const OLD = "00000000-0000-0000-0000-0000000000m0";
  const shipments = shipmentRepository as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const service = shipmentService as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const split = (written: number, inSync: boolean) => ({ split: { written, inSync, sellingOnInvoices: 0, billedKept: [] } });
  const post = vi.mocked(shipmentCommentRepository.createForCompany);

  beforeEach(() => {
    shipments.getByIdForCompany = vi.fn(async () => ({ id: S, jobNumber: "CZLCL00000299", masterJobId: OLD }));
    service.unlinkMasterJob = vi.fn(async () => ({ id: S, masterJobId: null }));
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
    expect(service.unlinkMasterJob).toHaveBeenCalledWith(S, COMPANY);
    expect(post).not.toHaveBeenCalled();
    vi.mocked(invoicing.invoicingMasterJobCosts).mockResolvedValue(split(2, false) as never);
    await masterJobService.detachShipment(S, COMPANY);
    expect(post).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ authorId: "u-system" }));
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
    vi.mocked(masterJobHouseKindsRepository.ofMasterJobs).mockResolvedValue(new Map([["m2", [{ loadType: "Full Load", freightMode: "Sea Freight", status: "Booked" }]]]));
    const { items } = await masterJobService.searchMain(COMPANY, "shanghai", 5);
    expect(items.map((i) => [i.pol, i.pod, i.shipmentCount])).toEqual([
      ["Shanghai (CNSHA)", "Hamburg (DEHAM)", 2],
      ["Shanghai (CNSHA)", "Hamburg (DEHAM)", 0],
      ["Shanghai Hongqiao International Apt (CNSHA)", "Hamburg (DEHAM)", 0],
    ]);
  });
});
