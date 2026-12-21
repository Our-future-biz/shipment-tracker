import { beforeEach, describe, expect, it, vi } from "vitest";

// The Road / Domestic job Trucking asks for: written through the shipment service (stood in for here).
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { usersList: vi.fn() } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { getByIdForCompany: vi.fn(), basicsByIds: vi.fn() } }));
vi.mock("../../services/shipment.service", () => ({
  shipmentService: { create: vi.fn(async () => ({ shipment: { id: "s1", jobNumber: "CZ00000099" } })), softDelete: vi.fn(), update: vi.fn() },
}));

import { auth } from "~encore/clients";
import { shipmentService } from "../../services/shipment.service";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { roadJobService } from "../../services/roadJob.service";
import type { RoadJobInput } from "../../interfaces/interfaces";

const input = (over: Partial<RoadJobInput> = {}): RoadJobInput => ({
  customerId: "00000000-0000-0000-0000-0000000000c1",
  customerName: "Alfa",
  shipper: "Alfa",
  consignee: "Beta",
  pickupAddress: "Alfa, 110 00 Praha",
  pickupSiteId: null,
  pickupPostcode: "11000",
  pickupCountry: "CZ",
  deliveryAddress: "Beta, 602 00 Brno",
  deliverySiteId: null,
  deliveryPostcode: "60200",
  deliveryCountry: "CZ",
  pickupDate: "2026-10-15",
  pickupTime: "",
  plannedDeliveryDate: null,
  cargoDescription: "",
  customerReference: "",
  quoteNumber: null,
  createdBy: "Trucking · Jana Nováková",
  ...over,
});

const created = () => vi.mocked(shipmentService.create).mock.calls.at(-1)![1];

beforeEach(() => vi.clearAllMocks());

describe("a Road / Domestic job for Trucking", () => {
  it("is a Full Load unless Trucking asks for a Consolidation (an LTL consignment)", async () => {
    await roadJobService.create("company", input());
    expect(created()).toMatchObject({ freightMode: "Road Freight", tradeDirection: "Domestic", loadType: "Full Load" });
    await roadJobService.create("company", input({ loadType: "Consolidation" }));
    expect(created()).toMatchObject({ loadType: "Consolidation" });
  });
});

describe("Created By of a road job", () => {
  const JANA = "00000000-0000-0000-0000-0000000000a1";
  const SYSTEM = "00000000-0000-0000-0000-0000000000a2";

  beforeEach(() => {
    // The service identity is no user of the company: the users list leaves it out.
    vi.mocked(auth.usersList).mockResolvedValue({ users: [{ id: JANA, email: "Jana@Firma.cz", displayName: "Jana Nováková" }] } as never);
  });

  it("names the user Trucking acts for by e-mail", async () => {
    await roadJobService.create("company", input(), JANA);
    expect(created()).toMatchObject({ createdBy: "Trucking · jana@firma.cz" });
  });

  it("keeps what Trucking sent for its service identity, where it names no person", async () => {
    await roadJobService.create("company", input({ createdBy: "Trucking · Trucking (system)" }), SYSTEM);
    expect(created()).toMatchObject({ createdBy: "Trucking · Trucking (system)" });
    await roadJobService.create("company", input({ createdBy: "Trucking" }), SYSTEM);
    expect(created()).toMatchObject({ createdBy: "Trucking" });
  });

  it("never stores a name Trucking sent: without a user, or when the users can't be read, it is just Trucking", async () => {
    await roadJobService.create("company", input());
    expect(created()).toMatchObject({ createdBy: "Trucking" });
    await roadJobService.create("company", input(), SYSTEM);
    expect(created()).toMatchObject({ createdBy: "Trucking" });
    vi.mocked(auth.usersList).mockRejectedValue(new Error("auth is unreachable"));
    await roadJobService.create("company", input(), JANA);
    expect(created()).toMatchObject({ createdBy: "Trucking" });
  });
});

describe("Handled By of a road job (D10)", () => {
  const JANA = "00000000-0000-0000-0000-0000000000a1";
  const SYSTEM = "00000000-0000-0000-0000-0000000000a2";

  beforeEach(() => {
    vi.mocked(auth.usersList).mockResolvedValue({ users: [{ id: JANA, email: "Jana@Firma.cz", displayName: "Jana Nováková" }] } as never);
  });

  it("is the signed-in user Trucking acts for, by e-mail: the job is theirs from the start", async () => {
    await roadJobService.create("company", input(), JANA);
    expect(created()).toMatchObject({ personInCharge: "jana@firma.cz", createdBy: "Trucking · jana@firma.cz" });
  });

  it("is nobody for Trucking's service identity, for no user at all, and when the users can't be read", async () => {
    await roadJobService.create("company", input({ createdBy: "Trucking · Trucking (system)" }), SYSTEM);
    expect(created()).not.toHaveProperty("personInCharge");
    await roadJobService.create("company", input());
    expect(created()).not.toHaveProperty("personInCharge");
    vi.mocked(auth.usersList).mockRejectedValue(new Error("auth is unreachable"));
    await roadJobService.create("company", input(), JANA);
    expect(created()).not.toHaveProperty("personInCharge");
  });

  it("tells Trucking when the users could not be read, so it names the booker later; not when no person made the job", async () => {
    expect(await roadJobService.create("company", input(), JANA)).toMatchObject({ handledByUnread: false });
    expect(await roadJobService.create("company", input(), SYSTEM)).toMatchObject({ handledByUnread: false });
    expect(await roadJobService.create("company", input())).toMatchObject({ handledByUnread: false });
    vi.mocked(auth.usersList).mockRejectedValue(new Error("auth is unreachable"));
    expect(await roadJobService.create("company", input(), JANA)).toMatchObject({ handledByUnread: true });
  });
});

describe("taking back a job Trucking made for a consignment it could not save", () => {
  const JOB = "00000000-0000-0000-0000-0000000000a1";
  const COMPANY = "00000000-0000-0000-0000-000000000001";
  beforeEach(() => vi.clearAllMocks());

  it("deletes a job Trucking created, as any job is deleted", async () => {
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue({ id: JOB, createdBy: "Trucking · jana@firma.cz" } as never);
    await roadJobService.retire(COMPANY, JOB, "u1", "user");
    expect(shipmentService.softDelete).toHaveBeenCalledWith(JOB, COMPANY, "u1", "user");
  });

  it("never deletes a job somebody else created, and leaves one already gone", async () => {
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue({ id: JOB, createdBy: "jana@firma.cz" } as never);
    await expect(roadJobService.retire(COMPANY, JOB, "u1", "user")).rejects.toMatchObject({ code: "failed_precondition" });
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue(null);
    await expect(roadJobService.retire(COMPANY, JOB, "u1", "user")).resolves.toBeUndefined();
    expect(shipmentService.softDelete).not.toHaveBeenCalled();
  });
});

describe("the basics of jobs", () => {
  const JOB = "00000000-0000-0000-0000-0000000000a1";
  const COMPANY = "00000000-0000-0000-0000-000000000001";

  it("carry the Person in Charge, the Holiday Cover and the Invoicing Status as stored, with what Trucking reads", async () => {
    const row = {
      id: JOB,
      jobNumber: "CZ00000042",
      customerId: null,
      customer: "Alfa",
      status: "Billing [DOM]",
      tradeDirection: "Domestic",
      freightMode: "Road Freight",
      pickupDate: "2026-10-15",
      plannedDeliveryDate: null,
      department: "Road Department",
      personInCharge: "jana@firma.cz",
      holidayCover: "",
      invoicingStatus: "Invoiced",
      warehouseReceivedDate: null,
      warehouseReleasedDate: null,
    };
    vi.mocked(shipmentRepository.basicsByIds).mockResolvedValue([row]);
    await expect(roadJobService.basics(COMPANY, [JOB, JOB, "no id"])).resolves.toEqual([row]);
    expect(shipmentRepository.basicsByIds).toHaveBeenCalledWith(COMPANY, [JOB]);
  });
});

describe("the booker on a job nobody handles (Council Outlay 16, D18)", () => {
  const JANA = "00000000-0000-0000-0000-0000000000a1";
  const JOB = "00000000-0000-0000-0000-0000000000b1";
  const ROAD = { tradeDirection: "Domestic", department: "Road Department" };
  const job = (personInCharge: string, over: { tradeDirection: string; department: string } = ROAD) =>
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue({ id: JOB, personInCharge, ...over } as never);

  beforeEach(() => {
    vi.mocked(auth.usersList).mockResolvedValue({ users: [{ id: JANA, email: "Jana@Firma.cz", displayName: "Jana Nováková" }] } as never);
  });

  it("becomes its Handled By, only while it is still nobody when it is written", async () => {
    job("");
    await roadJobService.nameHandledBy("company", JOB, JANA);
    const [id, company, data, by, role, , stillHolds] = vi.mocked(shipmentService.update).mock.calls[0]!;
    expect([id, company, data, by, role]).toEqual([JOB, "company", { personInCharge: "jana@firma.cz" }, JANA, undefined]);
    expect(() => stillHolds!({ personInCharge: "" } as never)).not.toThrow();
    expect(() => stillHolds!({ personInCharge: "petr@firma.cz" } as never)).toThrow(expect.objectContaining({ code: "aborted" }));
  });

  it("replaces nobody, and somebody who is no user of the company is not named", async () => {
    job("petr@firma.cz");
    await roadJobService.nameHandledBy("company", JOB, JANA);
    job("");
    await roadJobService.nameHandledBy("company", JOB, "00000000-0000-0000-0000-0000000000a9");
    expect(shipmentService.update).not.toHaveBeenCalled();
  });

  it("names nobody on a job that is not Trucking's: the booker of a delivery truck on a sea job is not that job's Handled By", async () => {
    job("", { tradeDirection: "Import", department: "Operation Department" });
    await roadJobService.nameHandledBy("company", JOB, JANA);
    job("", { tradeDirection: "Export", department: "Operation Department" });
    await roadJobService.nameHandledBy("company", JOB, JANA);
    expect(shipmentService.update).not.toHaveBeenCalled();
    // Either mark of a Trucking job is enough: the Road Department, or Domestic.
    job("", { tradeDirection: "Import", department: "Road Department" });
    await roadJobService.nameHandledBy("company", JOB, JANA);
    job("", { tradeDirection: "Domestic", department: "" });
    await roadJobService.nameHandledBy("company", JOB, JANA);
    expect(shipmentService.update).toHaveBeenCalledTimes(2);
  });

  it("changes nothing when the same call comes a second time, or late: the one named by the first stays", async () => {
    job("");
    await roadJobService.nameHandledBy("company", JOB, JANA);
    // The first call wrote its name; the job as it is read from then on.
    job(vi.mocked(shipmentService.update).mock.calls[0]![2].personInCharge as string);
    await roadJobService.nameHandledBy("company", JOB, JANA);
    await roadJobService.nameHandledBy("company", JOB, JANA);
    expect(shipmentService.update).toHaveBeenCalledTimes(1);
  });

  it("is refused for a job that is not the company's", async () => {
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue(undefined as never);
    await expect(roadJobService.nameHandledBy("company", JOB, JANA)).rejects.toMatchObject({ code: "not_found" });
  });

  it("is refused as unavailable when the users can't be read, so Trucking's outbox sends it again: nobody is not named for an outage", async () => {
    job("");
    vi.mocked(auth.usersList).mockRejectedValue(new Error("auth is unreachable"));
    await expect(roadJobService.nameHandledBy("company", JOB, JANA)).rejects.toMatchObject({ code: "unavailable" });
    expect(shipmentService.update).not.toHaveBeenCalled();
  });
});
