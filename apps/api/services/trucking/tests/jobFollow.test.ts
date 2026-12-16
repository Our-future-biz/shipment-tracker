import { beforeEach, describe, expect, it, vi } from "vitest";

// TRC-2927 / TRC-2928: a job renamed in Shipments (its letters follow the Load Type) kept its old number
// on Trucking's consignments, labels and transport order. And TRC-2676 / TRC-2678: Shipments asks which
// consignments of a job are still in work before it cancels the job or changes its customer.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ shipments: { _internalShipmentBasics: vi.fn() } }));
const TX = vi.hoisted(() => ({ fake: "tx" }));
vi.mock("../db/db", () => ({ db: {}, inTx: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(TX)) }));
vi.mock("../repositories/consignmentJobNumber.repository", () => ({ followJobNumber: vi.fn() }));
vi.mock("../repositories/event.repository", () => ({ appendEvent: vi.fn() }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jan Novák") }));
vi.mock("../repositories/consignment.repository", () => ({ consignmentRepository: { list: vi.fn() } }));
vi.mock("../repositories/trip.repository", () => ({ tripRepository: { find: vi.fn() } }));
vi.mock("../services/consignment.service", () => ({ consignmentService: { followJobPickupDate: vi.fn() } }));
vi.mock("../services/trip.service", () => ({ tripService: { followJobPlate: vi.fn() } }));
vi.mock("../services/truckingSwitch.service", () => ({ truckingSwitchService: { of: vi.fn() } }));

import { shipments } from "~encore/clients";
import { followJobNumber } from "../repositories/consignmentJobNumber.repository";
import { appendEvent } from "../repositories/event.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { truckingSwitchService } from "../services/truckingSwitch.service";
import { shipmentChangesService } from "../services/shipmentChanges.service";
import { heldBy, jobConsignmentsService } from "../services/jobConsignments.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const jan = { userID: "jan", companyID: COMPANY, role: "user" };
const renamed = { jobNumber: { from: "CZROAD00000035", to: "CZPROJECT00000035" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(consignmentRepository.list).mockResolvedValue([]);
});

describe("a job renamed in Shipments", () => {
  it("puts the job's number as Shipments has it now on its consignments, each with a line in its history", async () => {
    // Renamed again meanwhile: the number read now wins over the message's copy.
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZFCL00000035" }] } as never);
    vi.mocked(followJobNumber).mockResolvedValue([{ id: "c1", ref: "TCZ2026000035", tripId: "t1", from: "CZROAD00000035" }]);
    await expect(shipmentChangesService.follow(jan, SHIPMENT, renamed)).resolves.toEqual({ kept: [] });
    expect(shipments._internalShipmentBasics).toHaveBeenCalledWith({ ids: [SHIPMENT] }, { authData: jan });
    expect(followJobNumber).toHaveBeenCalledWith(TX, COMPANY, SHIPMENT, "CZFCL00000035");
    expect(appendEvent).toHaveBeenCalledWith(TX, COMPANY, {
      kind: "consignment_updated",
      consignmentId: "c1",
      tripId: "t1",
      byUserId: "jan",
      byName: "Jan Novák",
      payload: { changes: { jobNumber: { before: "CZROAD00000035", after: "CZFCL00000035" } }, summary: "Job CZROAD00000035 was renamed CZFCL00000035 in Shipments" },
    });
  });

  it("changes nothing a second time, and nothing for a job deleted meanwhile", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZPROJECT00000035" }] } as never);
    vi.mocked(followJobNumber).mockResolvedValue([]);
    await shipmentChangesService.follow(jan, SHIPMENT, renamed);
    expect(appendEvent).not.toHaveBeenCalled();
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [] } as never);
    vi.mocked(followJobNumber).mockClear();
    await shipmentChangesService.follow(jan, SHIPMENT, renamed);
    expect(followJobNumber).not.toHaveBeenCalled();
  });

  it("asks Shipments nothing for a change without a rename", async () => {
    await shipmentChangesService.follow(jan, SHIPMENT, { pickupDate: { from: "2026-12-14", to: "2026-12-15" } });
    expect(shipments._internalShipmentBasics).not.toHaveBeenCalled();
  });
});

describe("a job's consignments still in work, for Shipments", () => {
  const row = (ref: string, over: Record<string, unknown> = {}) => ({ ref, customerId: "alfa", customerName: "Alfa", cancelledAt: null, deliveredAt: null, readyToBillAt: null, ...over });

  // A delivered one not Ready to bill would be billed at the old customer's price: listed, marked delivered (Shipments
  // lets it hold a new customer, not a cancel). Cancelled and Ready to bill ones are done with.
  it("lists those not cancelled and not Ready to bill, each saying whether it is delivered", async () => {
    vi.mocked(truckingSwitchService.of).mockResolvedValue({ mode: "on", cutoverDay: "", pilotUserIds: [], everOn: true });
    vi.mocked(consignmentRepository.list).mockResolvedValue([
      row("TCZ3"),
      row("TCZ1", { cancelledAt: new Date() }),
      row("TCZ2", { deliveredAt: new Date() }),
      row("TCZ4", { deliveredAt: new Date(), readyToBillAt: new Date() }),
      row("TCZ0"),
    ] as never);
    await expect(jobConsignmentsService.liveOf(COMPANY, SHIPMENT)).resolves.toEqual([
      { ref: "TCZ0", customerId: "alfa", customerName: "Alfa", delivered: false },
      { ref: "TCZ2", customerId: "alfa", customerName: "Alfa", delivered: true },
      { ref: "TCZ3", customerId: "alfa", customerName: "Alfa", delivered: false },
    ]);
    expect(consignmentRepository.list).toHaveBeenCalledWith(COMPANY, { shipmentId: SHIPMENT });
  });

  it("holds by the status: in work, delivered and not billed, or nothing (cancelled, Ready to bill)", () => {
    const at = new Date();
    expect(heldBy({ cancelledAt: null, deliveredAt: null, readyToBillAt: null })).toBe("work");
    expect(heldBy({ cancelledAt: null, deliveredAt: at, readyToBillAt: null })).toBe("delivered");
    expect(heldBy({ cancelledAt: null, deliveredAt: at, readyToBillAt: at })).toBeNull();
    expect(heldBy({ cancelledAt: at, deliveredAt: null, readyToBillAt: null })).toBeNull();
  });

  it("has none for a company that never worked in Trucking, or an id that is none", async () => {
    vi.mocked(truckingSwitchService.of).mockResolvedValue({ mode: "off", cutoverDay: "", pilotUserIds: [] });
    await expect(jobConsignmentsService.liveOf(COMPANY, SHIPMENT)).resolves.toEqual([]);
    await expect(jobConsignmentsService.liveOf(COMPANY, "not-an-id")).resolves.toEqual([]);
    expect(consignmentRepository.list).not.toHaveBeenCalled();
  });

  it("holds nothing for a company switched Off again after its pilot, or before its cut-over day: nobody could cancel the consignment", async () => {
    vi.mocked(consignmentRepository.list).mockResolvedValue([row("TCZ1")] as never);
    vi.mocked(truckingSwitchService.of).mockResolvedValue({ mode: "off", cutoverDay: "", pilotUserIds: [], everOn: true });
    await expect(jobConsignmentsService.liveOf(COMPANY, SHIPMENT)).resolves.toEqual([]);
    vi.mocked(truckingSwitchService.of).mockResolvedValue({ mode: "on", cutoverDay: "2999-01-01", pilotUserIds: [] });
    await expect(jobConsignmentsService.liveOf(COMPANY, SHIPMENT)).resolves.toEqual([]);
    expect(consignmentRepository.list).not.toHaveBeenCalled();
  });
});
