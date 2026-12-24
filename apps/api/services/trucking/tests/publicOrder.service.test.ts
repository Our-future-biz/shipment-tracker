import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The haulier's page runs for real against in-memory repositories (truckingFakes): the token,
// the one answer, and the POD upload with its stamps and what it owes the job.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  // Every haulier screened and clear unless a test says otherwise (Test Council S10-Q1).
  customers: { _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })), },
  shipments: {},
  quotes: {},
  // Our company: no details saved or read, so its registered name stands in (OR30-1207).
  invoicing: { invoiceProfileGet: vi.fn(async () => Promise.reject(new Error("not read"))) },
  sales: { prefGet: vi.fn(async () => ({ value: null })) },
  auth: { _internalCompanyName: vi.fn(async () => ({ name: "Registered Name s.r.o." })) },
  holidays: {},
}));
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
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "") }));
const hauliers = vi.hoisted(() => ({ find: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: hauliers }));

import { publicOrderService, LINK_INVALID } from "../services/publicOrder.service";
import { consignmentService } from "../services/consignment.service";
import { auth, customers, shipments } from "~encore/clients";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { truckingDocumentBucket } from "../storage/documentBucket";
import { newToken } from "../lib/haulierToken";
import { keepingConfirmation } from "../lib/orderCopies";
import { COMPANY, CUSTOMER, HAULIER, SERVICE_USER, SHIPMENT, TX, eventsOf, load, outboxOf, resetStore, stop, store, storedHaulier, settings } from "./truckingFakes";
import { CONDITIONS_CHANGED, CONDITIONS_NOT_ACCEPTED, ORDER_CHANGED_HAULIER, ORDER_ON_HOLD_HAULIER, ORDER_SENT_AGAIN } from "../lib/consignmentRules";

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
    createdAt: new Date("2026-10-13T08:00:00Z"),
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
  hauliers.find.mockResolvedValue(storedHaulier());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("the link", () => {
  // Council Outlay 16, D25 (c): a block stops new work only.
  it("a haulier whose licence ended or that became an unreliable VAT payer confirms nothing on its link (Owl Council 4, K2)", async () => {
    for (const papers of [{ licenceUnlimited: false, licenceValidTo: "2026-10-14" }, { vatUnreliable: true }]) {
      resetStore();
      const { token } = await ordered();
      hauliers.find.mockResolvedValue(storedHaulier(papers));
      await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Petr", reason: "" })).rejects.toMatchObject({ message: ORDER_ON_HOLD_HAULIER });
      expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
    }
  });

  it("of an order a blocked haulier never confirmed answers the same 404 for everything: it is new work, its places and contacts are not shown (D25 (c))", async () => {
    const { token } = await ordered();
    hauliers.find.mockResolvedValue(storedHaulier({ blocked: true, blockKind: "FRAUD" }));
    try {
      const gone = { code: "not_found", message: LINK_INVALID };
      await expect(publicOrderService.get(token)).rejects.toMatchObject(gone);
      await expect(publicOrderService.pdf(token)).rejects.toMatchObject(gone);
      await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Petr", reason: "" })).rejects.toMatchObject(gone);
      await expect(publicOrderService.respond(token, { action: "REJECT", name: "Petr", reason: "No truck" })).rejects.toMatchObject(gone);
      expect(hauliers.find).toHaveBeenCalledWith(COMPANY, HAULIER);
      expect(store.trips[0]).toMatchObject({ confirmedAt: null, rejectedAt: null });
      // Unblocked, the same link opens again.
      hauliers.find.mockResolvedValue(storedHaulier());
      expect(await publicOrderService.get(token)).toMatchObject({ status: "AWAITING_CONFIRMATION" });
    } finally {
      hauliers.find.mockResolvedValue(storedHaulier());
    }
  });

  it("stays with a blocked haulier for an order it confirmed or whose goods it took: running work goes on (D25 (c))", async () => {
    const { token } = await ordered({ confirmed: true });
    const taken = await ordered();
    store.consignments.find((c) => c.id === taken.c.id)!.pickedUpAt = new Date("2026-10-15T08:00:00Z");
    hauliers.find.mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      expect(await publicOrderService.get(token)).toMatchObject({ status: "CONFIRMED", contactsHidden: false });
      expect(await publicOrderService.get(taken.token)).toMatchObject({ status: "AWAITING_CONFIRMATION" });
      // The block still stops its Confirm.
      await expect(publicOrderService.respond(taken.token, { action: "CONFIRM", name: "Petr", reason: "" })).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_ON_HOLD_HAULIER });
    } finally {
      hauliers.find.mockResolvedValue(storedHaulier());
    }
  });

  it("stays with a blocked haulier for an order it confirmed that the desk then changed before the pick-up: the confirmation is kept on the order's copy (D25 (c))", async () => {
    const { token } = await ordered({ confirmed: true });
    const row = store.trips[0]!;
    // What consignment.service update writes when a confirmed order's detail changes before the pick-up.
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    Object.assign(row, { ...keepingConfirmation({ orderCopies: [copy], confirmedAt: row.confirmedAt }), confirmedAt: null, status: "ORDERED", orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["unloading details"] });
    hauliers.find.mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      // get, pdf, respond and pod open the link alike (open).
      expect(await publicOrderService.get(token)).toMatchObject({ orderNumber: "LCZ2026000002", contactsHidden: false });
      // The block still stops a Confirm, as the change does until the order is sent again.
      await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Petr", reason: "" })).rejects.toMatchObject({ code: "failed_precondition" });
    } finally {
      hauliers.find.mockResolvedValue(storedHaulier());
    }
  });

  // Re-review 2 of system-29: the changed order it had confirmed is running work - its Confirm of the change, then its
  // POD, are taken whatever the block; only a sanctions hit stops them.
  it("takes a blocked haulier's Confirm of a changed order it had confirmed, and then its POD (D25 (c))", async () => {
    const { token } = await ordered({ confirmed: true });
    const row = store.trips[0]!;
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    // Changed before the pick-up, then sent again: no change waits, the confirmation stays on the first copy.
    Object.assign(row, { ...keepingConfirmation({ orderCopies: [copy], confirmedAt: row.confirmedAt }), confirmedAt: null, status: "ORDERED", orderChangedAt: null, orderChanges: [] });
    Object.assign(store.consignments[0]!, { confirmedAt: null, status: "ORDERED" });
    hauliers.find.mockResolvedValue(storedHaulier({ blocked: true, insuranceValidTo: "2026-10-14" }));
    try {
      const truck = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
      expect(await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck })).toMatchObject({ status: "CONFIRMED" });
      expect(store.trips[0]!.confirmedAt).not.toBeNull();
      await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
      expect(store.consignments[0]!.podReceivedAt).not.toBeNull();
    } finally {
      hauliers.find.mockResolvedValue(storedHaulier());
    }
  });

  it("answers a blocked haulier's Reject of a changed order it had confirmed with the order rejected; the link then closes", async () => {
    const { token } = await ordered({ confirmed: true });
    const row = store.trips[0]!;
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    Object.assign(row, { ...keepingConfirmation({ orderCopies: [copy], confirmedAt: row.confirmedAt }), confirmedAt: null, status: "ORDERED", orderChangedAt: null, orderChanges: [] });
    hauliers.find.mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      expect(await publicOrderService.respond(token, { action: "REJECT", name: "Petr", reason: "No truck that day" })).toMatchObject({ status: "REJECTED" });
      expect(store.trips[0]!.rejectedAt).not.toBeNull();
      await expect(publicOrderService.get(token)).rejects.toMatchObject({ code: "not_found", message: LINK_INVALID });
    } finally {
      hauliers.find.mockResolvedValue(storedHaulier());
    }
  });

  it("still refuses that Confirm for a haulier with a sanctions hit (S10-Q1)", async () => {
    const { token } = await ordered({ confirmed: true });
    const row = store.trips[0]!;
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    Object.assign(row, { ...keepingConfirmation({ orderCopies: [copy], confirmedAt: row.confirmedAt }), confirmedAt: null, status: "ORDERED", orderChangedAt: null, orderChanges: [] });
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce({ parties: [{ id: HAULIER, companyName: "", result: "match", screenedAt: new Date().toISOString() }] } as never);
    const truck = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
    await expect(publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck })).rejects.toMatchObject({ message: ORDER_ON_HOLD_HAULIER });
  });

  it("names our company also on an order that went out without its name, and opens even when no name can be read (OR30-1207)", async () => {
    const { token } = await ordered();
    expect((await publicOrderService.get(token)).ourCompany).toBe("SSL Forwarding s.r.o.");
    expect(auth._internalCompanyName).not.toHaveBeenCalled();
    Object.assign(store.trips[0]!, { ourCompanyName: "" });
    expect((await publicOrderService.get(token)).ourCompany).toBe("Registered Name s.r.o.");
    vi.mocked(auth._internalCompanyName).mockRejectedValueOnce(new Error("auth is down"));
    expect((await publicOrderService.get(token)).ourCompany).toBe("");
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

  it("never hands the goods value to whoever holds the link (Test Council S10-07)", async () => {
    const { token, c } = await ordered();
    Object.assign(store.consignments.find((x) => x.id === c.id)!.load, { goodsValue: 3_000_000, goodsValueCurrency: "EUR" });
    const order = await publicOrderService.get(token);
    expect(order.load).toMatchObject({ goodsValue: null, goodsValueCurrency: "CZK", weightKg: 5000 });
    expect(JSON.stringify(order)).not.toContain("3000000");
  });

  it("words the windows in Prague time, as the transport order prints them, whatever the haulier's phone is set to", async () => {
    const { token } = await ordered();
    expect((await publicOrderService.get(token)).windowText).toEqual({ pickup: "16. 10. 2026, 06:00–10:00", delivery: "" });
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

  it("logs a download of the order's PDF from the link as the link's, not the portal's", async () => {
    const { transportOrderService } = await import("../services/transportOrder.service");
    const file = { fileName: "LCZ2026000002.pdf", fileBase64: "", contentType: "application/pdf" };
    const copy = vi.spyOn(transportOrderService, "haulierCopy").mockResolvedValueOnce(file);
    const { token, trip } = await ordered();
    expect(await publicOrderService.pdf(token)).toBe(file);
    expect(copy).toHaveBeenCalledWith(expect.objectContaining({ id: trip.id }), expect.objectContaining({ userID: SERVICE_USER }), "the haulier (link)", "LINK");
    copy.mockRestore();
  });

  it("sends the job its 'Haulier confirmed' and the truck's plate straight after the Confirm, as a stamp in the app is sent", async () => {
    const { deliverDue } = await import("../services/truckingOutbox.service");
    const { token, c } = await ordered();
    await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(outboxOf("stamp")).toHaveLength(1);
    expect(deliverDue).toHaveBeenCalledWith(c.id);
    // After the answer's transaction, never inside it.
    expect(vi.mocked(deliverDue).mock.invocationCallOrder[0]!).toBeGreaterThan(vi.mocked(tripRepository.update).mock.invocationCallOrder.at(-1)!);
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

  const truck = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
  const confirm = (over: Record<string, unknown> = {}) => ({ action: "CONFIRM", name: "Eva", reason: "", ...truck, ...over });

  it("an order changed after it was sent is not confirmed on the old link: the haulier waits for the new order (Test Council S10-01)", async () => {
    const { token, c } = await ordered();
    // The dispatcher turned the load to ADR after the send: the mark an edit leaves on the trip.
    Object.assign(store.trips[0]!, { orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["load"] });
    expect(await publicOrderService.get(token)).toMatchObject({ status: "AWAITING_CONFIRMATION", orderChanged: true });
    await expect(publicOrderService.respond(token, confirm())).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_HAULIER });
    expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
    expect(store.consignments.find((x) => x.id === c.id)!.confirmedAt ?? null).toBeNull();
    // Changed between the page's check and the write: the guarded update refuses it too.
    Object.assign(store.trips[0]!, { orderChangedAt: null, orderChanges: [] });
    const { tripRepository: repo } = await import("../repositories/trip.repository");
    vi.mocked(repo.update).mockImplementationOnce(async () => {
      Object.assign(store.trips[0]!, { orderChangedAt: new Date(), orderChanges: ["load"] });
      return null;
    });
    await expect(publicOrderService.respond(token, confirm())).rejects.toMatchObject({ message: ORDER_CHANGED_HAULIER });
    // A rejection of the changed order is still taken; sent again, the Confirm is.
    Object.assign(store.trips[0]!, { orderChangedAt: null, orderChanges: [] });
    expect((await publicOrderService.respond(token, confirm())).status).toBe("CONFIRMED");
  });

  it("a Confirm from a page opened before the order was sent again is refused (Test Council S8-11)", async () => {
    const { token } = await ordered();
    const page = await publicOrderService.get(token);
    expect(page.sentAt).toBe("2026-10-14T08:00:00.000Z");
    // Sent again at 09:30 while the haulier's page stayed open.
    store.trips[0]!.orderSentAt = new Date("2026-10-15T09:30:00Z");
    await expect(publicOrderService.respond(token, confirm({ orderSentAt: page.sentAt }))).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_SENT_AGAIN });
    expect((await publicOrderService.respond(token, confirm({ orderSentAt: "2026-10-15T09:30:00.000Z" }))).status).toBe("CONFIRMED");
  });

  it("the conditions accepted are the version the haulier read, never one saved meanwhile (Test Council S10-04)", async () => {
    const { token } = await ordered();
    const { settingsService } = await import("../services/settings.service");
    vi.mocked(settingsService.get).mockResolvedValue({ ...settings(), carrierConditions: { text: "2. New text", version: 2, savedAt: "2026-10-15T09:05:00Z", savedBy: "Jana" } });
    await expect(publicOrderService.respond(token, confirm({ acceptConditions: true, conditionsVersion: 1 }))).rejects.toMatchObject({ code: "invalid_argument", message: CONDITIONS_CHANGED });
    expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
    await publicOrderService.respond(token, confirm({ acceptConditions: true, conditionsVersion: 2 }));
    expect(store.trips[0]).toMatchObject({ conditionsAccepted: { version: 2 } });
    vi.mocked(settingsService.get).mockResolvedValue(settings());
  });

  it("'not known yet': confirmed without the truck or the driver, what we have is kept, and the desk chases them (Test Council S10-Q3)", async () => {
    const { token, c } = await ordered();
    store.trips[0]!.trailerPlate = "2CD6789";
    const order = await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", tractorPlate: "", driverName: "", driverPhone: "", vehicleLater: true });
    expect(order.status).toBe("CONFIRMED");
    expect(store.trips[0]).toMatchObject({ status: "CONFIRMED", trailerPlate: "2CD6789" });
    expect(outboxOf("plate")).toHaveLength(0);
    expect((eventsOf("transport_order_confirmed")[0]!.payload as { summary: string }).summary).toContain("truck or driver not known yet");
    // The day before the pick-up the worklist asks for them.
    const d = await consignmentService.get({ userID: SENDER, companyID: COMPANY, role: "user" }, c.id);
    expect(d.needsAttention).toContain("Confirmed without the truck or the driver: ask the haulier and fill them in on the trip — pick-up on Fri 16.10.");
    // A driver's phone that is given is still checked.
    const again = await ordered();
    await expect(publicOrderService.respond(again.token, { action: "CONFIRM", name: "Eva", reason: "", tractorPlate: "", driverName: "", driverPhone: "abc", vehicleLater: true })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("a haulier with a sanctions hit found after the send confirms nothing and uploads nothing: it is told to call (Test Council S10-Q1)", async () => {
    const { token } = await ordered();
    const hit = { parties: [{ id: HAULIER, companyName: "Bravo Trans", result: "possible_match", screenedAt: new Date().toISOString() }] } as never;
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(publicOrderService.respond(token, confirm())).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_ON_HOLD_HAULIER });
    expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
    const done = await ordered({ confirmed: true });
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(
      publicOrderService.pod(done.token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T09:00:00Z", receiverName: "Jan", condition: "CLEAN" }),
    ).rejects.toMatchObject({ message: ORDER_ON_HOLD_HAULIER });
    expect(store.documents).toHaveLength(0);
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

  // Review 4, M1: the reviewer's 14,000 CZK case. The CMR is lost; a manager stamps POD received without a file,
  // "Clean". The link still shows the POD form (no file is on record), and any file the haulier sent lifted the
  // invoice's "stamped without a POD file" hold - the invoice then approved itself with nobody looking at the file.
  it("a file the haulier uploads for a POD our manager stamped without one takes the check back: our team looks at the file and the haulier's word (Review 4 M1)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    const manager = { userID: "00000000-0000-0000-0000-0000000000f2", companyID: COMPANY, role: "manager" };
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { pickedUpAt: new Date("2026-10-14T10:00:00Z"), deliveredAt: new Date("2026-10-15T08:00:00Z"), status: "DELIVERED" });
    await consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN", reason: "CMR lost, the consignee confirmed by phone" });
    const row = () => store.consignments.find((x) => x.id === c.id)!;
    expect(row()).toMatchObject({ status: "READY_TO_BILL", podCondition: "CLEAN" });
    expect(row().podCheckedAt).not.toBeNull();

    await publicOrderService.pod(token, { fileName: "cmr.jpg", fileBase64: PDF, deliveredAt: null, receiverName: "", condition: "REMARKS", remarks: "2 pallets damaged" });
    // The stamp stays, the check made without a file does not: "POD to check", not Ready to bill - and the haulier's
    // invoice is held by "our team has not checked the POD yet" until someone has looked at this file.
    expect(row()).toMatchObject({ status: "POD_RECEIVED", podCheckedAt: null, podCondition: null, readyToBillAt: null });
    expect(row().podReceivedAt).not.toBeNull();
    expect(eventsOf("document_replaced").map((e) => (e.payload as { summary: string }).summary)).toEqual([
      "POD check taken back: it was made without a POD file, and a file is in now (cmr.jpg) — look at it and check the POD",
    ]);
    // The haulier's doing, not one of ours: no user is named.
    expect(eventsOf("document_replaced")[0]).toMatchObject({ byUserId: null });
    // The file goes to the job, as a POD's file does.
    expect(outboxOf("pod").at(-1)!.payload).toMatchObject({ fileName: "cmr.jpg", stampedAt: row().podReceivedAt!.toISOString() });
    // The haulier said "with remarks": checking it Clean asks why.
    await expect(consignmentService.checkPod(manager, c.id, { condition: "CLEAN" })).rejects.toMatchObject({ message: expect.stringContaining("The haulier says this POD has remarks") });
    await consignmentService.checkPod(manager, c.id, { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "2 pallets damaged" });
    expect(store.exceptions).toEqual([expect.objectContaining({ consignmentId: c.id, kind: "DAMAGE" })]);
    expect(row().status).toBe("POD_RECEIVED");
  });

  // Test Council S6-03: the link lives 30 days after the pick-up and hauliers send PODs late, often with their invoice.
  it("takes a POD sent 12 days after the delivery with its true delivery time, not only one of the last 7 days (S6-03)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    vi.setSystemTime(new Date("2026-10-29T10:00:00Z"));
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-17T08:30:00Z", receiverName: "", condition: "CLEAN" });
    const row = store.consignments.find((x) => x.id === c.id)!;
    expect(row.deliveredAt!.toISOString()).toBe("2026-10-17T08:30:00.000Z");
    expect(row.podReceivedAt!.toISOString()).toBe("2026-10-29T10:00:00.000Z");
  });

  it("does not read the time at all once our dispatcher stamped the delivery: an old or missing one is no reason to refuse the POD (S6-03)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    const row = store.consignments.find((x) => x.id === c.id)!;
    Object.assign(row, { pickedUpAt: new Date("2026-10-16T06:00:00Z"), deliveredAt: new Date("2026-10-17T08:30:00Z"), status: "DELIVERED" });
    vi.setSystemTime(new Date("2026-10-29T10:00:00Z"));
    // What the link page sent before the fix: the true time, 12 days back.
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-17T08:30:00Z", receiverName: "", condition: "CLEAN" });
    expect(row.deliveredAt!.toISOString()).toBe("2026-10-17T08:30:00.000Z");
    expect(row.podReceivedAt).not.toBeNull();
  });

  it("refuses a delivery time in the future, before the pick-up, or before the order existed - in both languages (S6-05)", async () => {
    const { token, c } = await ordered({ confirmed: true });
    const send = (deliveredAt: string) => publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt, receiverName: "", condition: "CLEAN" });
    await expect(send("2026-10-15T11:00:00Z")).rejects.toMatchObject({ code: "invalid_argument", message: "The delivery time cannot be in the future / Čas doručení nemůže být v budoucnosti" });
    // The order went out on 14.10. at 10:00 Prague time, for a pick-up on 16.10.: a truck may load a day early, never before the order.
    await expect(send("2026-10-13T08:30:00Z")).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The delivery cannot be before this order was sent (14.10.2026 10:00, Prague time) / Doručení nemůže být před odesláním této objednávky (14.10.2026 10:00, čas v Praze)",
    });
    // With the pick-up stamped, a delivery before it is refused, no longer silently moved to it.
    store.consignments.find((x) => x.id === c.id)!.pickedUpAt = new Date("2026-10-15T08:00:00Z");
    await expect(send("2026-10-15T07:00:00Z")).rejects.toMatchObject({ message: expect.stringContaining("The delivery cannot be before the pick-up (15.10.2026 10:00, Prague time) / ") });
    expect(store.documents).toEqual([]);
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

// Test Council S13-01: the haulier's answer takes the job's consignments before the trip (the one lock order,
// services/lockOrder.ts) and then works from the consignment as the lock left it.
describe("the haulier's answer and the one lock order (Test Council S13-01)", () => {
  const truck = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };

  it("takes the job's consignments before the trip", async () => {
    const { token } = await ordered();
    await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck });
    const lock = vi.mocked(consignmentRepository.forShipmentLocked).mock.invocationCallOrder[0]!;
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(SHIPMENT);
    expect(lock).toBeLessThan(vi.mocked(tripRepository.update).mock.invocationCallOrder[0]!);
  });

  it("a pick-up stamped a moment before the haulier's Confirm is not written over as Confirmed", async () => {
    const { token } = await ordered();
    const row = store.consignments[0]!;
    // The consignment as the link read it before its transaction; the pick-up lands in between.
    const stale = structuredClone(row);
    Object.assign(row, { pickedUpAt: new Date("2026-10-15T07:00:00Z"), pickedUpBy: "Jana Nováková", status: "PICKED_UP" });
    vi.mocked(consignmentRepository.findByTrip).mockResolvedValueOnce(stale);
    await publicOrderService.respond(token, { action: "CONFIRM", name: "Eva", reason: "", ...truck });
    expect(store.consignments[0]).toMatchObject({ status: "PICKED_UP", confirmedBy: "Eva (haulier)" });
    expect(store.trips[0]).toMatchObject({ status: "IN_TRANSIT", confirmedVia: "LINK" });
  });
});

// Test Council S9-03: the link has no "picked up" button; the POD upload stamps a missing pick-up at the delivery's
// time, and "Picked up on time" then counted every next-day delivery as a late pick-up.
describe("a pick-up only the POD proves (Test Council S9-03)", () => {
  it("is marked as taken from the POD, so the scorecard can leave it out; a pick-up the desk stamped is not", async () => {
    const { token } = await ordered({ confirmed: true });
    await publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: "2026-10-15T08:30:00Z", receiverName: "", condition: "CLEAN" });
    const stamps = eventsOf("stamp_set").map((e) => e.payload as { summary: string; facts: { kind: string; source: string; from?: string } });
    expect(stamps.find((s) => s.facts.kind === "pickedUp")).toMatchObject({ facts: { kind: "pickedUp", source: "HAULIER", from: "POD" }, summary: expect.stringContaining("taken from its POD") });
    // The delivery and the POD are the haulier's own word, not derived.
    expect(stamps.find((s) => s.facts.kind === "delivered")!.facts.from).toBeUndefined();
    expect(stamps.find((s) => s.facts.kind === "podReceived")!.facts.from).toBeUndefined();
  });
});
