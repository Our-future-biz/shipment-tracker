import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The haulier's page runs for real against in-memory repositories (truckingFakes): the token,
// the one answer, and the POD upload with its stamps and what it owes the job.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: {}, shipments: {}, quotes: {}, holidays: {} }));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
vi.mock("../../../lib/outbox/serviceIdentity", async () => (await import("./truckingFakes")).serviceIdentityModule);
vi.mock("../repositories/consignment.repository", async (orig) => ({
  ...(await orig<object>()),
  consignmentRepository: (await import("./truckingFakes")).consignmentRepository,
}));
vi.mock("../repositories/trip.repository", async () => ({ tripRepository: (await import("./truckingFakes")).tripRepository }));
vi.mock("../repositories/truckingDocument.repository", async () => ({ truckingDocumentRepository: (await import("./truckingFakes")).truckingDocumentRepository }));
vi.mock("../repositories/truckingOutbox.repository", async () => ({ truckingOutboxRepository: (await import("./truckingFakes")).truckingOutboxRepository }));
vi.mock("../repositories/event.repository", async () => (await import("./truckingFakes")).eventModule);
vi.mock("../repositories/exception.repository", async () => ({ exceptionRepository: (await import("./truckingFakes")).exceptionRepository }));
vi.mock("../repositories/internal.repository", async () => ({ internalRepository: (await import("./truckingFakes")).internalRepository }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", async () => ({ settingsService: { get: vi.fn(async () => (await import("./truckingFakes")).settings()) } }));
vi.mock("../services/truckingOutbox.service", () => ({ deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })) }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "") }));
const hauliers = vi.hoisted(() => ({ find: vi.fn(async (): Promise<{ profile: { blocked: boolean } } | null> => null) }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: hauliers }));

import { publicOrderService, LINK_INVALID } from "../services/publicOrder.service";
import { consignmentService } from "../services/consignment.service";
import { shipments } from "~encore/clients";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { truckingDocumentBucket } from "../storage/documentBucket";
import { newToken } from "../lib/haulierToken";
import { HAULIER_BLOCKED_LINK } from "../lib/portalRules";
import { COMPANY, CUSTOMER, HAULIER, SERVICE_USER, SHIPMENT, TX, eventsOf, load, outboxOf, resetStore, stop, store, settings } from "./truckingFakes";
import { CONDITIONS_NOT_ACCEPTED } from "../lib/consignmentRules";

const SENDER = "00000000-0000-0000-0000-000000000003";
const PDF = Buffer.from("%PDF-1.7\n%…").toString("base64");
const HTML = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");

async function ordered(opts: { expiresAt?: Date; confirmed?: boolean } = {}) {
  const trip = await tripRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "LCZ2026000002",
    haulierCustomerId: HAULIER,
    haulierName: "Bravo Trans",
    plannedPickupDate: "2026-10-16",
    status: opts.confirmed ? "CONFIRMED" : "ORDERED",
    orderSentAt: new Date("2026-10-14T08:00:00Z"),
    orderSentByUserId: SENDER,
    orderSentByRole: "user",
    ourCompanyName: "SSL Forwarding s.r.o.",
    confirmedAt: opts.confirmed ? new Date("2026-10-14T09:00:00Z") : null,
    buy: { source: "MANUAL", total: 9000, currency: "CZK" } as never,
  });
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "TCZ2026000005",
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    status: opts.confirmed ? "CONFIRMED" : "ORDERED",
    pickupDate: "2026-10-16",
    pickup: { ...stop({ windowFrom: "2026-10-16T04:00:00Z", windowTo: "2026-10-16T08:00:00Z" }), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sell: { source: "TARIFF", total: 12000, currency: "CZK" } as never,
    sellCzk: 12000,
    tripId: trip.id,
    confirmedAt: opts.confirmed ? new Date("2026-10-14T09:00:00Z") : null,
  });
  const { token, hash } = newToken();
  await tripRepository.renewLink(TX as never, COMPANY, trip.id, hash, opts.expiresAt ?? new Date("2026-11-15T22:59:59Z"));
  return { trip, c, token };
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("the link", () => {
  it("is refused to a blocked haulier, as the portal is: no view, no answer", async () => {
    const { token } = await ordered();
    hauliers.find.mockResolvedValueOnce({ profile: { blocked: true } }).mockResolvedValueOnce({ profile: { blocked: true } });
    await expect(publicOrderService.get(token)).rejects.toMatchObject({ code: "permission_denied", message: HAULIER_BLOCKED_LINK });
    await expect(publicOrderService.respond(token, { action: "confirm", name: "Petr", reason: "" })).rejects.toMatchObject({ code: "permission_denied" });
    expect(hauliers.find).toHaveBeenCalledWith(COMPANY, HAULIER);
  });

  it("shows the order without the customer's price: the buy price only, no site ids", async () => {
    const { token } = await ordered();
    const order = await publicOrderService.get(token);
    expect(order).toMatchObject({
      orderNumber: "LCZ2026000002",
      haulierName: "Bravo Trans",
      ourCompany: "SSL Forwarding s.r.o.",
      status: "AWAITING_CONFIRMATION",
      agreedPrice: { total: 9000, currency: "CZK" },
      podUploaded: false,
      linkExpiresAt: "2026-11-15T22:59:59.000Z",
    });
    expect(order.pickup).not.toHaveProperty("id");
    expect(order.pickup).not.toHaveProperty("siteId");
    expect(JSON.stringify(order)).not.toContain("12000");
  });

  it("words the windows in Prague time, as the transport order prints them, whatever the haulier's phone is set to", async () => {
    const { token } = await ordered();
    expect((await publicOrderService.get(token)).windowText).toEqual({ pickup: "16 Oct 2026, 06:00–10:00", delivery: "" });
  });

  it("answers the same 404 for an unknown, malformed, expired or revoked link and a cancelled trip", async () => {
    const { token, trip } = await ordered();
    const expired = await ordered({ expiresAt: new Date("2026-10-15T09:00:00Z") });
    const notFound = { code: "not_found", message: LINK_INVALID };
    await expect(publicOrderService.get(newToken().token)).rejects.toMatchObject(notFound);
    await expect(publicOrderService.get("short")).rejects.toMatchObject(notFound);
    await expect(publicOrderService.get(expired.token)).rejects.toMatchObject(notFound);
    store.trips.find((t) => t.id === trip.id)!.cancelledAt = new Date();
    await expect(publicOrderService.get(token)).rejects.toMatchObject(notFound);
    // A revoked link (its trip's links revoked, as a cancel or swap does) answers the same.
    const revoked = await ordered();
    await tripRepository.revokeLinks(TX as never, COMPANY, revoked.trip.id);
    await expect(publicOrderService.get(revoked.token)).rejects.toMatchObject(notFound);
    // A re-sent order keeps the driver's link working (Owl Council 3, T9).
    const resent = await ordered();
    await tripRepository.renewLink(TX as never, COMPANY, resent.trip.id, newToken().hash, new Date("2026-12-01T00:00:00Z"));
    await expect(publicOrderService.get(resent.token)).resolves.toMatchObject({ orderNumber: expect.any(String) });
  });
});

describe("the stop contacts (Owl Council 3, C9)", () => {
  it("shows them until 14 days after the delivery, then the link says they are no longer shown", async () => {
    const { token, c } = await ordered();
    const shown = await publicOrderService.get(token);
    expect(shown.contactsHidden).toBe(false);
    expect(shown.delivery.contactName).toBe(c.delivery.contactName);
    const row = store.consignments.find((x) => x.id === c.id)!;
    row.pickedUpAt = new Date(Date.now() - 16 * 86_400_000);
    row.deliveredAt = new Date(Date.now() - 15 * 86_400_000);
    const old = await publicOrderService.get(token);
    expect(old.contactsHidden).toBe(true);
    expect(old.pickup).toMatchObject({ contactName: "", contactPhone: "" });
    expect(old.delivery).toMatchObject({ contactName: "", contactPhone: "", city: c.delivery.city });
  });
});

describe("confirm or reject, once", () => {
  it("confirms through the link: trip and consignment confirmed by the haulier", async () => {
    const { token, c } = await ordered();
    const order = await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(order.status).toBe("CONFIRMED");
    expect(store.trips[0]).toMatchObject({ status: "CONFIRMED", confirmedVia: "LINK", confirmedBy: "Eva (haulier)" });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "CONFIRMED", confirmedBy: "Eva (haulier)" });
    await expect(publicOrderService.respond(token, { action: "REJECT", name: "Eva", reason: "No truck" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This transport order was already answered",
    });
  });

  it("a Confirm gives the truck and the driver, and accepts our carrier conditions once we have them (Owl Council 3, C5 · H8, D27)", async () => {
    const { token, c } = await ordered();
    const truck = { tractorPlate: "1ab 2345", trailerPlate: "2CD6789", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
    await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck, tractorPlate: "" })).rejects.toMatchObject({ message: "Give the truck's registration plate" });
    await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck, driverPhone: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    const { settingsService } = await import("../services/settings.service");
    const withConditions = { ...settings(), carrierConditions: { text: "1. The carrier…", version: 2, savedAt: "2026-11-27T08:00:00Z", savedBy: "Jana" } };
    vi.mocked(settingsService.get).mockResolvedValue(withConditions);
    expect((await publicOrderService.get(token)).conditions).toEqual({ version: 2, text: "1. The carrier…" });
    await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck })).rejects.toMatchObject({ message: CONDITIONS_NOT_ACCEPTED });
    const order = await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck, acceptConditions: true });
    expect(order.vehicle).toEqual({ tractorPlate: "1AB2345", trailerPlate: "2CD6789", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(store.trips[0]).toMatchObject({ conditionsAccepted: { version: 2, by: "Eva (haulier)" } });
    // The job learns the truck's plate; the history keeps the plate, never the driver's name or phone (C9).
    expect(outboxOf("plate").map((r) => r.payload)).toContainEqual({ plateNumber: "1AB2345" });
    const summary = (eventsOf("transport_order_confirmed")[0]!.payload as { summary: string }).summary;
    expect(summary).toContain("truck 1AB2345 / 2CD6789, driver given; our carrier conditions v2 accepted");
    expect(summary).not.toContain("Petr");
    vi.mocked(settingsService.get).mockResolvedValue(settings());
    void c;
  });

  it("a rejection needs the name and the reason, and shows on the worklist", async () => {
    const { token } = await ordered();
    await expect(publicOrderService.respond(token, { action: "REJECT", name: "Eva", reason: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(publicOrderService.respond(token, { action: "REJECT", name: "", reason: "No truck" })).rejects.toMatchObject({ code: "invalid_argument" });
    const order = await publicOrderService.respond(token, { action: "REJECT", name: "Eva", reason: "No truck free" });
    expect(order.status).toBe("REJECTED");
    expect(eventsOf("transport_order_rejected")[0]).toMatchObject({ byName: "Eva (haulier)", payload: expect.objectContaining({ reason: "No truck free" }) });
  });
});

describe("POD through the link", () => {
  it("takes the job's department as it is now before the POD freezes it, as a POD stamped in the app does (C7)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    const refresh = vi.spyOn(consignmentService, "refreshDepartments");
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
    expect(refresh).toHaveBeenCalledWith(expect.objectContaining({ companyID: COMPANY }), [expect.objectContaining({ id: c.id, podReceivedAt: null })], { warn: false });
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(truckingDocumentBucket.upload).mock.invocationCallOrder[0]!);
    refresh.mockRestore();
  });

  // The link brings no signed-in user, so Encore passes no auth along: Shipments is asked as the
  // service identity, else it refuses and the POD freezes the department from before (T9).
  it("stamps the department the job has now, also when it moved since the booking (asked as the service identity)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { department: "Road Department", internal: false });
    const basics = vi.fn(async (_req: { ids: string[] }, opts?: { authData?: { companyID: string } }) => {
      if (!opts?.authData) throw Object.assign(new Error("Unauthenticated"), { code: "unauthenticated" });
      return { shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER, department: opts.authData.companyID === COMPANY ? "Operation Department" : "" }] };
    });
    Object.assign(shipments, { _internalShipmentBasics: basics });
    try {
      await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
    } finally {
      Object.assign(shipments, { _internalShipmentBasics: undefined });
    }
    expect(basics).toHaveBeenCalledWith({ ids: [SHIPMENT] }, { authData: { userID: SERVICE_USER, companyID: COMPANY, role: "user" } });
    const row = store.consignments.find((x) => x.id === c.id)!;
    expect(row).toMatchObject({ department: "Operation Department", internal: true, podSource: "HAULIER" });
    expect(row.podReceivedAt).not.toBeNull();
  });

  it("stores the file and stamps picked up, delivered and POD received (source HAULIER); owes the job its dates, and Billing once our team checked the POD", async () => {
    const { token, c } = await ordered({ confirmed: true });
    const order = await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "K. Malá", condition: "CLEAN" });
    expect(order).toMatchObject({ status: "DELIVERED", podUploaded: true });
    expect(truckingDocumentBucket.upload).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${COMPANY}/${c.id}/`)), expect.any(Buffer), { contentType: "application/pdf" });
    expect(store.documents[0]).toMatchObject({ kind: "POD", source: "HAULIER", contentType: "application/pdf", uploadedBy: "Bravo Trans (haulier), received by K. Malá", haulierCondition: "CLEAN" });
    const row = store.consignments.find((x) => x.id === c.id)!;
    // In, and waiting for our team's check (Owl Council 3, R9 · C2): no Billing yet.
    expect(row).toMatchObject({ status: "POD_RECEIVED", podSource: "HAULIER", podCheckedAt: null });
    expect(outboxOf("billing")).toEqual([]);
    await consignmentService.checkPod({ userID: "00000000-0000-0000-0000-0000000000f1", companyID: COMPANY, role: "user" }, c.id, { condition: "CLEAN" });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "READY_TO_BILL", podCondition: "CLEAN" });
    expect(row.pickedUpAt!.toISOString()).toBe("2026-10-15T08:30:00.000Z");
    expect(row.deliveredAt!.toISOString()).toBe("2026-10-15T08:30:00.000Z");
    expect(row.podReceivedAt!.toISOString()).toBe("2026-10-15T10:00:00.000Z");
    expect(store.trips[0]!.status).toBe("DONE");
    // Sent to Shipments as the user who sent the transport order.
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ payload: { actualDeliveryDate: "2026-10-15" }, actingUserId: SERVICE_USER, actingRole: "user" })]);
    // Billing goes out as the person who checked the POD.
    expect(outboxOf("billing")).toEqual([expect.objectContaining({ shipmentId: SHIPMENT, actingUserId: "00000000-0000-0000-0000-0000000000f1" })]);
    expect(eventsOf("stamp_set").map((e) => (e.payload as { facts: { kind: string } }).facts.kind)).toEqual(["pickedUp", "delivered", "podReceived"]);
    expect(eventsOf("pod_checked")).toHaveLength(1);
  });

  // The document's row locks the consignment, and the POD then settles the job's Billing over all
  // its consignments: the job is locked first (after the POD's own lock), or two PODs of one job at
  // the same moment deadlock.
  it("locks the job's consignments before the document and the stamps are written", async () => {
    const { token } = await ordered({ confirmed: true });
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
    const lock = vi.mocked(consignmentRepository.forShipmentLocked).mock.invocationCallOrder[0]!;
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(SHIPMENT);
    expect(lock).toBeGreaterThan(vi.mocked(truckingDocumentRepository.lockPod).mock.invocationCallOrder[0]!);
    expect(lock).toBeLessThan(vi.mocked(truckingDocumentRepository.insert).mock.invocationCallOrder[0]!);
    expect(lock).toBeLessThan(vi.mocked(consignmentRepository.update).mock.invocationCallOrder[0]!);
  });

  // Owl Council 3, R9 · C2: the haulier says whether the CMR has remarks, and when it delivered - the
  // upload's own time is not the delivery's. Refused before anything is stored.
  it("asks the haulier's word on the POD and, for a delivery not stamped yet, when it was delivered", async () => {
    const { token } = await ordered({ confirmed: true });
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringContaining("Uveďte, zda má CMR / dodací list výhrady"),
    });
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: null, receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Give the day and time of delivery / Uveďte den a čas doručení",
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "REMARKS", remarks: "1 carton dented" });
    expect(store.documents[0]).toMatchObject({ haulierCondition: "REMARKS", haulierRemarks: "1 carton dented" });
    expect(eventsOf("document_uploaded")[0]!.payload).toMatchObject({ summary: expect.stringContaining("with remarks, says the haulier: 1 carton dented") });
  });

  it("one POD per stop: a second is refused before anything is stored (a manager replaces it in the app)", async () => {
    const { token } = await ordered({ confirmed: true });
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
    vi.mocked(truckingDocumentBucket.upload).mockClear();
    await expect(publicOrderService.pod(token, { fileName: "pod2.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("A POD for this stop is already uploaded"),
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    expect(store.documents).toHaveLength(1);
    expect(eventsOf("stamp_set")).toHaveLength(3);
    // Billing waits for our team's check of the one POD.
    expect(outboxOf("billing")).toHaveLength(0);
  });

  it("only once the order is confirmed: nothing is stamped or stored before", async () => {
    const { token } = await ordered();
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Confirm the transport order first: the POD can be uploaded once the order is confirmed.",
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    expect(eventsOf("stamp_set")).toHaveLength(0);
  });

  it("runs the portal's stamp rules before storing, and removes the file when the transaction fails", async () => {
    const { token, c } = await ordered({ confirmed: true });
    // The trip's order is taken back meanwhile: the pick-up may not be stamped.
    const row = store.trips[0]!;
    row.orderSentAt = null;
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Send the transport order before stamping the pick-up",
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    row.orderSentAt = new Date("2026-10-14T08:00:00Z");
    // A stamp refused inside the transaction (the consignment changed meanwhile): the stored file goes.
    vi.spyOn(consignmentRepository, "update").mockResolvedValueOnce(null);
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toBeTruthy();
    const key = vi.mocked(truckingDocumentBucket.upload).mock.calls[0]![0];
    expect(key).toMatch(new RegExp(`^${COMPANY}/${c.id}/`));
    expect(truckingDocumentBucket.remove).toHaveBeenCalledWith(key);
  });

  it("takes photos and PDFs only, at most 10 MB, and not on a rejected order", async () => {
    const { token } = await ordered({ confirmed: true });
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: HTML, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({ code: "invalid_argument" });
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 0);
    big.write("%PDF-");
    await expect(publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: big.toString("base64"), deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      message: "The file is larger than 10 MB",
    });
    const rejected = await ordered();
    await publicOrderService.respond(rejected.token, { action: "REJECT", name: "Eva", reason: "No truck" });
    await expect(publicOrderService.pod(rejected.token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" })).rejects.toMatchObject({
      message: "This transport order was rejected",
    });
    expect(store.documents).toHaveLength(0);
  });
});
