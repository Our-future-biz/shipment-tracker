import { beforeEach, describe, expect, it, vi } from "vitest";

// A shipment's write turn: its work runs at once, handed this stand-in for the transaction.
const TX = vi.hoisted(() => ({ fake: "tx" }));
const shipments = vi.hoisted(() => ({
  getByIdForCompany: vi.fn(),
  findByMasterJobId: vi.fn(),
  writeTurn: vi.fn(async (_shipmentId: string, _companyId: string, work: (tx: unknown) => Promise<unknown>) => work(TX)),
}));
const auditRows = vi.hoisted(() => ({ listByShipmentId: vi.fn(), create: vi.fn() }));
const taskRows = vi.hoisted(() => ({ listByShipmentId: vi.fn(), upsert: vi.fn(), reopen: vi.fn() }));
const service = vi.hoisted(() => ({ isInvoiced: vi.fn(), customsStatusOf: vi.fn(), customsStatusesOf: vi.fn(), mayChangeDetails: vi.fn(), update: vi.fn() }));
const masterJobs = vi.hoisted(() => ({ update: vi.fn(), assertMayChangeEveryHouse: vi.fn() }));
const comments = vi.hoisted(() => ({ postExceptionNotice: vi.fn() }));
const attachments = vi.hoisted(() => ({ addFromModule: vi.fn() }));
const containers = vi.hoisted(() => ({ listByShipmentId: vi.fn(async () => [] as object[]), setFreeTime: vi.fn(), byNumbers: vi.fn() }));
const events = vi.hoisted(() => ({
  listByShipmentId: vi.fn(),
  getLive: vi.fn(),
  findSameDay: vi.fn(),
  latestOfKind: vi.fn(),
  latestPerShipment: vi.fn(),
  add: vi.fn(),
  change: vi.fn(),
  decideProposal: vi.fn(),
  reopenProposal: vi.fn(),
  resolveOpen: vi.fn(),
  softDeleteForCompany: vi.fn(),
  addOnce: vi.fn(),
  ofKinds: vi.fn(),
}));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
const truckingClient = vi.hoisted(() => ({ _internalTruckingJobConsignments: vi.fn() }));
vi.mock("~encore/clients", () => ({ trucking: truckingClient }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("../../../../lib/superadminNames", () => ({ withSuperadminNames: async (names: Map<string, string>) => names }));
vi.mock("../../../../lib/userNames", () => ({ userNames: async () => new Map([["u1", "Jana Nová"]]) }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipments }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: auditRows }));
vi.mock("../../repositories/shipmentTask.repository", () => ({ shipmentTaskRepository: taskRows }));
vi.mock("../../repositories/shipmentTrackingEvent.repository", () => ({ shipmentTrackingEventRepository: events }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: service }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: masterJobs }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({ shipmentCustomerNoticeRepository: { listByShipmentId: vi.fn(async () => []) } }));
vi.mock("../../services/comment.service", () => ({ commentService: comments }));
vi.mock("../../services/attachment.service", () => ({ attachmentService: attachments }));
vi.mock("../../repositories/container.repository", () => ({ containerRepository: containers }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: vi.fn(async () => ({ id: "m1" })) } }));

const sailings = vi.hoisted(() => ({ leftBehindOf: vi.fn(async () => new Set<string>()) }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));

import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { CUSTOMS_CLEARED } from "../../lib/trackingEvents";
import { TRACKING_AUDIT_FIELDS } from "../../lib/trackingTimeline";
import { TRACKING_CHANGES_LIMIT, trackingService } from "../../services/tracking.service";

const shipment = {
  tradeDirection: "Import",
  freightMode: "Sea Freight",
  department: "",
  pol: "",
  pod: "",
  destination: "",
  hub: "",
  customsStatus: "",
  customsDeadline: "",
  mrn: "",
  estimatedArrival: "2026-12-09",
  id: "s1",
  masterJobId: null as string | null,
  actualArrival: null as string | null,
  actualDeparture: null as string | null,
  actualDeliveryDate: null as string | null,
};
const ACTOR = { userID: "u1", companyID: "c1", role: "user" };
const EDITOR = { userID: "u1", role: "user" };
const NOW = new Date("2026-11-06T12:00:00Z");
const record = (input: Partial<Parameters<typeof trackingService.record>[2]> = {}) =>
  trackingService.record("s1", ACTOR, { kind: "arrived", occurredOn: "2026-11-05", ...input }, NOW);
const change = (id: number) => ({ id: `a${id}`, field: "vessel", oldValue: "", newValue: "X", changedAt: new Date("2026-11-01T10:00:00Z"), userId: "u1" });

beforeEach(() => {
  vi.clearAllMocks();
  shipments.writeTurn.mockImplementation(async (_shipmentId, _companyId, work) => work(TX));
  shipments.getByIdForCompany.mockResolvedValue(shipment);
  events.decideProposal.mockImplementation(async (id: string, _companyId: string, decision: object) => ({ id, ...decision }));
  events.reopenProposal.mockResolvedValue(undefined);
  auditRows.listByShipmentId.mockResolvedValue([]);
  taskRows.listByShipmentId.mockResolvedValue([]);
  service.isInvoiced.mockResolvedValue(false);
  service.customsStatusOf.mockResolvedValue("Waiting For Commercial Paperwork");
  service.mayChangeDetails.mockResolvedValue(true);
  events.listByShipmentId.mockResolvedValue([]);
  containers.listByShipmentId.mockResolvedValue([]);
  events.findSameDay.mockResolvedValue(null);
  events.add.mockImplementation(async (row: object) => ({ id: "new", ...row }));
  events.change.mockImplementation(async (id: string) => ({ id }));
});

describe("the delivery of a Trucking job", () => {
  const road = { ...shipment, tradeDirection: "Domestic", freightMode: "Road Freight" };
  const delivered = () => record({ kind: "delivered", occurredOn: "2026-11-05" });
  beforeEach(() => {
    shipments.getByIdForCompany.mockResolvedValue(road);
    truckingClient._internalTruckingJobConsignments.mockResolvedValue({ consignments: [] });
  });

  it("is recorded by hand while Trucking has no consignment of the job", async () => {
    expect((await trackingService.get("s1", ACTOR, NOW)).recordable.map((r) => r.kind)).toEqual(["delivered"]);
    await delivered();
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualDeliveryDate: "2026-11-05" }, "u1", "user");
    await expect(record({ kind: "picked_up" })).rejects.toThrow("set in Trucking");
  });

  it("stays Trucking's once it carries the job, stamped it, or can't be asked", async () => {
    truckingClient._internalTruckingJobConsignments.mockResolvedValue({ consignments: [{ ref: "TCZ1" }] });
    await expect(delivered()).rejects.toThrow("set in Trucking");
    truckingClient._internalTruckingJobConsignments.mockRejectedValue(new Error("down"));
    expect((await trackingService.get("s1", ACTOR, NOW)).recordable).toEqual([]);
    truckingClient._internalTruckingJobConsignments.mockResolvedValue({ consignments: [] });
    events.listByShipmentId.mockResolvedValue([{ id: "e1", kind: "picked_up", source: "trucking", effect: "none", occurredOn: "2026-11-04", createdAt: NOW, note: "", place: "", containerNumber: "" }]);
    await expect(delivered()).rejects.toThrow("set in Trucking");
  });

  it("is offered to nobody who may not change the details", async () => {
    service.mayChangeDetails.mockResolvedValue(false);
    expect((await trackingService.get("s1", ACTOR, NOW)).recordable).toEqual([]);
  });
});

describe("the shipment's tracking", () => {
  it("is not found for a shipment that isn't live in this company", async () => {
    shipments.getByIdForCompany.mockResolvedValue(null);
    await expect(trackingService.get("s1", ACTOR)).rejects.toThrow("Shipment not found");
    expect(auditRows.listByShipmentId).not.toHaveBeenCalled();
  });

  it("reads the transport fields of this shipment and company, one row past the limit", async () => {
    await trackingService.get("s1", ACTOR);
    expect(auditRows.listByShipmentId).toHaveBeenCalledWith("s1", "c1", TRACKING_AUDIT_FIELDS, TRACKING_CHANGES_LIMIT + 1);
  });

  it("shows the customs status worked out from the paperwork", async () => {
    // The row shows once there is something to say of customs: here its MRN (SHP-1482).
    const declared = { ...shipment, mrn: "26CZ1" };
    shipments.getByIdForCompany.mockResolvedValue(declared);
    const t = await trackingService.get("s1", ACTOR);
    expect(service.customsStatusOf).toHaveBeenCalledWith(declared, "c1");
    expect(t.milestones.find((m) => m.key === "customs")?.detail).toBe("Waiting For Commercial Paperwork · MRN 26CZ1");
  });

  it("says when the log holds more than it read", async () => {
    auditRows.listByShipmentId.mockResolvedValue(Array.from({ length: TRACKING_CHANGES_LIMIT + 1 }, (_, i) => change(i)));
    const t = await trackingService.get("s1", ACTOR);
    expect(t.changes).toHaveLength(TRACKING_CHANGES_LIMIT);
    expect(t.changesCapped).toBe(true);
    // Who changed it reads by name, not by e-mail (mock test of 21 Nov).
    expect(t.changes[0]?.by).toBe("Jana Nová");
  });

  it("still answers when Invoicing can't be asked, without saying invoiced or not", async () => {
    service.isInvoiced.mockRejectedValue(new Error("down"));
    const t = await trackingService.get("s1", ACTOR);
    expect(t.taxDate.invoiced).toBeNull();
    expect(t.milestones.length).toBeGreaterThan(0);
  });
});

describe("recording an event", () => {
  it("sets the shipment's field through the normal update, under the person's role", async () => {
    await record({ note: "On the berth" });
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualArrival: "2026-11-05" }, "u1", "user");
    expect(events.add).toHaveBeenCalledWith(expect.objectContaining({ kind: "arrived", occurredOn: "2026-11-05", effect: "applied", effectField: "actualArrival", effectValue: "2026-11-05", source: "user", note: "On the berth" }), TX);
  });

  // Decision 20 (mock test MJ30-2904): a day already there is replaced only once the person saw it.
  it("replaces the day the person was shown, and refuses one a colleague put there meanwhile", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualDeparture: "2026-11-03" });
    await record({ kind: "departed", replaces: "2026-11-03" });
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualDeparture: "2026-11-05" }, "u1", "user", undefined, undefined, { expected: { actualDeparture: "2026-11-03" } });

    service.update.mockClear();
    events.add.mockClear();
    await expect(record({ kind: "departed", replaces: "" })).rejects.toThrow("was changed meanwhile, so nothing was saved");
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).not.toHaveBeenCalled();
    // The day it has already: nothing is replaced.
    await record({ kind: "departed", occurredOn: "2026-11-03", replaces: "" });
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalledOnce();
  });

  it("refuses it on a shipment of a master job too, before the master job is written", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1", actualDeparture: "2026-11-03" });
    await expect(record({ kind: "departed", replaces: "" })).rejects.toThrow("was changed meanwhile, so nothing was saved");
    expect(masterJobs.update).not.toHaveBeenCalled();
    await record({ kind: "departed", replaces: "2026-11-03" });
    expect(masterJobs.update).toHaveBeenCalledWith("m1", "c1", { actualDeparture: "2026-11-05" }, "u1", EDITOR);
  });

  it("never sets Warehouse Released: gate out is not recorded here, so the prepayment stop stays where a manager can give a reason", async () => {
    await expect(trackingService.record("s1", { ...ACTOR, role: "manager" }, { kind: "gate_out", occurredOn: "2026-11-05" }, NOW)).rejects.toThrow(`"gate_out" can't be recorded here`);
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).not.toHaveBeenCalled();
  });

  it("leaves no event when the update refuses, as it does on an invoiced job", async () => {
    service.update.mockRejectedValueOnce(new Error("credit the invoice first"));
    await expect(record()).rejects.toThrow("credit the invoice first");
    expect(events.add).not.toHaveBeenCalled();
  });

  it("writes a date a master job carries on the master job, held to every house's rule", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    await record();
    expect(masterJobs.update).toHaveBeenCalledWith("m1", "c1", { actualArrival: "2026-11-05" }, "u1", EDITOR);
    expect(service.update).not.toHaveBeenCalled();
  });

  it("writes the ATA of one left behind (Short-shipped) on the shipment alone, what the box does not decide on the master job", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    sailings.leftBehindOf.mockResolvedValueOnce(new Set(["s1"]));
    await record();
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualArrival: "2026-11-05" }, "u1", "user");
    expect(masterJobs.update).not.toHaveBeenCalled();
  });

  it("writes the new ETA of one left behind on it alone too: its next ship's, not that of the shipments that sailed", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    const eta = { kind: "eta_changed", occurredOn: "2027-02-15", note: "Next ship" };
    sailings.leftBehindOf.mockResolvedValueOnce(new Set(["s1"]));
    await record(eta);
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { estimatedArrival: "2027-02-15" }, "u1", "user");
    expect(masterJobs.update).not.toHaveBeenCalled();
    await record(eta);
    expect(masterJobs.update).toHaveBeenCalledWith("m1", "c1", { estimatedArrival: "2027-02-15" }, "u1", EDITOR);
  });

  it("tells the page whether the shipment was left behind, for what it says before a date is saved", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    sailings.leftBehindOf.mockResolvedValueOnce(new Set(["s1"]));
    expect((await trackingService.get("s1", ACTOR, NOW)).leftBehind).toBe(true);
    expect((await trackingService.get("s1", ACTOR, NOW)).leftBehind).toBe(false);
  });

  it("leaves no event when the master job refuses a house the person may not change", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    masterJobs.update.mockRejectedValueOnce(APIError.permissionDenied("Only the Person in Charge, Holiday Cover or a manager can change CZ2"));
    await expect(record()).rejects.toThrow("CZ2");
    expect(events.add).not.toHaveBeenCalled();
    expect(events.change).not.toHaveBeenCalled();
  });

  it("takes no source's event for the bare fact, a confirmed proposal included", async () => {
    events.findSameDay.mockResolvedValue({ id: "doc", note: "", place: "", containerNumber: "", occurredAt: null, source: "document", externalId: "document:arrived:2026-11-05:" });
    await record({ place: "Charleston" });
    expect(events.change).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalledWith(expect.objectContaining({ kind: "arrived", source: "user", place: "Charleston" }), TX);
  });

  it("puts customs clearance on the day the person gives, as the one fact the write stored", async () => {
    events.latestOfKind.mockResolvedValue({ id: "bare", kind: "customs_released", occurredOn: "2026-11-06", note: "", place: "", containerNumber: "", occurredAt: null, externalId: "" });
    await record({ kind: "customs_released", occurredOn: "2026-11-05" });
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { customsStatus: CUSTOMS_CLEARED }, "u1", "user");
    expect(events.latestOfKind).toHaveBeenCalledWith("s1", "c1", "customs_released", TX);
    expect(events.findSameDay).not.toHaveBeenCalled();
    expect(events.change).toHaveBeenCalledWith("bare", "c1", expect.objectContaining({ occurredOn: "2026-11-05", source: "user", effect: "applied" }), TX);
    expect(events.add).not.toHaveBeenCalled();
    expect(events.resolveOpen).toHaveBeenCalledWith("s1", "c1", ["hold"], "u1", TX);
  });

  it("refuses a release the paperwork no longer allows, though the shipment is stored as released", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customsStatus: CUSTOMS_CLEARED });
    service.customsStatusOf.mockResolvedValue("Paperwork Verification Pending");
    service.update.mockRejectedValueOnce(APIError.failedPrecondition("The customs status follows the paperwork until the invoice and packing list are approved"));
    await expect(record({ kind: "customs_released", taskKey: "imp_customs_cleared" })).rejects.toThrow("follows the paperwork");
    expect(events.add).not.toHaveBeenCalled();
    expect(taskRows.upsert).not.toHaveBeenCalled();
  });

  it("records a release of a shipment that shows released without writing the status again", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customsStatus: CUSTOMS_CLEARED });
    service.customsStatusOf.mockResolvedValue(CUSTOMS_CLEARED);
    events.latestOfKind.mockResolvedValue(null);
    await record({ kind: "customs_released" });
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalled();
  });

  it("adds its details to the bare fact the write just stored, rather than a second one", async () => {
    events.findSameDay.mockResolvedValue({ id: "bare", note: "", place: "", containerNumber: "", occurredAt: null, source: "master_job" });
    const row = await record({ occurredTime: "14:30", place: "Charleston" });
    expect(row.id).toBe("bare");
    expect(events.add).not.toHaveBeenCalled();
    expect(events.change).toHaveBeenCalledWith("bare", "c1", expect.objectContaining({ place: "Charleston", occurredAt: new Date("2026-11-05T13:30:00Z"), source: "user" }), TX);
  });

  it("keeps a fact somebody already gave details of, and adds another", async () => {
    events.findSameDay.mockResolvedValue({ id: "other", note: "", place: "", containerNumber: "MSDU2778315", occurredAt: null, source: "user" });
    await record({ containerNumber: "MSDU2778316" });
    expect(events.change).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalled();
  });

  it("doesn't write a field that already holds the date", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-05" });
    await record();
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalled();
  });

  it("writes nothing on the shipment for a fact it has no column for", async () => {
    await record({ kind: "discharged" });
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).toHaveBeenCalledWith(expect.objectContaining({ kind: "discharged", effect: "none", effectField: "" }), TX);
  });

  it("closes the exceptions the fact ends", async () => {
    await record();
    expect(events.resolveOpen).toHaveBeenCalledWith("s1", "c1", ["delayed", "rolled"], "u1", TX);
  });

  it("refuses who may not change the details, before anything is written", async () => {
    service.mayChangeDetails.mockResolvedValue(false);
    await expect(record()).rejects.toThrow("Only the user in this shipment's Handled By");
    expect(service.update).not.toHaveBeenCalled();
    expect(events.add).not.toHaveBeenCalled();
  });

  it("lets anyone record customs' own kinds", async () => {
    service.mayChangeDetails.mockResolvedValue(false);
    await record({ kind: "hold", note: "MRN pending" });
    expect(events.add).toHaveBeenCalled();
  });

  it("tells the chat of an exception, and of nothing else", async () => {
    await record({ kind: "rolled", note: "No space" });
    expect(comments.postExceptionNotice).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), "c1", "u1", { label: "Rolled", day: "2026-11-05", note: "No space" });
    comments.postExceptionNotice.mockClear();
    await record({ kind: "discharged" });
    expect(comments.postExceptionNotice).not.toHaveBeenCalled();
  });

  it("keeps the exception when the chat can't be written", async () => {
    comments.postExceptionNotice.mockRejectedValueOnce(new Error("users away"));
    await expect(record({ kind: "rolled", note: "No space" })).resolves.toMatchObject({ kind: "rolled" });
  });

  it("refuses a date or a time that isn't one", async () => {
    await expect(record({ occurredOn: "2026-02-31" })).rejects.toThrow("YYYY-MM-DD");
    await expect(record({ occurredTime: "25:00" })).rejects.toThrow("HH:MM");
  });

  it("ticks the task it comes with, and only one that goes with it", async () => {
    await record({ taskKey: "imp_cargo_shipped", kind: "departed" });
    expect(taskRows.upsert).toHaveBeenCalledWith("s1", "c1", "imp_cargo_shipped", true, "u1", TX);
    await expect(record({ taskKey: "imp_billed" })).rejects.toThrow("doesn't go with");
  });

  it("looks for the fact and stores it in the shipment's write turn, after the field's own write", async () => {
    await record({ place: "Charleston" });
    expect(shipments.writeTurn).toHaveBeenCalledWith("s1", "c1", expect.any(Function));
    expect(events.findSameDay).toHaveBeenCalledWith("s1", "c1", "arrived", "2026-11-05", TX);
    expect(events.add).toHaveBeenCalledWith(expect.objectContaining({ kind: "arrived", place: "Charleston" }), TX);
    expect(service.update.mock.invocationCallOrder[0]).toBeLessThan(shipments.writeTurn.mock.invocationCallOrder[0]!);
  });

  it("adds nothing for the same record sent again (a double submit), and tells the chat once", async () => {
    // What the first of the two stored, found by the second in its turn.
    const first = {
      id: "first",
      kind: "rolled",
      occurredOn: "2026-11-05",
      occurredAt: null,
      place: "",
      containerNumber: "",
      note: "No space",
      source: "user",
      recordedById: "u1",
      effect: "none",
      effectField: "",
      effectValue: null,
      externalId: "",
    };
    events.findSameDay.mockResolvedValue(first);
    await expect(record({ kind: "rolled", note: "No space" })).resolves.toMatchObject({ id: "first" });
    expect(events.add).not.toHaveBeenCalled();
    expect(events.change).not.toHaveBeenCalled();
    expect(comments.postExceptionNotice).not.toHaveBeenCalled();
    // Somebody else's record, or another note, is a record of its own.
    for (const other of [{ ...first, recordedById: "u2" }, { ...first, note: "Overbooked" }]) {
      events.findSameDay.mockResolvedValueOnce(other);
      await record({ kind: "rolled", note: "No space" });
    }
    expect(events.add).toHaveBeenCalledTimes(2);
    expect(comments.postExceptionNotice).toHaveBeenCalledTimes(2);
  });

  it("stores an exception recorded again once the same one was closed, and tells the chat", async () => {
    const closed = { id: "closed", kind: "hold", occurredOn: "2026-11-05", occurredAt: null, place: "", containerNumber: "", note: "X-ray", source: "user", recordedById: "u1", effect: "none", effectField: "", effectValue: null, externalId: "", resolvedAt: new Date("2026-11-05T10:00:00Z") };
    events.findSameDay.mockResolvedValue(closed);
    await expect(record({ kind: "hold", note: "X-ray" })).resolves.toMatchObject({ id: "new" });
    expect(comments.postExceptionNotice).toHaveBeenCalledTimes(1);
    // Sent twice, the second finds the new one, still open.
    events.findSameDay.mockResolvedValue({ ...closed, id: "new", resolvedAt: null });
    await expect(record({ kind: "hold", note: "X-ray" })).resolves.toMatchObject({ id: "new" });
    expect(events.add).toHaveBeenCalledTimes(1);
    expect(comments.postExceptionNotice).toHaveBeenCalledTimes(1);
  });
});

describe("a proposed date", () => {
  const proposal = { id: "e1", kind: "arrived", effect: "proposed", effectField: "actualArrival", effectValue: "2026-11-05", occurredOn: "2026-11-05", source: "carrier" };

  it("confirmed on a house, goes on the master job held to every house's rule", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    events.getLive.mockResolvedValue(proposal);
    await trackingService.confirm("s1", "e1", ACTOR);
    expect(masterJobs.update).toHaveBeenCalledWith("m1", "c1", { actualArrival: "2026-11-05" }, "u1", EDITOR);
  });

  it("reaches the shipment only when confirmed, through the normal update - the decision taken first, while it waits", async () => {
    events.getLive.mockResolvedValue(proposal);
    await trackingService.confirm("s1", "e1", ACTOR);
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualArrival: "2026-11-05" }, "u1", "user", undefined, undefined, { expected: { actualArrival: "" } });
    expect(events.decideProposal).toHaveBeenCalledWith("e1", "c1", expect.objectContaining({ effect: "applied", decidedById: "u1" }));
    expect(events.decideProposal.mock.invocationCallOrder[0]).toBeLessThan(service.update.mock.invocationCallOrder[0]!);
    expect(events.reopenProposal).not.toHaveBeenCalled();
  });

  it("stays proposed when the update refuses the confirmation: the decision is given back", async () => {
    events.getLive.mockResolvedValue(proposal);
    service.update.mockRejectedValueOnce(new Error("credit the invoice first"));
    await expect(trackingService.confirm("s1", "e1", ACTOR)).rejects.toThrow("credit the invoice first");
    expect(events.reopenProposal).toHaveBeenCalledWith("e1", "c1", "u1");
    expect(events.resolveOpen).not.toHaveBeenCalled();
  });

  it("never replaces another day unseen: refused, and still waiting, until the day it replaces is confirmed too (DR fault 29)", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-04" });
    events.getLive.mockResolvedValue(proposal);
    for (const seen of [undefined, "2026-11-03"]) {
      await expect(trackingService.confirm("s1", "e1", ACTOR, seen)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("The ATA is already 04.11.2026. Confirming would put 05.11.2026 in its place") });
    }
    expect(events.decideProposal).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    await trackingService.confirm("s1", "e1", ACTOR, "2026-11-04");
    // Held to the day the person saw, in the write itself too.
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualArrival: "2026-11-05" }, "u1", "user", undefined, undefined, { expected: { actualArrival: "2026-11-04" } });
  });

  it("is refused as already decided when another confirm or dismiss got there first, and writes nothing", async () => {
    events.getLive.mockResolvedValue(proposal);
    events.decideProposal.mockResolvedValue(null);
    await expect(trackingService.confirm("s1", "e1", ACTOR)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("already been decided") });
    await expect(trackingService.dismiss("s1", "e1", ACTOR)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("already been decided") });
    expect(service.update).not.toHaveBeenCalled();
    expect(masterJobs.update).not.toHaveBeenCalled();
    expect(events.reopenProposal).not.toHaveBeenCalled();
  });

  it("takes the details rule to confirm or dismiss", async () => {
    events.getLive.mockResolvedValue(proposal);
    service.mayChangeDetails.mockResolvedValue(false);
    await expect(trackingService.confirm("s1", "e1", ACTOR)).rejects.toThrow("Only the user in this shipment's Handled By");
    await expect(trackingService.dismiss("s1", "e1", ACTOR)).rejects.toThrow("Only the user in this shipment's Handled By");
  });

  it("leaves the shipment alone when dismissed", async () => {
    events.getLive.mockResolvedValue(proposal);
    await trackingService.dismiss("s1", "e1", ACTOR);
    expect(service.update).not.toHaveBeenCalled();
    expect(events.decideProposal).toHaveBeenCalledWith("e1", "c1", expect.objectContaining({ effect: "dismissed", decidedById: "u1" }));
  });

  it("can't be confirmed once it isn't waiting", async () => {
    events.getLive.mockResolvedValue({ ...proposal, effect: "none" });
    await expect(trackingService.confirm("s1", "e1", ACTOR)).rejects.toThrow("isn't waiting");
  });

  it("decided meanwhile, is told as already decided (SHP-0745)", async () => {
    for (const effect of ["applied", "dismissed"]) {
      events.getLive.mockResolvedValue({ ...proposal, effect });
      await expect(trackingService.dismiss("s1", "e1", ACTOR)).rejects.toThrow("already been decided");
      await expect(trackingService.confirm("s1", "e1", ACTOR)).rejects.toThrow("already been decided");
    }
  });
});

describe("closing and striking", () => {
  it("closes an exception, and only an exception", async () => {
    events.getLive.mockResolvedValue({ id: "e1", kind: "rolled", resolvedAt: null, source: "user" });
    await trackingService.resolve("s1", "e1", ACTOR);
    expect(events.change).toHaveBeenCalledWith("e1", "c1", expect.objectContaining({ resolvedById: "u1" }));
    events.getLive.mockResolvedValue({ id: "e2", kind: "arrived", resolvedAt: null, source: "user" });
    await expect(trackingService.resolve("s1", "e2", ACTOR)).rejects.toThrow("Only an exception");
  });

  const hand = { id: "e1", kind: "arrived", source: "user", effect: "applied", effectField: "actualArrival", effectValue: "2026-11-05", occurredOn: "2026-11-05" };

  it("clears the date a struck event set, and keeps the reason in the log", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-05" });
    events.getLive.mockResolvedValue(hand);
    await trackingService.strike("s1", "e1", "Wrong job", ACTOR);
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { actualArrival: "" }, "u1", "user");
    expect(events.softDeleteForCompany).toHaveBeenCalledWith("e1", "c1");
    expect(auditRows.create).toHaveBeenCalledWith(expect.objectContaining({ field: "trackingEvent:arrived", oldValue: "2026-11-05", newValue: "struck: Wrong job" }));
  });

  it("takes the tick back with the last event it stood for", async () => {
    const ready = { id: "e1", kind: "cargo_ready", source: "user", effect: "none", effectField: "", effectValue: null, occurredOn: "2026-11-05" };
    events.getLive.mockResolvedValue(ready);
    events.ofKinds.mockResolvedValueOnce([{ ...ready, id: "e2" }]);
    await trackingService.strike("s1", "e1", "Wrong job", ACTOR);
    expect(taskRows.reopen).not.toHaveBeenCalled();
    events.ofKinds.mockResolvedValueOnce([]);
    await trackingService.strike("s1", "e1", "Wrong job", ACTOR);
    expect(taskRows.reopen).toHaveBeenCalledWith("s1", "c1", "imp_cargo_readiness");
  });

  it("leaves the job's tick to the events of the whole job: one of a container takes none back and keeps none up", async () => {
    const ready = { id: "e1", kind: "cargo_ready", source: "user", effect: "none", effectField: "", effectValue: null, occurredOn: "2026-11-05", containerNumber: "" };
    events.getLive.mockResolvedValue({ ...ready, containerNumber: "MSCU1234566" });
    events.ofKinds.mockResolvedValue([]);
    await trackingService.strike("s1", "e1", "Wrong box", ACTOR);
    expect(taskRows.reopen).not.toHaveBeenCalled();
    events.getLive.mockResolvedValue(ready);
    events.ofKinds.mockResolvedValue([{ ...ready, id: "e2", containerNumber: "MSCU1234566" }]);
    await trackingService.strike("s1", "e1", "Wrong job", ACTOR);
    expect(taskRows.reopen).toHaveBeenCalledExactlyOnceWith("s1", "c1", "imp_cargo_readiness");
  });

  it("leaves a date somebody has changed since", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-06" });
    events.getLive.mockResolvedValue(hand);
    await trackingService.strike("s1", "e1", "Wrong", ACTOR);
    expect(service.update).not.toHaveBeenCalled();
    expect(events.softDeleteForCompany).toHaveBeenCalled();
  });

  it("stays when the date can't be cleared, as on an invoiced job", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-05" });
    events.getLive.mockResolvedValue(hand);
    service.update.mockRejectedValueOnce(new Error("credit the invoice first"));
    await expect(trackingService.strike("s1", "e1", "Wrong", ACTOR)).rejects.toThrow("credit the invoice first");
    expect(events.softDeleteForCompany).not.toHaveBeenCalled();
  });

  describe("a Customs cleared", () => {
    const at = new Date("2026-11-05T10:00:00Z");
    const release = { id: "e1", kind: "customs_released", source: "user", effect: "applied", effectField: "customsStatus", effectValue: null, occurredOn: "2026-11-05", createdAt: at, payload: { customsStatusBefore: "Under Customs Clearance" } };
    const strike = (event: object) => {
      events.getLive.mockResolvedValue(event);
      events.ofKinds.mockResolvedValue([event]);
      return trackingService.strike("s1", "e1", "Wrong job", ACTOR);
    };
    beforeEach(() => {
      shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customsStatus: CUSTOMS_CLEARED });
      service.customsStatusOf.mockResolvedValue(CUSTOMS_CLEARED);
      auditRows.listByShipmentId.mockResolvedValue([{ field: "customsStatus", newValue: CUSTOMS_CLEARED, changedAt: at }]);
    });

    it("puts the customs status back that it set", async () => {
      expect(await strike(release)).toEqual({ customsKept: false });
      expect(service.update).toHaveBeenCalledWith("s1", "c1", { customsStatus: "Under Customs Clearance" }, "u1", "user", undefined, undefined, { expected: { customsStatus: CUSTOMS_CLEARED } });
      expect(events.softDeleteForCompany).toHaveBeenCalledWith("e1", "c1");
    });

    it("leaves a status it did not set, or one that can't be written now, and says so", async () => {
      expect(await strike({ ...release, payload: null })).toEqual({ customsKept: true });
      service.customsStatusOf.mockResolvedValue("Paperwork Verification Pending");
      expect(await strike(release)).toEqual({ customsKept: true });
      expect(service.update).not.toHaveBeenCalled();
      expect(events.softDeleteForCompany).toHaveBeenCalledTimes(2);
    });

    it("has nothing to say once the status is another one already", async () => {
      shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customsStatus: "Paperwork Verified" });
      expect(await strike(release)).toEqual({ customsKept: false });
      expect(service.update).not.toHaveBeenCalled();
    });

    it("keeps what it took the place of when it is recorded", async () => {
      shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customsStatus: "Paperwork Verified" });
      service.customsStatusOf.mockResolvedValue("Paperwork Verified");
      events.latestOfKind.mockResolvedValue(null);
      await record({ kind: "customs_released" });
      expect(events.add).toHaveBeenCalledWith(expect.objectContaining({ payload: { customsStatusBefore: "Paperwork Verified" } }), TX);
    });

    it("claims no status that was cleared already", async () => {
      events.latestOfKind.mockResolvedValue(null);
      await record({ kind: "customs_released" });
      expect(events.add.mock.calls[0]![0]).not.toHaveProperty("payload");
    });
  });

  it("refuses what came from another module", async () => {
    events.getLive.mockResolvedValue({ ...hand, kind: "gate_in", source: "warehouse" });
    await expect(trackingService.strike("s1", "e1", "Wrong", ACTOR)).rejects.toThrow("change it there");
  });

  it("asks for a reason", async () => {
    events.getLive.mockResolvedValue(hand);
    await expect(trackingService.strike("s1", "e1", "  ", ACTOR)).rejects.toThrow("Say why");
    await expect(trackingService.strike("s1", "e1", "ř".repeat(501), ACTOR)).rejects.toThrow("The reason is too long (at most 500 characters)");
  });
});

describe("a fact from another module", () => {
  const stamp = (kind: "haulier_confirmed" | "picked_up" | "pod_received") =>
    trackingService.addFact("s1", "c1", "u1", { kind, source: "trucking", occurredAt: new Date("2026-11-05T08:10:00Z"), note: "", externalId: `stamp:${kind}` });

  it("is stored under its own id, on the Prague day, and sets no date", async () => {
    await trackingService.addFact("s1", "c1", "u1", { kind: "pod_received", source: "trucking", occurredAt: new Date("2026-11-05T23:30:00Z"), note: "pod.pdf", externalId: "pod:c1:abc" });
    expect(events.addOnce).toHaveBeenCalledWith(expect.objectContaining({ kind: "pod_received", occurredOn: "2026-11-06", source: "trucking", externalId: "pod:c1:abc", note: "pod.pdf" }));
    expect(service.update).not.toHaveBeenCalled();
  });

  it("keeps Trucking's stamps of its truck only on a Trucking job: a sea import's truck is its delivery", async () => {
    await stamp("haulier_confirmed");
    await stamp("picked_up");
    expect(events.addOnce).not.toHaveBeenCalled();
    await stamp("pod_received");
    expect(events.addOnce).toHaveBeenCalledTimes(1);
    events.addOnce.mockClear();
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, tradeDirection: "Domestic", freightMode: "Road Freight" });
    await stamp("picked_up");
    expect(events.addOnce).toHaveBeenCalledWith(expect.objectContaining({ kind: "picked_up", occurredAt: new Date("2026-11-05T08:10:00Z") }));
  });
});

describe("a master job's houses side by side", () => {
  it("reads every house's paperwork in one go", async () => {
    const houses = [{ ...shipment, id: "h2", jobNumber: "CZ2" }, { ...shipment, id: "h1", jobNumber: "CZ1" }];
    shipments.findByMasterJobId.mockResolvedValue(houses);
    events.latestPerShipment.mockResolvedValue(new Map());
    service.customsStatusesOf.mockResolvedValue(new Map([["h1", CUSTOMS_CLEARED], ["h2", "Paperwork Verified"]]));
    const rows = await trackingService.masterJobHouses("m1", "c1");
    expect(service.customsStatusesOf).toHaveBeenCalledTimes(1);
    expect(service.customsStatusesOf).toHaveBeenCalledWith(houses, "c1");
    expect(service.customsStatusOf).not.toHaveBeenCalled();
    expect(rows.map((r) => [r.jobNumber, r.customsCleared, r.customsStatus])).toEqual([["CZ1", true, CUSTOMS_CLEARED], ["CZ2", false, "Paperwork Verified"]]);
  });
});

describe("a read document", () => {
  const keep = (facts: Parameters<typeof trackingService.keepReading>[2]["facts"], more: Omit<Parameters<typeof trackingService.keepReading>[2], "facts"> = {}) =>
    trackingService.keepReading("s1", ACTOR, { facts, ...more }, NOW);

  it("is kept by the details rule", async () => {
    service.mayChangeDetails.mockResolvedValue(false);
    await expect(keep([{ kind: "arrived", occurredOn: "2026-11-05" }])).rejects.toThrow();
    expect(events.addOnce).not.toHaveBeenCalled();
  });

  it("proposes the ATA and never sets it", async () => {
    await keep([{ kind: "arrived", occurredOn: "2026-11-05", place: "Hamburg" }]);
    expect(service.update).not.toHaveBeenCalled();
    expect(events.addOnce).toHaveBeenCalledWith(expect.objectContaining({ kind: "arrived", source: "document", effect: "proposed", effectField: "actualArrival", effectValue: "2026-11-05", externalId: "document:arrived:2026-11-05:" }));
  });

  it("moves the ETA while there is no ATA, and writes down where the move came from", async () => {
    events.findSameDay.mockResolvedValue({ id: "bare", note: "", place: "", containerNumber: "", occurredAt: null });
    await keep([{ kind: "eta_changed", occurredOn: "2026-12-20", note: "From a document" }]);
    expect(service.update).toHaveBeenCalledWith("s1", "c1", { estimatedArrival: "2026-12-20" }, "u1", "user", undefined, undefined, { expected: { estimatedArrival: "2026-12-09" } });
    expect(events.change).toHaveBeenCalledWith("bare", "c1", expect.objectContaining({ source: "document", note: "From a document", effect: "applied" }));
    expect(events.addOnce).not.toHaveBeenCalled();
  });

  it("leaves a date alone once the actual is known", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualArrival: "2026-11-04" });
    await keep([{ kind: "eta_changed", occurredOn: "2026-12-20", note: "From a document" }]);
    expect(service.update).not.toHaveBeenCalled();
    expect(events.addOnce).toHaveBeenCalledWith(expect.objectContaining({ effect: "none" }));
  });

  it("refuses everything when one fact can't be kept", async () => {
    await expect(keep([{ kind: "note", occurredOn: "2026-11-05", note: "Fine" }, { kind: "arrived", occurredOn: "2027-01-01" }])).rejects.toThrow("later than tomorrow");
    expect(events.addOnce).not.toHaveBeenCalled();
  });

  it("sets the vessel while nothing has sailed, on the master job when there is one", async () => {
    const vesselChange = { vessel: "EVER TEST", voyage: "123E" };
    await keep([], { vesselChange });
    expect(service.update).toHaveBeenCalledWith("s1", "c1", vesselChange, "u1", "user", undefined, undefined, { expected: { vessel: undefined, voyage: undefined } });
    expect(masterJobs.assertMayChangeEveryHouse).not.toHaveBeenCalled();
    service.update.mockClear();
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    await keep([], { vesselChange });
    expect(masterJobs.update).toHaveBeenCalledWith("m1", "c1", vesselChange, "u1", EDITOR);
    expect(service.update).not.toHaveBeenCalled();
  });

  it("writes nothing over a day, a vessel or a last free day a colleague saved since the person was shown it", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, vessel: "EVER GIVEN", voyage: "9W", estimatedArrival: "2026-12-30" });
    containers.listByShipmentId.mockResolvedValue([{ id: "a", containerNumber: "CSQU3054383", freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: "2026-11-25" }]);
    const eta = (replaces: string) => ({ kind: "eta_changed", occurredOn: "2026-12-28", note: "From a document", replaces });
    const vessel = (was: string) => ({ vesselChange: { vessel: "EVER TEST", voyage: "9W", replaces: { vessel: was, voyage: "9W" } } });
    const lastFree = (replaces: string) => ({ lastFreeDays: [{ day: "2026-11-20", containerIds: ["a"], replaces }] });
    for (const seenBefore of [() => keep([eta("2026-12-20")]), () => keep([eta("")]), () => keep([], vessel("")), () => keep([], lastFree(""))]) {
      await expect(seenBefore()).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("was changed meanwhile, so nothing was saved") });
    }
    expect(service.update).not.toHaveBeenCalled();
    expect(containers.setFreeTime).not.toHaveBeenCalled();
    await keep([eta("2026-12-30")], { ...vessel("EVER GIVEN"), ...lastFree("2026-11-25") });
    expect(service.update).toHaveBeenCalledTimes(2);
    expect(containers.setFreeTime).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when the master job's houses aren't all the person's, checked before the first write", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, masterJobId: "m1" });
    containers.listByShipmentId.mockResolvedValue([{ id: "a", containerNumber: "CSQU3054383", freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null }]);
    masterJobs.assertMayChangeEveryHouse.mockRejectedValueOnce(APIError.permissionDenied("CZ2"));
    await expect(keep([{ kind: "note", occurredOn: "2026-11-05", note: "Fine" }, { kind: "eta_changed", occurredOn: "2026-12-20", note: "From a document" }], { lastFreeDays: [{ day: "2026-11-20", containerIds: ["a"] }] })).rejects.toThrow("CZ2");
    expect(masterJobs.assertMayChangeEveryHouse).toHaveBeenCalledWith("m1", "c1", EDITOR);
    expect(containers.setFreeTime).not.toHaveBeenCalled();
    expect(events.addOnce).not.toHaveBeenCalled();
    expect(masterJobs.update).not.toHaveBeenCalled();
  });

  it("refuses a last free day that is no day, on a job with no clock or on another job's box, before writing the vessel", async () => {
    const vesselChange = { vessel: "EVER TEST", voyage: "123E" };
    containers.listByShipmentId.mockResolvedValue([{ id: "a", containerNumber: "CSQU3054383", freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null }]);
    await expect(keep([], { vesselChange, lastFreeDays: [{ day: "2026-02-31", containerIds: ["a"] }] })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("last free day") });
    await expect(keep([], { vesselChange, lastFreeDays: [{ day: "2026-11-20", containerIds: ["x"] }] })).rejects.toThrow("own containers");
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, freightMode: "Air Freight" });
    await expect(keep([], { vesselChange, lastFreeDays: [{ day: "2026-11-20", containerIds: ["a"] }] })).rejects.toThrow("sea or rail");
    expect(service.update).not.toHaveBeenCalled();
    expect(containers.setFreeTime).not.toHaveBeenCalled();
  });

  it("ticks the checklist as one recorded by hand does: not for one container of several, nor for a proposal", async () => {
    await keep([{ kind: "terminal_out", occurredOn: "2026-11-05", containerNumber: "CSQU3054383" }, { kind: "arrived", occurredOn: "2026-11-05" }]);
    expect(taskRows.upsert).not.toHaveBeenCalled();
    await keep([{ kind: "terminal_out", occurredOn: "2026-11-05" }]);
    expect(taskRows.upsert.mock.calls).toEqual([["s1", "c1", "imp_departed_port", true, "u1"]]);
  });

  it("keeps a hold read again on another day only once: its id has no day", async () => {
    await keep([{ kind: "hold", occurredOn: "2026-11-06", note: "X-ray" }]);
    expect(events.addOnce).toHaveBeenCalledWith(expect.objectContaining({ kind: "hold", externalId: "document:hold:X-ray" }));
  });

  it("tells the chat of a hold as one recorded by hand does, once per hold and not again when kept again", async () => {
    const hold = (occurredOn: string) => ({ kind: "hold", occurredOn, note: "X-ray" });
    events.addOnce.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    await keep([{ ...hold("2026-11-05"), containerNumber: "CSQU3054383" }, { ...hold("2026-11-05"), containerNumber: "MSKU1234565" }, { kind: "note", occurredOn: "2026-11-05", note: "Fine" }]);
    expect(comments.postExceptionNotice).toHaveBeenCalledTimes(1);
    expect(comments.postExceptionNotice).toHaveBeenCalledWith(shipment, "c1", "u1", expect.objectContaining({ day: "2026-11-05", note: "X-ray" }));
    events.addOnce.mockResolvedValue(false);
    await keep([hold("2026-11-06")]);
    expect(comments.postExceptionNotice).toHaveBeenCalledTimes(1);
  });

  it("leaves the vessel alone once it has sailed", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, actualDeparture: "2026-11-01" });
    await keep([], { vesselChange: { vessel: "EVER TEST", voyage: "123E" } });
    expect(service.update).not.toHaveBeenCalled();
  });

  it("files the document once, by what is in it", async () => {
    await keep([{ kind: "note", occurredOn: "2026-11-05", note: "Fine" }], { file: { fileName: "an.pdf", fileType: "application/pdf", contentBase64: "QUJD" } });
    expect(attachments.addFromModule).toHaveBeenCalledWith("s1", "c1", expect.objectContaining({ fileName: "an.pdf", documentType: "Carrier notice", sourceRef: expect.stringMatching(/^tracking-reading:[0-9a-f]{64}$/) }), "u1");
  });
});

describe("free time", () => {
  const box = (id: string, containerNumber = `BOX${id}`) => ({ id, containerNumber, freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null, shipmentId: "s1" });
  const input = { containerIds: ["a"], freeTimeDays: 14, freeTimeFrom: "discharge", lastFreeDay: null };
  beforeEach(() => {
    containers.listByShipmentId.mockResolvedValue([box("a"), box("b")]);
  });

  it("is set by the details rule, and logged", async () => {
    await trackingService.setFreeTime("s1", ACTOR, input);
    expect(containers.setFreeTime).toHaveBeenCalledWith("s1", "c1", ["a"], { freeTimeDays: 14, freeTimeFrom: "discharge", lastFreeDay: null }, TX);
    expect(auditRows.create).toHaveBeenCalledWith(expect.objectContaining({ field: "freeTime", oldValue: "BOXa: none", newValue: "BOXa: 14 d from discharge" }), TX);
    service.mayChangeDetails.mockResolvedValue(false);
    await expect(trackingService.setFreeTime("s1", ACTOR, input)).rejects.toThrow();
  });

  it("refuses another job's box, a plane, and nonsense", async () => {
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, containerIds: ["x"] })).rejects.toThrow("own containers");
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, containerIds: [] })).rejects.toThrow("own containers");
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, freeTimeDays: -1 })).rejects.toThrow("Free days");
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, freeTimeFrom: "moon" })).rejects.toThrow("counts from");
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, lastFreeDay: "soon" })).rejects.toThrow("last free day");
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, freightMode: "Air Freight" });
    await expect(trackingService.setFreeTime("s1", ACTOR, input)).rejects.toThrow("sea or rail");
    expect(containers.setFreeTime).not.toHaveBeenCalled();
  });

  it("writes nothing over a free time a colleague saved since the dialog opened", async () => {
    containers.listByShipmentId.mockResolvedValue([box("a"), { ...box("b"), freeTimeDays: 21 }]);
    const seen = (containerId: string, freeTimeDays: number | null) => ({ containerId, freeTimeDays, freeTimeFrom: "discharge", lastFreeDay: null });
    const both = (b: number | null) => trackingService.setFreeTime("s1", ACTOR, { ...input, containerIds: ["a", "b"], replaces: [seen("a", null), seen("b", b)] });
    await expect(both(7)).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("was changed meanwhile, so nothing was saved") });
    expect(containers.setFreeTime).not.toHaveBeenCalled();
    await both(21);
    expect(containers.setFreeTime).toHaveBeenCalledTimes(1);
  });

  it("judges and logs the boxes as they are in the shipment's write turn, not as they were read before it", async () => {
    let now = [box("a")];
    containers.listByShipmentId.mockImplementation(async () => now);
    const seen = { containerId: "a", freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null };
    // A colleague's save lands while this one waits for its turn.
    shipments.writeTurn.mockImplementation(async (_shipmentId, _companyId, work) => {
      now = [{ ...box("a"), freeTimeDays: 7 as never }];
      return work(TX);
    });
    await expect(trackingService.setFreeTime("s1", ACTOR, { ...input, replaces: [seen] })).rejects.toMatchObject({ code: "aborted" });
    expect(containers.setFreeTime).not.toHaveBeenCalled();
    now = [box("a")];
    await trackingService.setFreeTime("s1", ACTOR, input);
    expect(auditRows.create).toHaveBeenCalledWith(expect.objectContaining({ oldValue: "BOXa: 7 d from discharge", newValue: "BOXa: 14 d from discharge" }), TX);
  });

  it("logs nothing when nothing changed", async () => {
    containers.listByShipmentId.mockResolvedValue([{ ...box("a"), freeTimeDays: 14 }]);
    await trackingService.setFreeTime("s1", ACTOR, input);
    expect(auditRows.create).not.toHaveBeenCalled();
  });

  it("tells the warehouse the latest job's date, not an older job's, and nothing once returned", async () => {
    const row = (id: string, shipmentId: string, containerNumber: string, lastFreeDay: string | null) => ({ container: { ...box(id, containerNumber), shipmentId, lastFreeDay }, tradeDirection: "Import", freightMode: "Sea Freight" });
    containers.byNumbers.mockResolvedValue([row("n", "s2", "AAAU1", null), row("o", "s1", "AAAU1", "2026-01-01"), row("r", "s3", "BBBU1", "2026-11-20"), row("k", "s4", "CCCU1", "2026-11-20")]);
    events.ofKinds.mockResolvedValue([{ shipmentId: "s3", kind: "empty_returned", occurredOn: "2026-11-05", containerNumber: "", effect: "none" }]);
    await expect(trackingService.freeTimeByContainer("c1", ["AAAU1", "BBBU1", "CCCU1"], NOW)).resolves.toEqual([{ containerNumber: "CCCU1", lastFreeDay: "2026-11-20" }]);
  });
});
