import { beforeEach, describe, expect, it, vi } from "vitest";

const shipments = vi.hoisted(() => ({ getByIdForCompany: vi.fn() }));
const notices = vi.hoisted(() => ({ createForCompany: vi.fn(), createUnlessTold: vi.fn() }));
const sailings = vi.hoisted(() => ({ sailingOfShipment: vi.fn(), isShortShipped: vi.fn(async () => false) }));
const logRepo = vi.hoisted(() => ({ standingLinks: vi.fn() }));
const tasks = vi.hoisted(() => ({ upsert: vi.fn() }));
const customersClient = vi.hoisted(() => ({ _internalNoteFromShipment: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: customersClient }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipments }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({ shipmentCustomerNoticeRepository: notices }));
vi.mock("../../lib/userName", () => ({ userNamesOf: async (ids: string[]) => new Map(ids.map((id) => [id, "Jana Nová"])) }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: logRepo }));
vi.mock("../../repositories/shipmentTask.repository", () => ({ shipmentTaskRepository: tasks }));

import { customerNoticeService } from "../../services/customerNotice.service";

const shipment = { id: "s1", jobNumber: "CZ42", customerId: "cu1", estimatedArrival: "2026-10-09", etaWarehouse: null, plannedDeliveryDate: "2026-10-14" };
const record = (input: Partial<Parameters<typeof customerNoticeService.record>[3]> = {}) =>
  customerNoticeService.record("s1", "c1", "u1", { kind: "status", channel: "email", toldTo: " jana@alza.cz ", ...input });

beforeEach(() => {
  vi.clearAllMocks();
  shipments.getByIdForCompany.mockResolvedValue(shipment);
  notices.createForCompany.mockImplementation(async (_c: string, row: object) => ({ id: "n1", ...row }));
  customersClient._internalNoteFromShipment.mockResolvedValue(undefined);
  notices.createUnlessTold.mockImplementation(async (_c: string, row: object) => ({ row: { id: "n1", ...row } }));
  sailings.sailingOfShipment.mockResolvedValue(null);
  logRepo.standingLinks.mockResolvedValue([]);
});

describe("telling the customer", () => {
  it("keeps a copy of the dates as they stand, with who told them", async () => {
    await record();
    expect(notices.createForCompany).toHaveBeenCalledWith("c1", expect.objectContaining({ shipmentId: "s1", kind: "status", channel: "email", toldTo: "jana@alza.cz", etaPod: "2026-10-09", etaWarehouse: null, plannedDelivery: "2026-10-14", toldById: "u1" }));
  });

  it("keeps the dates the message gave, not the ones a colleague changed since, and logs those", async () => {
    await record({ kind: "arrival_notice", dates: { etaPod: "2026-10-04", etaWarehouse: "2026-10-06", plannedDelivery: null } });
    expect(notices.createForCompany).toHaveBeenCalledWith("c1", expect.objectContaining({ etaPod: "2026-10-04", etaWarehouse: "2026-10-06", plannedDelivery: null }));
    expect(customersClient._internalNoteFromShipment).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("ETA 04.10.2026, ETA warehouse 06.10.2026") }));
  });

  it("logs only the dates that were in the message, and keeps them all (system-31 no. 193)", async () => {
    const dates = { etaPod: "2027-02-10", etaWarehouse: "2027-01-20", plannedDelivery: "2027-01-25" };
    await record({ kind: "rolled", dates, datesInMessage: ["etaPod"] });
    expect(notices.createForCompany).toHaveBeenCalledWith("c1", expect.objectContaining(dates));
    await record({ kind: "rolled", dates, datesInMessage: [] });
    expect(customersClient._internalNoteFromShipment.mock.calls.map(([n]) => n.content)).toEqual([
      "Rolled to a later sailing for job CZ42 · to jana@alza.cz · ETA 10.02.2027",
      "Rolled to a later sailing for job CZ42 · to jana@alza.cz",
    ]);
  });

  it("refuses Sailed while the shipment's sailing is not set to Departed; on no sailing it is taken (system-31 no. 188)", async () => {
    sailings.sailingOfShipment.mockResolvedValue({ vessel: "MSC Anna", voyage: "445W", stage: "closed" });
    await expect(record({ kind: "sailed" })).rejects.toMatchObject({ code: "failed_precondition", message: "This shipment is on MSC Anna 445W, which is not set to Departed yet: set the sailing's stage first." });
    expect(notices.createForCompany).not.toHaveBeenCalled();
    // Another kind is told whatever the stage.
    await record({ kind: "status" });
    sailings.sailingOfShipment.mockResolvedValue({ vessel: "MSC Anna", voyage: "445W", stage: "arrived" });
    await record({ kind: "sailed" });
    sailings.sailingOfShipment.mockResolvedValue(null);
    await record({ kind: "sailed" });
    expect(notices.createForCompany).toHaveBeenCalledTimes(3);
    expect(sailings.sailingOfShipment).toHaveBeenCalledWith("s1", "c1");
  });

  it("refuses Sailed for a shipment marked Short-shipped: it did not go with the sailing it is on", async () => {
    sailings.sailingOfShipment.mockResolvedValue({ vessel: "MSC Anna", voyage: "445W", stage: "departed" });
    sailings.isShortShipped.mockResolvedValueOnce(true);
    await expect(record({ kind: "sailed" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^This shipment is marked Short-shipped on MSC Anna 445W: it did not sail with it\./) });
    expect(sailings.isShortShipped).toHaveBeenCalledWith("s1", "c1");
    expect(notices.createForCompany).not.toHaveBeenCalled();
    await record({ kind: "sailed" });
    expect(notices.createForCompany).toHaveBeenCalledTimes(1);
  });

  it("says who told the customer the same already and when, writing nothing, and records it once that notice was shown (system-31 no. 192)", async () => {
    notices.createUnlessTold.mockResolvedValueOnce({ told: { id: "n0", toldById: "u2", createdAt: new Date("2026-11-22T09:00:00Z") } });
    await expect(record({ kind: "arrival_notice", taskKey: "imp_arrival_notice", seenTold: "" })).rejects.toMatchObject({
      code: "aborted",
      message: "Jana Nová already told the customer this (Arrival notice) on 22.11.2026 10:00. Nothing was recorded now: record it again if you told them once more.",
      details: { alreadyTold: { id: "n0" } },
    });
    expect(tasks.upsert).not.toHaveBeenCalled();
    expect(customersClient._internalNoteFromShipment).not.toHaveBeenCalled();
    await expect(record({ kind: "arrival_notice", seenTold: "n0" })).resolves.toMatchObject({ id: "n1" });
    expect(notices.createUnlessTold).toHaveBeenLastCalledWith("c1", expect.objectContaining({ kind: "arrival_notice" }), null, "n0", true);
    expect(notices.createForCompany).not.toHaveBeenCalled();
  });

  it("judges a roll told already since the shipment's last move", async () => {
    const moved = new Date("2026-11-22T08:00:00Z");
    logRepo.standingLinks.mockResolvedValue([{ shipmentId: "s1", sailingId: "A", linkedAt: new Date("2026-11-20T08:00:00Z"), removedAt: moved, movedToSailingId: "B", vessel: "WEEK 52", voyage: "" }]);
    await record({ kind: "rolled", seenTold: "" });
    expect(logRepo.standingLinks).toHaveBeenCalledWith(["s1"], "c1");
    expect(notices.createUnlessTold).toHaveBeenLastCalledWith("c1", expect.objectContaining({ kind: "rolled" }), moved, "", false);
  });

  it("refuses a told date that is none", async () => {
    for (const day of ["", "4.10.2026", "2026-02-31"]) {
      await expect(record({ dates: { etaPod: day, etaWarehouse: null, plannedDelivery: null } })).rejects.toThrow("is no date");
    }
    expect(notices.createForCompany).not.toHaveBeenCalled();
  });

  it("refuses what isn't a shipment, a kind or a channel", async () => {
    shipments.getByIdForCompany.mockResolvedValueOnce(null);
    await expect(record()).rejects.toThrow("Shipment not found");
    await expect(record({ kind: "gossip" })).rejects.toThrow("no kind of notice");
    await expect(record({ channel: "pigeon" })).rejects.toThrow("how the customer was told");
    expect(notices.createForCompany).not.toHaveBeenCalled();
  });

  it("holds its texts to the characters the dialog takes, Czech ones too", async () => {
    await expect(record({ toldTo: "ř".repeat(500), subject: "ř".repeat(500), note: "ř".repeat(1000) })).resolves.toMatchObject({ id: "n1" });
    await expect(record({ toldTo: "a".repeat(501) })).rejects.toThrow("Who was told is too long (at most 500 characters)");
    await expect(record({ subject: "a".repeat(501) })).rejects.toThrow("The subject is too long (at most 500 characters)");
    await expect(record({ note: "a".repeat(1001) })).rejects.toThrow("The note is too long (at most 1000 characters)");
    expect(notices.createForCompany).toHaveBeenCalledTimes(1);
  });

  it("ticks the task it comes with, and only one that goes with it", async () => {
    await record({ kind: "arrival_notice", taskKey: "imp_arrival_notice" });
    expect(tasks.upsert).toHaveBeenCalledWith("s1", "c1", "imp_arrival_notice", true, "u1");
    await expect(record({ kind: "status", taskKey: "imp_arrival_notice" })).rejects.toThrow("doesn't go with");
  });

  it("logs an arrival notice, an ETA change and a POD with the customer", async () => {
    await record({ kind: "eta_change", channel: "phone" });
    expect(customersClient._internalNoteFromShipment).toHaveBeenCalledWith({ customerId: "cu1", type: "Call", content: expect.stringContaining("ETA change for job CZ42") });
  });

  it("doesn't bury sales' notes under plain status mails", async () => {
    await record({ kind: "status" });
    expect(customersClient._internalNoteFromShipment).not.toHaveBeenCalled();
  });

  it("logs nothing for a job with no customer", async () => {
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customerId: null });
    await record({ kind: "eta_change" });
    expect(customersClient._internalNoteFromShipment).not.toHaveBeenCalled();
  });

  it("keeps the notice when the Customer Database can't be reached", async () => {
    customersClient._internalNoteFromShipment.mockRejectedValue(new Error("away"));
    // ... and names the job, so the dialog can say it is missing from the Communication log (Co-Loading fault 39).
    await expect(record({ kind: "eta_change" })).resolves.toMatchObject({ id: "n1", notLogged: "CZ42" });
  });

  it("names no job when the log got it, or when the notice does not belong there", async () => {
    expect(await record({ kind: "eta_change" })).not.toHaveProperty("notLogged");
    customersClient._internalNoteFromShipment.mockRejectedValue(new Error("away"));
    expect(await record({ kind: "status" })).not.toHaveProperty("notLogged");
    shipments.getByIdForCompany.mockResolvedValue({ ...shipment, customerId: null });
    expect(await record({ kind: "eta_change" })).not.toHaveProperty("notLogged");
  });
});
