import { beforeEach, describe, expect, it, vi } from "vitest";

const logRepo = vi.hoisted(() => ({ noticeLinks: vi.fn(), departureChangesOf: vi.fn(), messageShipments: vi.fn() }));
const sailings = vi.hoisted(() => ({ getKept: vi.fn(), cargoOfShipments: vi.fn(), sailingsOf: vi.fn() }));
const notices = vi.hoisted(() => ({ ofKind: vi.fn(), createForShipments: vi.fn() }));
const customerLog = vi.hoisted(() => ({ _internalNoteFromShipment: vi.fn(), _internalCustomerRefs: vi.fn() }));
vi.mock("../../services/coLoadingSailingShared", () => ({ toItem: (r: object) => ({ ...r }), masterJobArrivalsOf: async () => new Map(), sailingEtasOf: async () => new Map() }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: { get: async () => ({ direction: "export", deliverTo: "Sklad Uhříněves" }) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: customerLog }));
vi.mock("../../lib/userName", () => ({ userNamesOf: async (ids: (string | null)[]) => new Map(ids.flatMap((id) => (id && id !== "u-gone" ? [[id, "Jana Nová"]] : []))) }));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ coLoadingLogRepository: logRepo }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailings }));
vi.mock("../../repositories/shipmentCustomerNotice.repository", () => ({
  // Every kind in one read (ofKinds), from what a test says of each.
  shipmentCustomerNoticeRepository: { ...notices, ofKinds: async (ids: string[], kinds: string[], c: string) => (await Promise.all(kinds.map(async (kind) => ((await notices.ofKind(ids, kind, c)) as object[]).map((n) => ({ kind, ...n }))))).flat() },
}));

import { coLoadingNoticesService as service } from "../../services/coLoadingNotices.service";

// A sailing's "sailed" and "rolled" customer notices (Council Outlay 14, C6) against stand-ins for
// the database: what is refused before anything is written, and that the notices of a recording
// are written together, one on each shipment, each with its own subject.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SAILING = "22222222-2222-4222-8222-222222222222";
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const USER = { userID: "u-user", companyID: COMPANY };
const LINKED = new Date("2026-11-20T08:00:00Z");
const link = (shipmentId: string, jobNumber: string, more = {}) => ({ shipmentId, jobNumber, customer: " Alfa s.r.o. ", status: "Booked [IMP]", linkedAt: LINKED, removedAt: null as Date | null, removedReason: "", removedNote: "", movedToVessel: null as string | null, movedToVoyage: null as string | null, ...more });

beforeEach(() => {
  vi.clearAllMocks();
  sailings.getKept.mockResolvedValue({ id: SAILING, vessel: "MSC Anna", voyage: "445W", stage: "departed" });
  logRepo.noticeLinks.mockResolvedValue([
    link(A, "CZLCL1"),
    link(B, "CZLCL2", { removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedToVessel: "WEEK 52", movedToVoyage: "" }),
  ]);
  logRepo.departureChangesOf.mockResolvedValue([]);
  notices.ofKind.mockResolvedValue([]);
  // Writes what it is given: nobody told the customers meanwhile.
  notices.createForShipments.mockImplementation(async (_company: string, written: unknown[]) => written);
});

describe("recording that a sailing's customers were told", () => {
  it("refuses \"sailed\" before the sailing is set to Departed: nothing is written", async () => {
    sailings.getKept.mockResolvedValue({ id: SAILING, vessel: "MSC Anna", voyage: "445W", stage: "closed" });
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "email" }, USER)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This sailing is not set to Departed yet: set its stage first.",
    });
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });

  it("writes a rolled notice into the customer's Communication log too, and a sailed one not (Owl Council 2, S2)", async () => {
    logRepo.noticeLinks.mockResolvedValue([
      link(A, "CZLCL1", { customerId: "cust-a" }),
      link(B, "CZLCL2", { customerId: "cust-b", removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedToVessel: "WEEK 52", movedToVoyage: "" }),
    ]);
    const recorded = await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "phone" }, USER);
    expect(customerLog._internalNoteFromShipment.mock.calls).toEqual([[{ customerId: "cust-b", type: "Call", content: "Rolled from MSC Anna 445W to WEEK 52: Box full · job CZLCL2 · to Alfa s.r.o." }]]);
    expect(recorded).not.toHaveProperty("notLogged");
    await service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "email" }, USER);
    expect(customerLog._internalNoteFromShipment).toHaveBeenCalledTimes(1);
    // The log cannot be reached, or the shipment has no customer of the Customer Database: the notice stands.
    customerLog._internalNoteFromShipment.mockRejectedValue(new Error("customers down"));
    // ... and the answer names it, so the screen can say it (COL-2785); one that got there is not named.
    expect((await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "email" }, USER)).notLogged).toEqual(["CZLCL2"]);
    expect(notices.createForShipments).toHaveBeenCalledTimes(3);
  });

  it("writes one notice on each shipment, each once, with its own subject, all in one go", async () => {
    await service.record(SAILING, { kind: "sailed", shipmentIds: [A, A], channel: "phone", note: "  Told Petr " }, USER);
    expect(notices.createForShipments).toHaveBeenCalledTimes(1);
    expect(notices.createForShipments).toHaveBeenCalledWith(COMPANY, [{ shipmentId: A, kind: "sailed", channel: "phone", toldTo: "Alfa s.r.o.", subject: "Sailed on MSC Anna 445W", note: "Told Petr", toldById: "u-user" }], new Map());
  });

  it("does not record a rolled customer told again for the same move: a double click or a retry writes one notice and one log entry (Test Council S1-12)", async () => {
    logRepo.noticeLinks.mockResolvedValue([
      link(A, "CZLCL1"),
      link(B, "CZLCL2", { customerId: "cust-b", removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedToVessel: "WEEK 52", movedToVoyage: "" }),
    ]);
    // Told since it was moved.
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "rolled" ? [{ shipmentId: B, createdAt: new Date("2026-11-22T09:00:00Z"), toldById: null, channel: "email" }] : []));
    const now = await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "email" }, USER);
    expect(notices.createForShipments).not.toHaveBeenCalled();
    expect(customerLog._internalNoteFromShipment).not.toHaveBeenCalled();
    expect(now.rolled[0]).toMatchObject({ shipmentId: B, told: { channel: "email" } });
    // ... and the answer says that nothing was written (Co-Loading fault 38).
    expect(now.recorded).toBe(0);
    // "Sailed" told again stands as before: the latest word.
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "sailed" ? [{ shipmentId: A, createdAt: new Date("2026-11-23T09:00:00Z"), toldById: null, channel: "email" }] : []));
    await service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "phone" }, USER);
    expect(notices.createForShipments).toHaveBeenCalledTimes(1);
  });

  it("answers how many it wrote, not how many were ticked: one told of the roll already is left out (Co-Loading fault 38)", async () => {
    const rolled = { removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", movedToVessel: "WEEK 52", movedToVoyage: "" };
    logRepo.noticeLinks.mockResolvedValue([link(A, "CZLCL1", rolled), link(B, "CZLCL2", rolled)]);
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "rolled" ? [{ id: "n-1", shipmentId: B, createdAt: new Date("2026-11-22T09:00:00Z"), toldById: null, channel: "email" }] : []));
    expect((await service.record(SAILING, { kind: "rolled", shipmentIds: [A, B], channel: "email" }, USER)).recorded).toBe(1);
    expect(notices.createForShipments).toHaveBeenCalledWith(COMPANY, [expect.objectContaining({ shipmentId: A })], expect.anything());
    // Told by a colleague since the list was read: written by neither this recording nor its count.
    notices.createForShipments.mockResolvedValue([]);
    expect((await service.record(SAILING, { kind: "rolled", shipmentIds: [A, B], channel: "email" }, USER)).recorded).toBe(0);
  });

  it("hands on the latest notice of each shipment it judged on, and writes no log entry for one told meanwhile (two clicks at once)", async () => {
    logRepo.noticeLinks.mockResolvedValue([
      link(A, "CZLCL1", { customerId: "cust-a" }),
      link(B, "CZLCL2", { customerId: "cust-b", removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedToVessel: "WEEK 52", movedToVoyage: "" }),
    ]);
    // Told about an earlier move: the latest rolled notice it saw is handed on, the newest first.
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) =>
      kind === "rolled"
        ? [
            { id: "n-2", shipmentId: B, createdAt: new Date("2026-11-21T09:00:00Z"), toldById: null, channel: "email" },
            { id: "n-1", shipmentId: B, createdAt: new Date("2026-11-20T09:00:00Z"), toldById: null, channel: "email" },
          ]
        : [],
    );
    // The other click wrote its notice first: the repository finds it under the shipment's lock and writes none.
    notices.createForShipments.mockResolvedValue([]);
    await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "phone" }, USER);
    expect(notices.createForShipments).toHaveBeenCalledWith(COMPANY, [expect.objectContaining({ shipmentId: B, kind: "rolled" })], new Map([[B, "n-2"]]));
    expect(customerLog._internalNoteFromShipment).not.toHaveBeenCalled();
  });

  it("names where a rolled shipment went and why", async () => {
    await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "email" }, USER);
    expect(notices.createForShipments).toHaveBeenCalledWith(COMPANY, [expect.objectContaining({ shipmentId: B, kind: "rolled", subject: "Rolled from MSC Anna 445W to WEEK 52: Box full" })], new Map());
  });

  it("refuses a shipment that is not on that list, a kind or a way that is none, and a long note: nothing is written", async () => {
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A, B], channel: "email" }, USER)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/^CZLCL2: no longer on this list/) });
    await expect(service.record(SAILING, { kind: "lost", shipmentIds: [A], channel: "email" }, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "pigeon" }, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "email", note: "x".repeat(501) }, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });

  it("records none when a shipment is gone by the time they are written, and says so", async () => {
    notices.createForShipments.mockResolvedValue(null);
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "email" }, USER)).rejects.toMatchObject({ code: "not_found", message: "A ticked shipment was not found: nothing was recorded. Read the list again." });
  });

  it("with what the list showed, records Sailed again only for somebody who saw who told the customer last (system-31 no. 192)", async () => {
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "sailed" ? [{ id: "n-1", shipmentId: A, createdAt: new Date("2026-11-23T09:00:00Z"), toldById: "u-1", channel: "email" }] : []));
    const again = (seen?: { shipmentId: string; toldAt?: string }[]) => service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "phone", seen }, USER);
    await expect(again([{ shipmentId: A }])).rejects.toMatchObject({ code: "aborted", message: "The customer was told already. CZLCL1: Jana Nová, 23.11.2026 10:00. Nothing was recorded: record it again if you told them once more." });
    expect(notices.createForShipments).not.toHaveBeenCalled();
    expect((await again([{ shipmentId: A, toldAt: "2026-11-23T09:00:00.000Z" }])).recorded).toBe(1);
    // A caller that does not send it records as before.
    expect((await again()).recorded).toBe(1);
  });

  it("records a customer told of the first move as told of the second, with the sailing the shipment is on now (system-31 no. 199)", async () => {
    const onNow = { name: "WEEK 1", since: new Date("2026-11-24T08:00:00Z") };
    logRepo.noticeLinks.mockResolvedValue([link(B, "CZLCL2", { removedAt: new Date("2026-11-22T08:00:00Z"), removedReason: "moved", removedNote: "", movedToVessel: "WEEK 52", movedToVoyage: "", onNow })]);
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "rolled" ? [{ id: "n-1", shipmentId: B, createdAt: new Date("2026-11-22T09:00:00Z"), toldById: null, channel: "email" }] : []));
    expect((await service.list(SAILING, COMPANY)).rolled[0]).toMatchObject({ movedTo: "WEEK 1", told: null });
    await service.record(SAILING, { kind: "rolled", shipmentIds: [B], channel: "email" }, USER);
    expect(notices.createForShipments).toHaveBeenCalledWith(COMPANY, [expect.objectContaining({ subject: "Rolled from MSC Anna 445W to WEEK 1" })], new Map([[B, "n-1"]]));
  });

  it("shows who told each customer, and nobody where that account is not found", async () => {
    for (const [toldById, toldByName] of [["u-1", "Jana Nová"], ["u-gone", ""], [null, ""]] as const) {
      notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "sailed" ? [{ id: "n-1", shipmentId: A, createdAt: new Date("2026-11-23T09:00:00Z"), toldById, channel: "email" }] : []));
      expect((await service.list(SAILING, COMPANY)).sailed.find((r) => r.shipmentId === A)?.told).toMatchObject({ byName: toldByName });
    }
  });

  it("is not found for another company's sailing", async () => {
    sailings.getKept.mockResolvedValue(null);
    await expect(service.record(SAILING, { kind: "sailed", shipmentIds: [A], channel: "email" }, USER)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("left behind and changed dates (Council Outlay 19, S1, S2)", () => {
  const departed = { id: SAILING, vessel: "MSC Anna", voyage: "445W", stage: "closed", departureDate: "2026-12-10" };
  beforeEach(() => {
    sailings.getKept.mockResolvedValue(departed);
    logRepo.noticeLinks.mockResolvedValue([
      { ...link(A, "CZLCL1"), customerId: "c-1", loadState: "short_shipped", loadStateAt: new Date("2026-11-25T08:00:00Z"), shortReason: "no_space", shortNote: "" },
      { ...link(B, "CZLCL2"), customerId: "c-2", loadState: "booked" },
    ]);
    logRepo.departureChangesOf.mockResolvedValue([{ sailingId: SAILING, from: "2026-12-05", to: "2026-12-10", changedAt: new Date("2026-11-26T08:00:00Z") }]);
    // B's customer was told a status while the departure was 05.12.
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "status" ? [{ id: "n-1", shipmentId: B, createdAt: new Date("2026-11-24T09:00:00Z"), toldById: null, channel: "email", etaPod: null, subject: "" }] : []));
  });

  it("lists who was left behind with why, and whose dates moved with the day told and the day now", async () => {
    const lists = await service.list(SAILING, COMPANY);
    expect(lists.leftBehind).toEqual([{ shipmentId: A, jobNumber: "CZLCL1", customer: " Alfa s.r.o. ", reason: "No space", told: null }]);
    expect(lists.datesChanged).toMatchObject([{ shipmentId: B, moved: [{ what: "Departure", told: "2026-12-05", now: "2026-12-10" }], told: null }]);
  });

  it("records each on its shipment and in the customer's Communication log", async () => {
    await service.record(SAILING, { kind: "left_behind", shipmentIds: [A], channel: "phone" }, USER);
    await service.record(SAILING, { kind: "dates_changed", shipmentIds: [B], channel: "email" }, USER);
    expect(notices.createForShipments.mock.calls.map((c) => (c[1] as { kind: string; subject: string }[])[0])).toMatchObject([
      { kind: "left_behind", subject: expect.stringMatching(/^Left behind by MSC Anna 445W: /) },
      { kind: "dates_changed", subject: "New dates of MSC Anna 445W: departure 10.12.2026, was 05.12.2026" },
    ]);
    expect(customerLog._internalNoteFromShipment.mock.calls.map((c) => (c[0] as { customerId: string }).customerId)).toEqual(["c-1", "c-2"]);
  });

  it("refuses one that is not on that list, and writes no second notice to one told", async () => {
    await expect(service.record(SAILING, { kind: "left_behind", shipmentIds: [B], channel: "phone" }, USER)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("no longer marked Short-shipped") });
    notices.ofKind.mockImplementation(async (_ids: unknown, kind: unknown) => (kind === "left_behind" ? [{ id: "n-2", shipmentId: A, createdAt: new Date("2026-11-25T09:00:00Z"), toldById: null, channel: "phone" }] : []));
    expect(await service.record(SAILING, { kind: "left_behind", shipmentIds: [A], channel: "phone" }, USER)).toMatchObject({ recorded: 0 });
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });
});

describe("the messages to a sailing's customers (Council Outlay 19, S3, S4)", () => {
  const open = { id: SAILING, serviceId: "srv", vessel: "WEEK 51", voyage: "", stage: "open", departureDate: "2099-12-10", cutoffDate: "2099-12-05", cutoffTime: "" };
  const shipment = (id: string, more = {}) => ({ id, jobNumber: id === A ? "CZLCL1" : "CZLCL2", customer: "Alfa", customerId: "cust-a", customerPic: "", customerPicContactId: null, customerReference: "PO-1", consignee: "", consigneeId: null, consigneeContact: "", consigneeContactId: null, pol: "P", pod: "D", estimatedDeparture: null, actualDeparture: null, estimatedArrival: null, actualArrival: null, etaWarehouse: null, ...more });
  beforeEach(() => {
    sailings.getKept.mockResolvedValue(open);
    logRepo.noticeLinks.mockResolvedValue([link(A, "CZLCL1", { customerId: "cust-a", consignee: "Beta a.s.", consigneeId: "cust-b", toConfirm: true }), link(B, "CZLCL2", { customerId: "cust-a", consignee: "Typed by hand", consigneeId: null, toConfirm: true })]);
    logRepo.messageShipments.mockResolvedValue([shipment(A, { consignee: "Beta", consigneeId: "cust-b" }), shipment(B)]);
    sailings.cargoOfShipments.mockResolvedValue(new Map([[A, { freightMode: "Sea LCL", pcs: "4", totalWeightTons: "0.5", totalVolumeCbm: "2", cargoDimensions: [], containers: [] }]]));
    sailings.sailingsOf.mockResolvedValue([{ shipmentId: A, sailingId: SAILING }, { shipmentId: B, sailingId: SAILING }]);
    customerLog._internalCustomerRefs.mockResolvedValue({ customers: [{ id: "cust-a", companyName: "Alfa s.r.o.", roles: ["agent"], language: "en" }, { id: "cust-b", companyName: "Beta a.s.", roles: ["customer"], language: "cs" }], contacts: [{ id: "k1", customerId: "cust-b", name: "Eva", email: "eva@example.test", phone: "", isMain: true }] });
    customerLog._internalNoteFromShipment.mockResolvedValue(undefined);
  });

  it("says who each goes to, in which language, and where the cargo is delivered: an overseas agent's shipment to its consignee", async () => {
    const read = await service.messages(SAILING, "booking_confirmed", [A, B, A], COMPANY);
    expect(read.companiesRead).toBe(true);
    expect(read.sailings).toMatchObject([{ id: SAILING, deliverTo: "Sklad Uhříněves", direction: "export" }]);
    expect(read.shipments.map((s) => [s.jobNumber, s.recipient, s.contact?.email ?? null, s.colli, s.weightKg])).toEqual([
      ["CZLCL1", { party: "consignee", id: "cust-b", name: "Beta a.s.", language: "cs", agent: "Alfa" }, "eva@example.test", 4, 500],
      ["CZLCL2", { party: "customer", id: "cust-a", name: "Alfa s.r.o.", language: "en" }, null, 0, 0],
    ]);
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });

  it("leaves the languages and contacts out, and says so, when the Customer Database does not answer", async () => {
    customerLog._internalCustomerRefs.mockRejectedValue(new Error("down"));
    const read = await service.messages(SAILING, "booking_confirmed", [B], COMPANY);
    expect(read.companiesRead).toBe(false);
  });

  it("takes only shipments on the list, and confirms no booking on a sailing that left", async () => {
    await expect(service.messages(SAILING, "booking_confirmed", ["00000000-0000-4000-8000-0000000000c3"], COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    sailings.getKept.mockResolvedValue({ ...open, stage: "departed" });
    await expect(service.messages(SAILING, "booking_confirmed", [A], COMPANY)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("This sailing has left") });
    await expect(service.record(SAILING, { kind: "booking_confirmed", shipmentIds: [A], channel: "email" }, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });

  it("records the consignee as the one told, in its own log, with the ETA the message gave", async () => {
    await service.record(SAILING, { kind: "booking_confirmed", shipmentIds: [A, B], channel: "email", told: [{ shipmentId: A, party: "consignee", eta: "2099-12-30" }] }, USER);
    expect(notices.createForShipments).toHaveBeenCalledWith(
      COMPANY,
      [expect.objectContaining({ shipmentId: A, kind: "booking_confirmed", toldTo: "Beta a.s.", etaPod: "2099-12-30", subject: "Booking confirmed on WEEK 51" }), expect.not.objectContaining({ etaPod: expect.anything() })],
      new Map(),
    );
    expect(customerLog._internalNoteFromShipment.mock.calls.map(([c]) => [c.customerId, c.type])).toEqual([["cust-b", "Email"], ["cust-a", "Email"]]);
  });

  it("refuses a consignee that is not in the Customer Database, a party that is none and an ETA that is no day: nothing is written", async () => {
    const record = (told: object[]) => service.record(SAILING, { kind: "booking_confirmed", shipmentIds: [B], channel: "email", told: told as never }, USER);
    await expect(record([{ shipmentId: B, party: "consignee" }])).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("CZLCL2") });
    await expect(record([{ shipmentId: B, party: "shipper" }])).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(record([{ shipmentId: B, party: "customer", eta: "2099-02-31" }])).rejects.toMatchObject({ code: "invalid_argument" });
    expect(notices.createForShipments).not.toHaveBeenCalled();
  });
});
