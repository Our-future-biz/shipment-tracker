import { beforeEach, describe, expect, it, vi } from "vitest";

// What a handling agent charges us (Council Outlay 18, M3): who sends, who answers, and where an accepted one goes.
const m = vi.hoisted(() => {
  const answered = vi.fn();
  return {
  charge: { get: vi.fn(), settle: vi.fn(), ask: vi.fn(), list: vi.fn(), notOnJob: vi.fn(), moneyBookings: vi.fn(async () => ({ rows: [], more: false })) },
  boxCosts: { list: vi.fn(), listOf: vi.fn(), save: vi.fn() },
  sailings: { get: vi.fn(), agentShipmentsOf: vi.fn(), shipmentsToLink: vi.fn() },
  portal: { bookingAgent: vi.fn(), found: vi.fn(), agentOf: vi.fn(async () => "agent"), servicesOf: vi.fn(async () => [{ id: "lane" }]) },
  record: { add: vi.fn(), answered, answer: async (settle: (tx: object) => Promise<void>, ...of: unknown[]) => { await settle({}); await answered({}, ...of); } },
  shipment: { getById: vi.fn() },
  push: { deliverShipmentPushes: vi.fn(), oweAgentCost: vi.fn() },
  cost: vi.fn(),
  };
});
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ invoicing: { _internalAgentCost: m.cost } }));
vi.mock("../../db/db", () => ({ db: { transaction: (run: (tx: object) => unknown) => run({}) } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana" }));
vi.mock("../../repositories/coLoadingAgentCharge.repository", () => ({ coLoadingAgentChargeRepository: m.charge }));
vi.mock("../../repositories/coLoadingBoxCost.repository", () => ({ BoxCostsChangedMeanwhile: class extends Error {}, coLoadingBoxCostRepository: m.boxCosts }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: m.sailings }));
vi.mock("../../services/coLoadingAgent.service", () => ({ coLoadingAgentService: m.portal }));
vi.mock("../../services/coLoadingAgentLimit", () => ({ dayStart: () => new Date(0), requireUnderDaily: vi.fn(), withDailyLimit: (_of: object, _by: object, run: () => unknown) => run() }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: m.record }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: { get: async () => ({ id: "lane", direction: "import" }) } }));
vi.mock("../../services/coLoadingReadAs", () => ({ readAs: vi.fn() }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: m.shipment }));
vi.mock("../../services/shipmentPush.service", () => m.push);

import { coLoadingAgentChargeService as service } from "../../services/coLoadingAgentCharge.service";

const ID = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const AT = "2027-01-04T10:00:00.000Z";
const boss = { userID: "u1", companyID: "c1", role: "manager" };
const clerk = { ...boss, role: "user" };
const wang = { userID: "a1", companyID: "c1", role: "agent" };
const row = (more: object = {}) => ({ id: ID, companyId: "c1", serviceId: "lane", agentCustomerId: "agent", sailingId: "s1", shipmentId: "job", containerNo: 0, code: "cfs_origin", what: "CFS", amount: "60.00", currency: "USD", status: "waiting", updatedAt: new Date(AT), ...more });
const box = { shipmentId: null, containerNo: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  m.charge.get.mockResolvedValue(row());
  m.charge.settle.mockResolvedValue(true);
  m.charge.ask.mockResolvedValue({ id: "new" });
  m.cost.mockResolvedValue({ outcome: "ok" });
  m.shipment.getById.mockResolvedValue({ jobNumber: "CZ1", status: "Booked" });
  m.sailings.get.mockResolvedValue({ id: "s1", serviceId: "lane", containerCount: 1, stage: "open" });
  m.boxCosts.list.mockResolvedValue([]);
  m.boxCosts.save.mockImplementation(async (...args: unknown[]) => (args.at(-1) as (tx: object) => Promise<void>)({}));
  m.portal.bookingAgent.mockResolvedValue("agent");
  m.portal.found.mockResolvedValue({ row: { id: "s1", vessel: "ANNA", voyage: "1", containerCount: 2 }, service: { id: "lane" } });
  m.sailings.agentShipmentsOf.mockResolvedValue([{ shipmentId: "job" }]);
  m.sailings.shipmentsToLink.mockResolvedValue([{ jobNumber: "CZ1", status: "Booked" }]);
});

describe("the agent charges us", () => {
  const charge = { code: "cfs_origin", what: "CFS", amount: 60, currency: "USD" };
  it("for one of its own shipments on the sailing, or for a container the box has", async () => {
    await service.ask("s1", { shipmentId: "job", containerNo: 0 }, charge, undefined, wang);
    await service.ask("s1", { shipmentId: null, containerNo: 2 }, charge, undefined, wang);
    expect(m.charge.ask.mock.calls.map(([v]) => [v.shipmentId, v.containerNo])).toEqual([["job", 0], [null, 2]]);
    await expect(service.ask("s1", { shipmentId: "theirs", containerNo: 0 }, charge, undefined, wang)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.ask("s1", { shipmentId: null, containerNo: 3 }, charge, undefined, wang)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(m.charge.ask).toHaveBeenCalledTimes(2);
    // Everybody reads the record: no amount in it.
    expect(JSON.stringify(m.record.add.mock.calls.map(([, r]) => r.text))).not.toMatch(/60/);
  });

  it("once for one form, however often it is sent", async () => {
    const send = (more: object = {}, requestId: string | undefined = ID) => service.ask("s1", box, { ...charge, ...more }, requestId, wang);
    await send();
    expect(m.charge.ask.mock.calls[0]![0]).toMatchObject({ requestId: ID });
    const earlier = row({ id: "first", ...box, requestId: ID });
    m.charge.ask.mockResolvedValue({ earlier });
    m.record.add.mockClear();
    expect(await send()).toEqual({ id: "first" });
    expect(m.record.add).not.toHaveBeenCalled();
    // Changed before it was sent again, or taken back meanwhile: said, not passed off as sent.
    await expect(send({ amount: 70 })).rejects.toMatchObject({ code: "failed_precondition" });
    m.charge.ask.mockResolvedValue({ earlier: { ...earlier, status: "withdrawn" } });
    await expect(send()).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(send({}, "not an id")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("for the box is a box cost: its amount is the agent's own and our managers' to read, nobody else's (Council Outlay 19, F12)", async () => {
    m.charge.list.mockResolvedValue([{}, { id: "box", ...box }].map((more) => row({ createdAt: new Date(AT), ...more })));
    const read = async (who: typeof boss) => (await service.money(who, "agent")).charges.map((c) => [c.amount, c.currency, c.amountHidden ?? false]);
    expect(await read(clerk)).toEqual([[60, "USD", false], [0, "", true]]);
    expect(await read(boss)).toEqual([[60, "USD", false], [60, "USD", false]]);
    expect(await read(wang)).toEqual(await read(boss));
  });

  it("takes back its own only", async () => {
    await service.withdraw(ID, AT, wang);
    expect(m.charge.settle).toHaveBeenCalledWith(ID, "c1", AT, { status: "withdrawn" }, { id: "a1", name: "Jana" });
    m.portal.bookingAgent.mockResolvedValue("another");
    await expect(service.withdraw(ID, AT, wang)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("our answer", () => {
  it("is a manager's", async () => {
    await expect(service.accept(ID, AT, "", clerk)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.refuse(ID, AT, "no", clerk)).rejects.toMatchObject({ code: "permission_denied" });
    expect(m.charge.settle).not.toHaveBeenCalled();
  });

  it("puts a shipment's charge among what is owed to Invoicing with its acceptance", async () => {
    await service.accept(ID, AT, "", boss);
    expect(m.push.oweAgentCost).toHaveBeenCalledWith({}, { companyId: "c1", shipmentId: "job", userId: "u1", role: "manager" }, ID);
    expect(m.push.deliverShipmentPushes).toHaveBeenCalledWith("job");
    // Told in the turn that accepts it: both, or neither.
    const [, said] = m.record.answered.mock.calls[0]!;
    expect([said.text.includes("60.00"), said.agentText.includes("60.00 USD")]).toEqual([false, true]);
  });

  // Council Outlay 19, F2.
  it("agrees a charge for a job invoiced already as a cost after invoicing, and asks the agent for its invoice", async () => {
    m.cost.mockResolvedValueOnce({ outcome: "late" });
    await service.accept(ID, AT, "", boss, undefined, true);
    expect(m.cost).toHaveBeenLastCalledWith(expect.objectContaining({ check: true, late: true }));
    expect(m.charge.settle.mock.calls[0]!.slice(0, 4)).toEqual([ID, "c1", AT, { status: "accepted", afterInvoicing: true }]);
    expect(m.record.answered.mock.calls[0]![1].agentText).toMatch(/^Agreed, send your invoice: 60\.00 USD/);
    expect(m.push.oweAgentCost).toHaveBeenCalledTimes(1);
  });

  it("is a plain acceptance where the job turns out not to be invoiced", async () => {
    await service.accept(ID, AT, "", boss, undefined, true);
    expect(m.charge.settle.mock.calls[0]![3]).toEqual({ status: "accepted" });
  });

  it("is a refusal only on a job that is invoiced, cancelled or gone, and nothing is accepted that changed meanwhile", async () => {
    m.cost.mockResolvedValueOnce({ outcome: "billed" });
    await expect(service.accept(ID, AT, "", boss)).rejects.toThrow(/is invoiced to the customer/);
    expect(m.cost).toHaveBeenLastCalledWith(expect.objectContaining({ check: true, late: false }));
    m.shipment.getById.mockResolvedValueOnce({ jobNumber: "CZ1", status: "Cancelled Shipment" });
    await expect(service.accept(ID, AT, "", boss)).rejects.toThrow(/cancelled/);
    m.shipment.getById.mockResolvedValueOnce(null);
    await expect(service.accept(ID, AT, "", boss)).rejects.toThrow(/deleted/);
    await expect(service.accept(ID, new Date(0).toISOString(), "", boss)).rejects.toThrow(/no longer waits/);
    m.charge.settle.mockResolvedValueOnce(false);
    await expect(service.accept(ID, AT, "", boss)).rejects.toThrow(/no longer waits/);
    expect(m.push.oweAgentCost).not.toHaveBeenCalled();
  });

  it("puts a container's charge into the origin box cost: added to it or in its place, never across currencies", async () => {
    m.charge.get.mockResolvedValue(row(box));
    m.boxCosts.list.mockResolvedValue([{ containerNo: 1, kind: "origin", amount: "40.00", currency: "USD", note: "" }]);
    await expect(service.accept(ID, AT, "", boss)).rejects.toMatchObject({ code: "invalid_argument" });
    await service.accept(ID, AT, "add", boss);
    await service.accept(ID, AT, "replace", boss);
    expect(m.boxCosts.save.mock.calls.map((c) => c[3][0].amount)).toEqual([100, 60]);
    m.boxCosts.list.mockResolvedValue([{ containerNo: 1, kind: "origin", amount: "40.00", currency: "EUR", note: "" }]);
    await expect(service.accept(ID, AT, "add", boss)).rejects.toThrow(/can't be added up/);
  });

  it("puts it under the cost its charge code names, as its invoice will be sorted, unless the manager picks another (Council Outlay 19, F1)", async () => {
    m.charge.get.mockResolvedValue(row({ ...box, code: "ocean_freight" }));
    await service.accept(ID, AT, "add", boss);
    await service.accept(ID, AT, "add", boss, "destination");
    expect(m.boxCosts.save.mock.calls.map((c) => c[3][0].kind)).toEqual(["ocean", "destination"]);
    await expect(service.accept(ID, AT, "add", boss, "somewhere")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("puts an extra - storage - into no box cost unless the manager picks one", async () => {
    m.charge.get.mockResolvedValue(row({ ...box, code: "cfs_storage" }));
    await expect(service.accept(ID, AT, "add", boss)).rejects.toThrow(/enter it on the Master Job/);
    expect(m.boxCosts.save).not.toHaveBeenCalled();
    await service.accept(ID, AT, "add", boss, "origin");
    expect(m.boxCosts.save.mock.calls[0]![3][0].kind).toBe("origin");
  });

  it("refuses with a reason the agent is told", async () => {
    await expect(service.refuse(ID, AT, " ", boss)).rejects.toMatchObject({ code: "invalid_argument" });
    await service.refuse(ID, AT, "Not agreed", boss);
    expect(m.record.answered.mock.calls[0]![1]).toMatchObject({ agentText: expect.stringContaining("Not agreed") });
    m.charge.settle.mockResolvedValueOnce(false);
    await expect(service.refuse(ID, AT, "Not agreed", boss)).rejects.toThrow(/no longer waits/);
    expect(m.record.answered).toHaveBeenCalledTimes(1);
  });
});
