import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The transport order and CMR run for real against in-memory repositories (truckingFakes); the
// PDF builders are stand-ins that record the document they are given.
// No portal users unless a test says so: the order carries the link (Owl Council 3, D27).
vi.mock("../repositories/portal.repository", () => ({ portalRepository: { usersOf: vi.fn(async () => []) } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn(), contactList: vi.fn(), _internalHaulierList: vi.fn() },
  invoicing: { invoiceProfileGet: vi.fn() },
  sales: { prefGet: vi.fn() },
  shipments: {},
  quotes: {},
  holidays: { _internalHolidaysCzNational: vi.fn(async () => ({ dates: [] })) },
  // The sender's name and e-mail for the order (M7); unread by default, so our company's own contact prints.
  auth: { userLookup: vi.fn(async () => Promise.reject(new Error("not read"))) },
}));
vi.mock("../repositories/truckingBell.repository", () => ({ truckingBellRepository: { mobiles: vi.fn(async () => new Map()) } }));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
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
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: { findMany: vi.fn(async () => []) } }));
vi.mock("../services/haulier.service", async (orig) => ({ ...(await orig<object>()), haulierService: { get: vi.fn() } }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
// A named ADR safety adviser: the orders here carry dangerous goods (Owl Council 3, C3).
vi.mock("../services/settings.service", async () => ({
  settingsService: {
    get: vi.fn(async () => ({ ...(await import("./truckingFakes")).settings(), adrSafetyAdviser: { name: "Ing. Petr Bezpečný", phone: "+420 777 555 666", email: "" } })),
  },
}));
vi.mock("../services/truckingOutbox.service", () => ({ deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })) }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/transportOrderPdf", () => ({ buildTransportOrderPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));
vi.mock("../lib/cmrPdf", () => ({ buildCmrPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));
vi.mock("../../../lib/email", () => ({ emailConfigured: vi.fn(() => false), sendMail: vi.fn(async () => ({ sent: false, error: "E-mail sending is disabled", providerId: "" })) }));

import { auth, customers, invoicing, sales } from "~encore/clients";
import { truckingBellRepository } from "../repositories/truckingBell.repository";
import { transportOrderService } from "../services/transportOrder.service";
import { publicOrder } from "../services/publicOrder.service";
import { haulierService } from "../services/haulier.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { buildTransportOrderPdf } from "../lib/transportOrderPdf";
import { buildCmrPdf } from "../lib/cmrPdf";
import { emailConfigured, sendMail } from "../../../lib/email";
import { hashToken } from "../lib/haulierToken";
import type { HaulierDetail } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import type { TransportOrderDoc } from "../lib/documentTypes";
import { randomUUID } from "node:crypto";
import { NOTHING_VETTED } from "../lib/haulierRules";
import { COMPANY, CUSTOMER, HAULIER, SHIPMENT, TX, eventsOf, load, manager, outboxOf, resetStore, settings, stop, store, user } from "./truckingFakes";

const PIN = "482913";

const haulier = (over: Partial<HaulierDetail> = {}): HaulierDetail =>
  ({
    customerId: HAULIER,
    companyName: "Bravo Trans s.r.o.",
    ico: "12345678",
    dic: "CZ12345678",
    city: "Brno",
    // Approved as ADR-capable by a manager (H5): what counts at send.
    profile: { adrCapable: true, paymentDays: 45, vetted: { ...NOTHING_VETTED, adrCapable: true } },
    status: "ok",
    issues: [],
    ...over,
  }) as HaulierDetail;

async function planned(over: Partial<TruckingConsignmentRecord> = {}) {
  const trip = await tripRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "LCZ2026000007",
    haulierCustomerId: HAULIER,
    haulierName: "Bravo Trans s.r.o.",
    plannedPickupDate: "2026-10-16",
    status: "DRAFT",
    vehicleTypeCode: "solo_72_lift",
    tractorPlate: "1AB2345",
    trailerPlate: "",
    driverName: "Petr Svoboda",
    driverPhone: "+420 603 111 222",
    buy: { source: "MANUAL", total: 9000, totalCzk: 9000, currency: "CZK", lines: [], tariffName: "", overrideReason: "spot" } as never,
    buyCzk: 9000,
  });
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "TCZ2026000003",
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    serviceLevel: "D1",
    status: "PLANNED",
    pickupDate: "2026-10-16",
    pickup: { ...stop({ windowFrom: "2026-10-16T06:00:00Z", windowTo: "2026-10-16T10:00:00Z" }), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ name: "Beta a.s.", city: "Brno", avizaceRequired: true }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load({ adr: true, adrUn: "1203", adrClass: "3", adrPackingGroup: "II", tailLift: true, adrShippingName: "UN 1203 MOTOR SPIRIT", adrTunnelCode: "D/E", adrQuantity: "4 drums, 800 l" }),
    sellCzk: 12000,
    estBuyCzk: 9000,
    tripId: trip.id,
    ...over,
  });
  // Its ADR transport document is on file.
  store.documents.push({ id: randomUUID(), companyId: COMPANY, consignmentId: c.id, kind: "ADR_DOCUMENT", fileName: "adr.pdf", deletedAt: null } as never);
  store.written = [];
  return { trip, c };
}

const lastDoc = () => vi.mocked(buildTransportOrderPdf).mock.calls.at(-1)![0] as TransportOrderDoc;
/** The order as sent: a send builds it, then its stored copy without the PIN and the link (T8). */
const sentDoc = () => vi.mocked(buildTransportOrderPdf).mock.calls.at(-2)![0] as TransportOrderDoc;

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.mocked(emailConfigured).mockReturnValue(false);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  vi.mocked(haulierService.get).mockResolvedValue(haulier());
  vi.mocked(customers.customerGet).mockResolvedValue({ customer: { registeredAddress: "Hlavní 5, Brno, 60200", country: "CZ" } } as never);
  vi.mocked(customers.contactList).mockResolvedValue({ data: [{ name: "Eva Dispečerka", phone: "+420 777 1", email: "dispo@bravo.cz", isMain: true }] } as never);
  vi.mocked(invoicing.invoiceProfileGet).mockResolvedValue({
    profile: { companyName: "SSL Forwarding s.r.o.", street: "Na Příkopě 1", city: "Praha 1", postalCode: "11000", country: "CZ", ico: "87654321", dic: "CZ87654321", email: "ops@ssl.cz", phone: "+420 222 333 444" },
  } as never);
  vi.mocked(sales.prefGet).mockResolvedValue({ value: null });
});

afterEach(() => vi.useRealTimers());

describe("transport order: the document", () => {
  it("names who sends it - name, mobile and e-mail - as our contact on the order (Owl Council 3, M7)", async () => {
    const { trip } = await planned();
    vi.mocked(auth.userLookup).mockResolvedValueOnce({ users: [{ id: user.userID, name: "Jana Nováková", email: "jana@ssl.cz", role: "user" }] } as never);
    vi.mocked(truckingBellRepository.mobiles).mockResolvedValueOnce(new Map([[user.userID, "+420 777 123 456"]]));
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().ourCompany).toMatchObject({ name: "SSL Forwarding s.r.o.", contact: "Jana Nováková · +420 777 123 456 · jana@ssl.cz" });
  });

  it("builds the order from the trip, the consignment and the parties, with the typed PIN", async () => {
    const { trip } = await planned();
    const file = await transportOrderService.pdf(user, trip.id, { pickupPin: PIN, language: "both" });
    expect(file).toEqual({ fileName: "LCZ2026000007.pdf", fileBase64: "JVBERg==", contentType: "application/pdf" });
    const doc = lastDoc();
    expect(doc).toMatchObject({
      language: "both",
      orderNumber: "LCZ2026000007",
      consignmentRef: "TCZ2026000003",
      jobNumber: "CZ00000042",
      plannedPickupDate: "2026-10-16",
      pickupPin: PIN,
      podLink: null,
      plates: "1AB2345",
      driver: "Petr Svoboda, +420 603 111 222",
      vehicleText: "Solo truck 7.2 m with tail lift, čelo / tail lift",
      agreedPrice: { total: 9000, currency: "CZK" },
    });
    expect(doc.ourCompany).toEqual({ name: "SSL Forwarding s.r.o.", street: "Na Příkopě 1", postcode: "110 00", city: "Praha 1", country: "CZ", ico: "87654321", dic: "CZ87654321", contact: "+420 222 333 444, ops@ssl.cz" });
    expect(doc.haulier).toMatchObject({ name: "Bravo Trans s.r.o.", ico: "12345678", dic: "CZ12345678", street: "Hlavní 5, Brno, 60200", contact: "Eva Dispečerka, +420 777 1, dispo@bravo.cz" });
    expect(doc.pickup).toMatchObject({ postcode: "110 00", windowText: "16 Oct 2026, 08:00–12:00", contact: "Jan Novák, +420 777 000 111" });
    expect(doc.delivery.avizaceRequired).toBe(true);
    expect(doc.load.adr).toMatchObject({ un: "1203", className: "3", packingGroup: "II" });
    expect(doc.paymentTerms).toContain("45");
    // SSL terms, forwarder liability (Civil Code), ADR duty, POD + payment, confidentiality, personal data, PIN secrecy.
    expect(doc.terms).toHaveLength(7);
    expect(doc.terms[0]).toContain("SSL");
    expect(doc.terms[1]).toContain("89/2012");
    expect(doc.terms[2]).toContain("UN 1203");
    expect(doc.terms[3]).toContain("POD");
    expect(doc.terms[4]).toContain("confidential");
    // Personal data (Owl Council 3, C9 · D29): what we keep and for how long.
    expect(doc.terms[5]).toContain("12 months after delivery");
    expect(doc.terms[5]).toContain("10 years");
  });

  it("falls back to the company details printed on quotations", async () => {
    const { trip } = await planned();
    vi.mocked(invoicing.invoiceProfileGet).mockRejectedValue(new Error("down"));
    vi.mocked(sales.prefGet).mockResolvedValue({ value: { name: "SSL Quote s.r.o.", address: "Dlouhá 2\n110 00 Praha", companyId: "111", vatId: "CZ111", phone: "+420 1", email: "q@ssl.cz" } });
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().ourCompany).toMatchObject({ name: "SSL Quote s.r.o.", street: "Dlouhá 2", city: "110 00 Praha", ico: "111", dic: "CZ111" });
    expect(lastDoc().terms).toHaveLength(6);
  });

  it("never stores or logs the PIN: only that it was printed", async () => {
    const { trip } = await planned();
    await transportOrderService.pdf(user, trip.id, { pickupPin: PIN, language: "cs" });
    await transportOrderService.send(user, trip.id, { pickupPin: PIN, language: "cs", to: ["dispo@bravo.cz"], note: "" });
    expect(store.written.join("\n")).not.toContain(PIN);
    expect(JSON.stringify(store.events)).not.toContain(PIN);
    expect(JSON.stringify(store.trips)).not.toContain(PIN);
    expect(eventsOf("transport_order_printed")[0]!.payload).toMatchObject({ facts: { pinPrinted: true } });
    expect(eventsOf("transport_order_sent")[0]!.payload).toMatchObject({ facts: { pinPrinted: true } });
    expect(store.trips[0]!.pinPrinted).toBe(true);
  });

  it("Express fixed date: the delivery stop says the agreed day, on the order and the haulier's link, with its 'by' time when one is agreed", async () => {
    const { trip } = await planned({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" });
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(lastDoc().delivery.windowText).toBe("21 Oct 2026");
    const opened = () => ({ link: store.links.find((l) => !l.revokedAt)!, trip: store.trips[0]!, c: store.consignments[0]! });
    expect(publicOrder(opened(), false).windowText).toEqual({ pickup: "16 Oct 2026, 08:00–12:00", delivery: "21 Oct 2026" });
    // A "by" time is the delivery window's end, said as the avizace says it.
    store.consignments[0]!.delivery = { ...store.consignments[0]!.delivery, windowTo: "2026-10-21T12:00:00Z" };
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().delivery.windowText).toBe("21 Oct 2026, by 14:00");
    expect(publicOrder(opened(), false).windowText.delivery).toBe("21 Oct 2026, by 14:00");
    // Every level prints its promised day as the unload-by (Owl Council 3, D9: was none but Express fixed date).
    store.consignments[0]!.delivery = { ...store.consignments[0]!.delivery, windowTo: null };
    store.consignments[0]!.serviceLevel = "D2";
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().delivery.windowText).toBe("by 21 Oct 2026");
    expect(publicOrder(opened(), false).windowText.delivery).toBe("by 21 Oct 2026");
  });

  it("says when to load and unload by on every order: the pick-up day and time, the Express hour, the window agreed with the consignee (R5 · S2)", async () => {
    const { trip } = await planned({ serviceLevel: "EXP_1000", promisedDate: "2026-10-19", promisedTime: "10:00", pickupTime: "07:30" });
    store.consignments[0]!.pickup = { ...store.consignments[0]!.pickup, windowFrom: null, windowTo: null };
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().pickup.windowText).toBe("16 Oct 2026, 07:30");
    expect(lastDoc().delivery.windowText).toBe("19 Oct 2026, by 10:00");
    // The window agreed with the consignee (avizace) is what the haulier is held to.
    store.consignments[0]!.avizace = { at: "2026-10-15T08:00:00Z", by: "Jana", channel: "PHONE", contact: "", agreedFrom: "2026-10-19T06:00:00Z", agreedTo: "2026-10-19T07:00:00Z", note: "" } as never;
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().delivery.windowText).toBe("19 Oct 2026, 08:00–09:00");
  });

  it("sending again after a change clears the mark: the haulier confirms the order as it now reads (R5 · S2)", async () => {
    const { trip } = await planned();
    Object.assign(store.trips[0]!, { orderSentAt: new Date("2026-10-15T08:00:00Z"), orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["load"], status: "ORDERED" });
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(store.trips[0]).toMatchObject({ orderChangedAt: null, orderChanges: [] });
  });

  it("holds an order with dangerous goods until the haulier is approved for ADR, a safety adviser is named and the ADR document is on file (C3, D28)", async () => {
    const { trip, c } = await planned();
    vi.mocked(haulierService.get).mockResolvedValueOnce(haulier({ profile: { adrCapable: true, paymentDays: 45, vetted: { ...NOTHING_VETTED, adrCapable: false } } as never }));
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({ message: "Bravo Trans s.r.o. is not approved as ADR-capable" });
    store.documents = store.documents.filter((d) => d.consignmentId !== c.id);
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Dangerous goods: upload the ADR transport document (Documents) before the order goes out",
    });
    const { settingsService } = await import("../services/settings.service");
    vi.mocked(settingsService.get).mockResolvedValueOnce(settings());
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).rejects.toMatchObject({ message: expect.stringContaining("name the company's ADR safety adviser") });
  });

  it("holds an order whose goods are worth more than the haulier's approved cover until a manager releases it (D25)", async () => {
    const { trip } = await planned({ load: load({ goodsValue: 8_000_000, goodsValueCurrency: "CZK" }) });
    const { haulierRepository } = await import("../repositories/haulier.repository");
    vi.mocked(haulierRepository.findMany).mockResolvedValue([{ profile: { customerId: HAULIER, insuranceLimit: 3_000_000, insuranceCurrency: "CZK", vetted: { ...NOTHING_VETTED, insuranceLimit: 3_000_000, insuranceCurrency: "CZK" }, certificates: [], version: 1 }, lanes: [] }] as never);
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("are worth more than Bravo Trans s.r.o.'s cargo cover (3,000,000 CZK)"),
    });
    store.trips[0]!.coverRelease = { at: "2026-10-15T08:00:00Z", by: "Jana", byUserId: null, reason: "Extra cover", goodsCzk: 8_000_000, limitCzk: 3_000_000 };
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).resolves.toMatchObject({ recordedOnly: true });
    vi.mocked(haulierRepository.findMany).mockResolvedValue([]);
  });

  it("holds it against a lower cover typed since the approval, at once; a higher one typed does not let it go (Test Council S7-06)", async () => {
    const { trip } = await planned({ load: load({ goodsValue: 8_000_000, goodsValueCurrency: "CZK" }) });
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const stored = (typed: number, approved: number) =>
      [{ profile: { customerId: HAULIER, insuranceLimit: typed, insuranceCurrency: "CZK", vetted: { ...NOTHING_VETTED, insuranceLimit: approved, insuranceCurrency: "CZK" }, certificates: [], version: 1 }, lanes: [] }] as never;
    // Approved for 10,000,000 CZK; the insurer cut it to 1,000,000 and a dispatcher typed that in.
    vi.mocked(haulierRepository.findMany).mockResolvedValue(stored(1_000_000, 10_000_000));
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({
      message: expect.stringContaining("are worth more than Bravo Trans s.r.o.'s cargo cover (1,000,000 CZK)"),
    });
    // Approved for 3,000,000; 10,000,000 typed and not approved yet.
    vi.mocked(haulierRepository.findMany).mockResolvedValue(stored(10_000_000, 3_000_000));
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({
      message: expect.stringContaining("cargo cover (3,000,000 CZK)"),
    });
    vi.mocked(haulierRepository.findMany).mockResolvedValue([]);
  });

  it("prints what the ADR transport document says", async () => {
    const { trip } = await planned();
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().load.adr).toEqual({ un: "1203", className: "3", packingGroup: "II", shippingName: "UN 1203 MOTOR SPIRIT", tunnelCode: "D/E", quantity: "4 drums, 800 l" });
  });

  it("a haulier with portal users answers there: its order carries no link, and says so (Owl Council 3, D27)", async () => {
    const { trip } = await planned();
    const { portalRepository } = await import("../repositories/portal.repository");
    vi.mocked(portalRepository.usersOf).mockResolvedValue([{ status: "ACTIVE" }] as never);
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(res.haulierLink).toBeNull();
    expect(store.links).toHaveLength(0);
    expect(sentDoc().podLink).toBeNull();
    expect(sentDoc().terms.join(" ")).toContain("uploads it in the haulier portal");
    vi.mocked(portalRepository.usersOf).mockResolvedValue([]);
  });

  it("the order is governed by our carrier conditions once we have them, the SSL terms until then (D27)", async () => {
    const { trip } = await planned();
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().terms[0]).toContain("Association of Forwarding and Logistics");
    const { settingsService } = await import("../services/settings.service");
    const base = await settingsService.get(COMPANY);
    vi.mocked(settingsService.get).mockResolvedValue({ ...base, carrierConditions: { text: "1. The carrier…", version: 3, savedAt: null, savedBy: "" } });
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().terms[0]).toBe("This order is governed by our carrier conditions (version 3), shown with the order; the carrier accepts them by confirming the order.");
    vi.mocked(settingsService.get).mockImplementation(async () => ({ ...base }));
  });

  it("refuses a malformed PIN and an unknown language", async () => {
    const { trip } = await planned();
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: "12ab", language: "cs" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "de" as never })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("transport order: the gates", () => {
  it("is refused while the margin is below the floor without a manager's approval", async () => {
    const { trip, c } = await planned({ sellCzk: 9300 });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "cs" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The margin is below the floor: a manager must approve it before the transport order goes out",
    });
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" })).rejects.toMatchObject({ code: "failed_precondition" });
    store.consignments.find((x) => x.id === c.id)!.marginApproval = { byUserId: manager.userID, byName: "M", at: "", reason: "ok", marginCzk: 300 };
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "cs" })).resolves.toMatchObject({ contentType: "application/pdf" });
  });

  it("is refused while the haulier is blocked", async () => {
    const { trip } = await planned();
    vi.mocked(haulierService.get).mockResolvedValue(haulier({ status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked: unpaid claims" }] }));
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "cs" })).rejects.toMatchObject({ message: "Bravo Trans s.r.o. cannot be used: Blocked: unpaid claims" });
  });
});

describe("transport order: send and confirm", () => {
  it("records the order as sent while e-mail is off, renews the haulier link and orders the consignment", async () => {
    const { trip, c } = await planned();
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: ["dispo@bravo.cz"], note: "Ramp 3" });
    expect(res.recordedOnly).toBe(true);
    expect(res.file.contentType).toBe("application/pdf");
    // E-mail is off: nothing is handed to the mailer, the user sends the PDF.
    expect(sendMail).not.toHaveBeenCalled();
    expect(res.trip).toMatchObject({ status: "ORDERED", transportOrder: { sentBy: "Jana Nováková", recordedOnly: true, pinPrinted: false } });
    expect(res.trip.transportOrder!.podLinkExpiresAt).toBe("2026-11-15T22:59:59.000Z");
    expect(store.consignments.find((x) => x.id === c.id)!.status).toBe("ORDERED");
    // The link printed on the order carries the token; only its hash is stored.
    const link = sentDoc().podLink!;
    // The copy kept of it has neither the PIN nor the link (T8).
    expect(lastDoc()).toMatchObject({ podLink: null, pickupPin: null });
    expect(store.trips.find((t) => t.id === trip.id)!.orderCopies).toEqual([
      expect.objectContaining({ fileName: "LCZ2026000007-sent-1.pdf", sha256: expect.stringMatching(/^[0-9a-f]{64}$/), storageKey: expect.stringMatching(/^transport-orders\//) }),
    ]);
    const token = link.split("/").pop()!;
    expect(link).toMatch(/\/haulier\/order\/[A-Za-z0-9_-]{43}$/);
    expect(store.links).toHaveLength(1);
    expect(store.links[0]!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(store.links)).not.toContain(token);
    // The same link comes back once in the answer (T8/E1), to copy; the history never holds it.
    expect(res.haulierLink).toBe(link);
    expect(JSON.stringify(store.events)).not.toContain(token);
    expect(JSON.stringify(store.trips)).not.toContain(token);
    // Sending again adds a link for the new order and answers it; the driver's link stays live (Owl Council 3, T9).
    const again = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    expect(store.links.filter((l) => !l.revokedAt)).toHaveLength(2);
    expect(again.haulierLink).toMatch(/\/haulier\/order\/[A-Za-z0-9_-]{43}$/);
    expect(again.haulierLink).not.toBe(link);
    expect(store.links.at(-1)!.tokenHash).toBe(hashToken(again.haulierLink!.split("/").pop()!));
    expect(store.links[0]!).toMatchObject({ tokenHash: hashToken(token), revokedAt: null });
  });

  it("stores the link before anything is mailed: the mail carries the stored link, keyed by the new version", async () => {
    vi.mocked(emailConfigured).mockReturnValue(true);
    vi.mocked(sendMail).mockImplementationOnce(async () => {
      // When the mail goes out, the link it carries is already stored.
      expect(store.links).toHaveLength(1);
      return { sent: true, error: "", providerId: "m1" };
    });
    const { trip } = await planned();
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: ["dispo@bravo.cz"], note: "" });
    expect(res.recordedOnly).toBe(false);
    const mail = vi.mocked(sendMail).mock.calls[0]![0];
    const token = mail.text.match(/haulier\/order\/([A-Za-z0-9_-]{43})/)![1]!;
    expect(store.links[0]!.tokenHash).toBe(hashToken(token));
    expect(mail.idempotencyKey).toBe(`${trip.id}:${store.trips.find((t) => t.id === trip.id)!.version}`);
  });

  it("a send that loses the race (the trip changed meanwhile) mails nothing and stores no link: no dead link", async () => {
    vi.mocked(emailConfigured).mockReturnValue(true);
    const { trip } = await planned();
    // Another send commits while this one builds its PDF: the version it read is stale when it locks the trip.
    vi.mocked(tripRepository.lock).mockImplementationOnce(async (_tx, _c, id) => {
      const row = store.trips.find((t) => t.id === id)!;
      row.version += 1;
      return { ...row };
    });
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: ["dispo@bravo.cz"], note: "" })).rejects.toMatchObject({ code: "aborted" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(store.links).toHaveLength(0);
  });

  it("a mail that fails after the send is recorded: recorded only, with the reason; the stored link stays", async () => {
    vi.mocked(emailConfigured).mockReturnValue(true);
    vi.mocked(sendMail).mockResolvedValueOnce({ sent: false, error: "Provider down", providerId: "" });
    const { trip } = await planned();
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: ["dispo@bravo.cz"], note: "" });
    expect(res.recordedOnly).toBe(true);
    expect(store.trips.find((t) => t.id === trip.id)!.orderRecordedOnly).toBe(true);
    expect(store.links.filter((l) => !l.revokedAt)).toHaveLength(1);
    expect(eventsOf("transport_order_sent").map((e) => (e.payload as { summary: string }).summary)).toContainEqual(expect.stringContaining("the e-mail was not sent (Provider down)"));
  });

  it("refuses a recipient that is no e-mail address", async () => {
    const { trip } = await planned();
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: ["not-an-address"], note: "" })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("records a confirmation given by phone once; it stamps the consignment confirmed", async () => {
    const { trip, c } = await planned();
    await expect(transportOrderService.confirm(user, trip.id, "")).rejects.toMatchObject({ message: "Send the transport order first" });
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    const t = await transportOrderService.confirm(user, trip.id, "Called dispatcher");
    expect(t).toMatchObject({ status: "CONFIRMED", transportOrder: { confirmedVia: "USER" } });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "CONFIRMED", confirmedBy: "Jana Nováková" });
    // The job's timeline hears of it, as it does of a stamp or the haulier's own answer.
    expect(outboxOf("stamp")).toEqual([expect.objectContaining({ consignmentId: c.id, payload: { stamp: "confirmed", at: expect.any(String) } })]);
    await expect(transportOrderService.confirm(user, trip.id, "")).rejects.toMatchObject({ code: "already_exists" });
  });
});

describe("CMR", () => {
  it("prints sender and consignee from the stops and the haulier as carrier", async () => {
    const { c } = await planned();
    const file = await transportOrderService.cmr(user, c.id);
    expect(file.fileName).toBe("CMR-TCZ2026000003.pdf");
    const doc = vi.mocked(buildCmrPdf).mock.calls[0]![0];
    expect(doc).toMatchObject({ language: "both", consignmentRef: "TCZ2026000003", jobNumber: "CZ00000042", plates: "1AB2345" });
    expect(doc.sender).toMatchObject({ name: "Alfa s.r.o.", postcode: "110 00", city: "Praha" });
    expect(doc.consignee).toMatchObject({ name: "Beta a.s.", postcode: "602 00", city: "Brno" });
    expect(doc.carrier).toMatchObject({ name: "Bravo Trans s.r.o.", ico: "12345678" });
    expect(doc.documentsAttached).toContain("ADR");
    expect(doc.instructions).toContain("Avizace");
    expect(eventsOf("cmr_printed")).toHaveLength(1);
  });
});
