import { beforeEach, describe, expect, it, vi } from "vitest";

// F6: the shipment changes owed to Trucking and the gate, sent after the write's commit as the
// user who made them, settled by the shared outbox delivery.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  trucking: { _internalShipmentChanged: vi.fn() },
  warehouse: { _internalShipmentChanged: vi.fn() },
  invoicing: { _internalShipmentBillingStart: vi.fn(), _internalAgentCharges: vi.fn(), _internalAgentChargesChange: vi.fn(), _internalAgentCost: vi.fn() },
}));
vi.mock("../../repositories/shipmentPushOutbox.repository", () => ({
  shipmentPushOutboxRepository: { enqueue: vi.fn(), claimDue: vi.fn(), markSent: vi.fn(), markRetry: vi.fn(), markFailed: vi.fn() },
}));
const bookingOf = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: { getOfCompany: bookingOf } }));
const chargesOf = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ coLoadingAgentQueueRepository: { chargesOf } }));
const changeOf = vi.hoisted(() => vi.fn());
const told = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingAgentChange.repository", () => ({ coLoadingAgentChangeRepository: { get: changeOf } }));
const chargeOf = vi.hoisted(() => vi.fn());
const lateOf = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingAgentCharge.repository", () => ({ coLoadingAgentChargeRepository: { get: chargeOf, setAfterInvoicing: lateOf } }));
vi.mock("../../repositories/coLoadingAgentRecord.repository", () => ({ coLoadingAgentRecordRepository: { add: told } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: { getByIdForCompany: vi.fn() } }));
vi.mock("../../../../lib/outbox/shipmentUpdateAs", () => ({ actingAuthNow: vi.fn() }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ userID: "svc", companyID: companyId, role: "user" })) }));

import { invoicing, trucking, warehouse } from "~encore/clients";
import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { actingAuthNow } from "../../../../lib/outbox/shipmentUpdateAs";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { shipmentPushOutboxRepository } from "../../repositories/shipmentPushOutbox.repository";
import { deliverShipmentPushes } from "../../services/shipmentPush.service";

const outbox = vi.mocked(shipmentPushOutboxRepository);
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const JAN = { userID: "jan", companyID: COMPANY, role: "manager" };
const changes = { pickupDate: { from: "2026-11-18", to: "2026-11-19" } };
const owed = (target: "trucking" | "warehouse" | "invoicing", over: Record<string, unknown> = {}) =>
  ({ id: `row-${target}`, companyId: COMPANY, shipmentId: SHIPMENT, target, changes, actingUserId: "jan", actingRole: "manager", attempts: 1, ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(actingAuthNow).mockResolvedValue(JAN);
  vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue({ pickupDate: "2026-11-19" } as never);
  vi.mocked(trucking._internalShipmentChanged).mockResolvedValue({ kept: [] });
  vi.mocked(warehouse._internalShipmentChanged).mockResolvedValue({ kept: ["WCZ1 plate: the gate stamped the vehicle already"] });
});

describe("passing a shipment's change on", () => {
  it("sends each row to its side as the user who made the change, and settles it as sent - what a side kept is only logged", async () => {
    outbox.claimDue.mockResolvedValueOnce([owed("trucking"), owed("warehouse")]).mockResolvedValue([]);
    await expect(deliverShipmentPushes(SHIPMENT)).resolves.toMatchObject({ sent: 2, retry: 0, failed: 0 });
    expect(outbox.claimDue).toHaveBeenCalledWith(expect.any(Number), SHIPMENT);
    expect(trucking._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes }, { authData: JAN });
    expect(warehouse._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes }, { authData: JAN });
    expect(outbox.markSent).toHaveBeenCalledTimes(2);
  });

  // An import service's cargo was asked for off any sailing: its money is on the agent's queue.
  it("finds the charges of cargo confirmed from the agent's queue", async () => {
    const charges = [{ type: "collectable", what: "Pick-up", amount: 50, currency: "USD" }];
    outbox.claimDue.mockResolvedValueOnce([owed("invoicing", { changes: { agentCharges: { from: "", to: "cargo-1" } } })]).mockResolvedValue([]);
    bookingOf.mockResolvedValue(null);
    chargesOf.mockResolvedValue({ id: "cargo-1", shipmentId: SHIPMENT, agentCustomerId: "agent", charges });
    await deliverShipmentPushes(SHIPMENT);
    expect(chargesOf).toHaveBeenCalledWith("cargo-1", COMPANY);
    expect(invoicing._internalAgentCharges).toHaveBeenCalledWith({ shipmentId: SHIPMENT, bookingId: "cargo-1", agentId: "agent", charges }, { authData: JAN });
  });

  // Council Outlay 18, M3: the agent's own charge, accepted by a manager.
  it("puts an accepted charge of the agent's on the job as a cost, once it is accepted and the job is there, and tells our people when the job was invoiced meanwhile", async () => {
    const charge = { id: "c1", status: "accepted", shipmentId: SHIPMENT, serviceId: "lane", agentCustomerId: "agent", sailingId: "s1", code: "cfs_origin", what: "CFS", amount: "60.00", currency: "USD" };
    const send = async (over: object, outcome: string) => {
      outbox.claimDue.mockResolvedValueOnce([owed("invoicing", { changes: { agentCost: { from: "", to: "c1" } } })]).mockResolvedValue([]);
      chargeOf.mockResolvedValue({ ...charge, ...over });
      vi.mocked(invoicing._internalAgentCost).mockResolvedValue({ outcome } as never);
      await deliverShipmentPushes(SHIPMENT);
    };
    await send({}, "written");
    expect(chargeOf).toHaveBeenCalledWith("c1", COMPANY);
    expect(invoicing._internalAgentCost).toHaveBeenCalledWith({ shipmentId: SHIPMENT, chargeId: "c1", agentId: "agent", code: "cfs_origin", what: "CFS", amount: 60, currency: "USD", check: false, late: true }, { authData: JAN });
    expect(told).not.toHaveBeenCalled();
    await send({ status: "waiting" }, "written");
    await send({ shipmentId: "another" }, "written");
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValueOnce(null as never);
    await send({}, "written");
    expect(invoicing._internalAgentCost).toHaveBeenCalledTimes(1);
    // One agreed after the invoicing is no news; one invoiced meanwhile is marked so, and said.
    await send({ afterInvoicing: true }, "late");
    expect(told).not.toHaveBeenCalled();
    await send({}, "late");
    expect(lateOf).toHaveBeenCalledWith("c1", COMPANY);
    expect(told).toHaveBeenCalledWith(expect.objectContaining({ did: "unwritten", agentText: "", text: expect.stringContaining("was invoiced meanwhile") }));
    expect(outbox.markSent).toHaveBeenCalledTimes(6);
  });

  // Council Outlay 18, K2: an accepted change of the amounts.
  it("has the job's lines follow an accepted change of the agent's amounts, and tells our people when they could not", async () => {
    const [was, now] = [[{ type: "revenue", what: "Freight", amount: 100, currency: "EUR" }], [{ type: "revenue", what: "Freight", amount: 120, currency: "EUR" }]];
    outbox.claimDue.mockResolvedValueOnce([owed("invoicing", { changes: { agentCharges: { from: "change-1", to: "booking-1" } } })]).mockResolvedValue([]);
    bookingOf.mockResolvedValue({ id: "booking-1", shipmentId: SHIPMENT, charges: now });
    changeOf.mockResolvedValue({ id: "change-1", serviceId: "lane", agentCustomerId: "agent", was: { charges: was }, decidedById: "jan", decidedByName: "Jan" });
    vi.mocked(invoicing._internalAgentChargesChange).mockResolvedValue({ outcome: "written" });
    await deliverShipmentPushes(SHIPMENT);
    expect(invoicing._internalAgentChargesChange).toHaveBeenCalledWith({ shipmentId: SHIPMENT, bookingId: "booking-1", changeId: "change-1", was, charges: now, check: false }, { authData: JAN });
    expect(invoicing._internalAgentCharges).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
    outbox.claimDue.mockResolvedValueOnce([owed("invoicing", { changes: { agentCharges: { from: "change-1", to: "booking-1" } } })]).mockResolvedValue([]);
    vi.mocked(invoicing._internalAgentChargesChange).mockResolvedValue({ outcome: "invoiced" });
    await deliverShipmentPushes(SHIPMENT);
    expect(told).toHaveBeenCalledWith(expect.objectContaining({ did: "unwritten", agentText: "", text: expect.stringContaining("were invoiced meanwhile") }));
  });

  // Co-Loading agent portal, step 5: the booking's money, read when it is sent.
  it("gives Invoicing the charges of the agent booking the job was accepted from, and nothing of another job's or a deleted one's", async () => {
    const row = owed("invoicing", { changes: { agentCharges: { from: "", to: "booking-1" } } });
    const charges = [{ type: "revenue", what: "Freight", amount: 100, currency: "EUR" }];
    outbox.claimDue.mockResolvedValueOnce([row]).mockResolvedValue([]);
    bookingOf.mockResolvedValue({ id: "booking-1", shipmentId: SHIPMENT, charges });
    await deliverShipmentPushes(SHIPMENT);
    expect(bookingOf).toHaveBeenCalledWith("booking-1", COMPANY);
    expect(invoicing._internalAgentCharges).toHaveBeenCalledWith({ shipmentId: SHIPMENT, bookingId: "booking-1", charges }, { authData: JAN });
    expect(invoicing._internalShipmentBillingStart).not.toHaveBeenCalled();
    vi.mocked(invoicing._internalAgentCharges).mockClear();
    bookingOf.mockResolvedValueOnce({ id: "booking-1", shipmentId: "another", charges });
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValue(null);
    outbox.claimDue.mockResolvedValueOnce([row, row]).mockResolvedValue([]);
    await deliverShipmentPushes(SHIPMENT);
    expect(invoicing._internalAgentCharges).not.toHaveBeenCalled();
    expect(outbox.markSent).toHaveBeenCalledTimes(3);
  });

  // system-31 fault 60: sent again days later, the row's own value could be out of date.
  it("carries the shipment's value of now, from the one the other side may still hold; of a deleted shipment the row's own", async () => {
    vi.mocked(shipmentRepository.getByIdForCompany).mockResolvedValueOnce({ pickupDate: "2027-01-04" } as never).mockResolvedValueOnce(null);
    outbox.claimDue.mockResolvedValueOnce([owed("trucking"), owed("warehouse")]).mockResolvedValue([]);
    await deliverShipmentPushes(SHIPMENT);
    expect(shipmentRepository.getByIdForCompany).toHaveBeenCalledWith(SHIPMENT, COMPANY);
    expect(trucking._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes: { pickupDate: { from: "2026-11-18", to: "2027-01-04" } } }, { authData: JAN });
    expect(warehouse._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes }, { authData: JAN });
  });

  it("sends a change of a user who has left since as the company's service identity", async () => {
    vi.mocked(actingAuthNow).mockRejectedValue(APIError.permissionDenied("the acting user no longer exists"));
    outbox.claimDue.mockResolvedValueOnce([owed("trucking")]).mockResolvedValue([]);
    await deliverShipmentPushes();
    expect(trucking._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes }, { authData: { userID: "svc", companyID: COMPANY, role: "user" } });
  });

  it("tries again later when the other side can't be reached, and sends only well-formed changes", async () => {
    vi.mocked(trucking._internalShipmentChanged).mockRejectedValue(APIError.unavailable("down"));
    outbox.claimDue.mockResolvedValueOnce([owed("trucking", { changes: { ...changes, plateNumber: { from: 1 } } })]).mockResolvedValue([]);
    await expect(deliverShipmentPushes()).resolves.toMatchObject({ retry: 1 });
    expect(trucking._internalShipmentChanged).toHaveBeenCalledWith({ shipmentId: SHIPMENT, changes }, expect.anything());
    expect(outbox.markRetry).toHaveBeenCalledWith("row-trucking", 1, "Trucking, the warehouse or Invoicing could not be reached", expect.any(Date));
  });
});

// The billing currency of a job given a customer, or another one: owed to Invoicing in the write's turn, sent after
// the commit and retried while Invoicing (or Customers, which it asks) cannot be reached (SHP-0540).
describe("passing a new customer on to Invoicing", () => {
  const customerRow = (from: string, over: Record<string, unknown> = {}) => owed("invoicing", { changes: { customerId: { from, to: "c-new" } }, ...over });

  it("asks Invoicing to start or follow the billing from the customer the job had, as the user who changed it", async () => {
    outbox.claimDue.mockResolvedValueOnce([customerRow("c-old"), customerRow("", { id: "row-first" })]).mockResolvedValue([]);
    await expect(deliverShipmentPushes(SHIPMENT)).resolves.toMatchObject({ sent: 2 });
    expect(invoicing._internalShipmentBillingStart).toHaveBeenNthCalledWith(1, { shipmentId: SHIPMENT, previousCustomerId: "c-old" }, { authData: JAN });
    expect(invoicing._internalShipmentBillingStart).toHaveBeenNthCalledWith(2, { shipmentId: SHIPMENT, previousCustomerId: null }, { authData: JAN });
    expect(trucking._internalShipmentChanged).not.toHaveBeenCalled();
  });

  it("tries again later while Invoicing cannot follow, instead of losing the change", async () => {
    vi.mocked(invoicing._internalShipmentBillingStart).mockRejectedValueOnce(APIError.unavailable("customers down"));
    outbox.claimDue.mockResolvedValueOnce([customerRow("c-old")]).mockResolvedValue([]);
    await expect(deliverShipmentPushes()).resolves.toMatchObject({ retry: 1 });
    expect(outbox.markRetry).toHaveBeenCalledWith("row-invoicing", 1, "Trucking, the warehouse or Invoicing could not be reached", expect.any(Date));
  });

  it("settles a row that names no customer change without asking Invoicing", async () => {
    outbox.claimDue.mockResolvedValueOnce([owed("invoicing", { changes: {} })]).mockResolvedValue([]);
    await expect(deliverShipmentPushes()).resolves.toMatchObject({ sent: 1 });
    expect(invoicing._internalShipmentBillingStart).not.toHaveBeenCalled();
  });
});
