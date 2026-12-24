import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The transport order and CMR run for real against in-memory repositories (truckingFakes); the
// PDF builders are stand-ins that record the document they are given.
// No portal users unless a test says so: the order carries the link (Owl Council 3, D27).
vi.mock("../repositories/portal.repository", () => ({ portalRepository: { usersOf: vi.fn(async () => []) } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: {
    customerGet: vi.fn(),
    contactList: vi.fn(),
    _internalHaulierList: vi.fn(),
    // Everyone screened and clear unless a test says otherwise (Test Council S10-Q1: the customer is read at the send).
    _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })),
  },
  invoicing: { invoiceProfileGet: vi.fn() },
  sales: { prefGet: vi.fn() },
  shipments: {},
  quotes: {},
  holidays: { _internalHolidaysNational: vi.fn(async () => ({ dates: [] })) },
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
vi.mock("../repositories/haulier.repository", async () => {
  const { storedHaulier } = await import("./truckingFakes");
  return { haulierRepository: { findMany: vi.fn(async () => []), find: vi.fn(async () => storedHaulier()) } };
});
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

import { APIError } from "encore.dev/api";
import { auth, customers, invoicing, sales } from "~encore/clients";
import { truckingBellRepository } from "../repositories/truckingBell.repository";
import { consignmentService } from "../services/consignment.service";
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
import { keepingConfirmation } from "../lib/orderCopies";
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
    expect(doc.pickup).toMatchObject({ postcode: "110 00", windowText: "16. 10. 2026, 08:00–12:00", contact: "Jan Novák, +420 777 000 111" });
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
    expect(publicOrder(opened(), false).windowText).toEqual({ pickup: "16. 10. 2026, 08:00–12:00", delivery: "21. 10. 2026" });
    // A "by" time is the delivery window's end, said as the avizace says it.
    store.consignments[0]!.delivery = { ...store.consignments[0]!.delivery, windowTo: "2026-10-21T12:00:00Z" };
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().delivery.windowText).toBe("21 Oct 2026, by 14:00");
    expect(publicOrder(opened(), false).windowText.delivery).toBe("21. 10. 2026, do / by 14:00");
    // Every level prints its promised day as the unload-by (Owl Council 3, D9: was none but Express fixed date).
    store.consignments[0]!.delivery = { ...store.consignments[0]!.delivery, windowTo: null };
    store.consignments[0]!.serviceLevel = "D2";
    await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(lastDoc().delivery.windowText).toBe("by 21 Oct 2026");
    expect(publicOrder(opened(), false).windowText.delivery).toBe("do / by 21. 10. 2026");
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
    vi.mocked(portalRepository.usersOf).mockResolvedValue([{ status: "ACTIVE", passwordHash: "argon2id$…" }] as never);
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(res.haulierLink).toBeNull();
    expect(store.links).toHaveLength(0);
    expect(sentDoc().podLink).toBeNull();
    expect(sentDoc().terms.join(" ")).toContain("uploads it in the haulier portal");
    // The trip says so too, by the same rule, so Record as sent does not promise a link (T18a).
    expect(res.trip.haulierUsesPortal).toBe(true);
    vi.mocked(portalRepository.usersOf).mockResolvedValue([]);
  });

  it("logs the haulier's copy by where it was downloaded: the order's link or the portal (T18c)", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    const record = store.trips.find((t) => t.id === trip.id)!;
    const as = { userID: "", companyID: record.companyId, role: "user" };
    await transportOrderService.haulierCopy(record, as, "the haulier (link)", "LINK");
    await transportOrderService.haulierCopy(record, as, "Petr (Bravo Trans)", "PORTAL");
    const [link, portal] = eventsOf("transport_order_printed").slice(-2).map((e) => e.payload as { summary: string; facts: { via: string } });
    expect(link).toMatchObject({ summary: `Transport order ${record.ref} downloaded on the haulier's link`, facts: { via: "LINK" } });
    expect(portal).toMatchObject({ summary: `Transport order ${record.ref} downloaded in the haulier portal`, facts: { via: "PORTAL" } });
  });

  it("a haulier downloading its copy again and again gets one history line an hour per place, not one per download (TRC-1012)", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    const record = store.trips.find((t) => t.id === trip.id)!;
    const as = { userID: "", companyID: record.companyId, role: "user" };
    const downloads = () => eventsOf("transport_order_printed").filter((e) => (e.payload as { facts: { via?: string } }).facts.via);
    for (let i = 0; i < 5; i++) await transportOrderService.haulierCopy(record, as, "the haulier (link)", "LINK");
    await transportOrderService.haulierCopy(record, as, "Petr (Bravo Trans)", "PORTAL");
    expect(downloads().map((e) => (e.payload as { facts: { via: string } }).facts.via)).toEqual(["LINK", "PORTAL"]);
    vi.setSystemTime(new Date("2026-10-15T11:01:00Z"));
    await transportOrderService.haulierCopy(record, as, "the haulier (link)", "LINK");
    expect(downloads()).toHaveLength(3);
  });

  it("a portal user who never set a password does not take the link off the order (Test Council S10-08)", async () => {
    const { trip } = await planned();
    const { portalRepository } = await import("../repositories/portal.repository");
    vi.mocked(portalRepository.usersOf).mockResolvedValue([{ status: "ACTIVE", passwordHash: null }, { status: "DISABLED", passwordHash: "argon2id$…" }] as never);
    const res = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(res.haulierLink).toMatch(/\/haulier\/order\//);
    expect(store.links).toHaveLength(1);
    expect(sentDoc().terms.join(" ")).toContain("through the link in this order");
    expect(res.trip.haulierUsesPortal).toBe(false);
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
    expect(lastDoc().terms[0]).toBe("This order is governed by our carrier conditions (version 3), printed at the end of this order; the carrier accepts them by confirming the order.");
    // Test Council S10-03: the text itself goes with the order, the version the term names.
    expect(lastDoc().conditions).toEqual({ version: 3, text: "1. The carrier…" });
    vi.mocked(settingsService.get).mockImplementation(async () => ({ ...base }));
  });

  it("refuses a malformed PIN and an unknown language", async () => {
    const { trip } = await planned();
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: "12ab", language: "cs" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "de" as never })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("logs the haulier's own copy as downloaded where it was taken: its link or the haulier portal", async () => {
    const { trip } = await planned();
    const as = { userID: user.userID, companyID: COMPANY, role: "user" };
    await transportOrderService.haulierCopy(trip, as, "the haulier (link)", "LINK");
    await transportOrderService.haulierCopy(trip, as, "Eva Malá (haulier)", "PORTAL");
    expect(eventsOf("transport_order_printed").map((e) => [e.byName, (e.payload as { summary: string; facts: { via: string } }).summary, (e.payload as { facts: { via: string } }).facts.via])).toEqual([
      ["the haulier (link)", "Transport order LCZ2026000007 downloaded on the haulier's link", "LINK"],
      ["Eva Malá (haulier)", "Transport order LCZ2026000007 downloaded in the haulier portal", "PORTAL"],
    ]);
  });
});

describe("transport order: the gates", () => {
  it("says the Customer Database could not be read when the haulier itself was not, and keeps a not-found's own words", async () => {
    const { trip } = await planned();
    const send = () => transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    vi.mocked(haulierService.get).mockRejectedValueOnce(new Error("customers down"));
    await expect(send()).rejects.toMatchObject({ code: "unavailable", message: "The haulier's address or contact could not be read from the Customer Database - try again in a moment" });
    vi.mocked(haulierService.get).mockRejectedValueOnce(APIError.notFound("Haulier not found"));
    await expect(send()).rejects.toMatchObject({ code: "not_found", message: "Haulier not found" });
  });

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

  it("counts a cancelled truck's charge as the booking's page does: one that eats the margin holds the order for a manager (Test Council review 26)", async () => {
    const { trip, c } = await planned();
    // The haulier swapped away before charged 2,800 for the cancellation: 12,000 sold against 9,000 + 2,800.
    await tripRepository.insert(TX as never, {
      companyId: COMPANY,
      ref: "LCZ2026000006",
      haulierCustomerId: HAULIER,
      haulierName: "Bravo Trans s.r.o.",
      plannedPickupDate: "2026-10-16",
      status: "CANCELLED",
      cancelledAt: new Date("2026-10-14T09:00:00Z"),
      charges: { kind: "CANCELLED", haulier: { amount: 2_800, currency: "CZK", amountCzk: 2_800 }, customer: null, reason: "Called off late", by: "Jana", at: "", consignmentId: c.id, consignmentRef: c.ref } as never,
    });
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The margin is below the floor: a manager must approve it before the transport order goes out",
    });
    expect(store.trips.find((x) => x.id === trip.id)!.orderSentAt).toBeNull();
  });

  it("is refused while the haulier is blocked", async () => {
    const { trip } = await planned();
    vi.mocked(haulierService.get).mockResolvedValue(haulier({ status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked: unpaid claims" }] }));
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "cs" })).rejects.toMatchObject({ message: "Bravo Trans s.r.o. cannot be used: Blocked: unpaid claims" });
  });

  it("goes out again to a blocked haulier whose order runs - confirmed, or picked up all the same - once it changed; one it never confirmed does not (Council Outlay 16, D25 (c))", async () => {
    const { trip, c } = await planned();
    vi.mocked(haulierService.get).mockResolvedValue(haulier({ status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked (quality): late twice" }] }));
    const send = () => transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    const refused = { code: "failed_precondition", message: "Bravo Trans s.r.o. cannot be used: Blocked (quality): late twice" };
    await expect(send()).rejects.toMatchObject(refused);
    // Sent before the block and never confirmed: new work.
    Object.assign(store.trips[0]!, { orderSentAt: new Date("2026-10-15T08:00:00Z"), status: "ORDERED", orderChangedAt: new Date("2026-10-15T08:10:00Z"), orderChanges: ["load"] });
    await expect(send()).rejects.toMatchObject(refused);
    // Picked up by a manager's stamp without the Confirm, then turned round (return to sender): the changed order reaches the driver.
    const row = store.consignments.find((x) => x.id === c.id)!;
    Object.assign(row, { pickedUpAt: new Date("2026-10-15T09:00:00Z"), status: "PICKED_UP" });
    Object.assign(store.trips[0]!, { orderChangedAt: new Date("2026-10-15T09:30:00Z"), orderChanges: ["unloading place"] });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).resolves.toMatchObject({ contentType: "application/pdf" });
    await expect(send()).resolves.toMatchObject({ recordedOnly: true });
    expect(store.trips[0]).toMatchObject({ orderChangedAt: null, orderChanges: [] });
    // Confirmed and changed before the pick-up: the same.
    Object.assign(row, { pickedUpAt: null, status: "CONFIRMED" });
    Object.assign(store.trips[0]!, { confirmedAt: new Date("2026-10-15T08:30:00Z"), orderChangedAt: new Date("2026-10-15T09:40:00Z"), orderChanges: ["load"] });
    await expect(send()).resolves.toMatchObject({ recordedOnly: true });
  });

  it("goes out and prints again to a blocked haulier for an order it confirmed whose confirmation our own change before the pick-up cleared: it is kept on the copy (D25 (c))", async () => {
    const { trip } = await planned();
    vi.mocked(haulierService.get).mockResolvedValue(haulier({ status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked (quality): late twice" }] }));
    const copy = { id: "copy-1", at: "2026-10-15T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    // What consignment.service update writes when a confirmed order's detail changes before the pick-up.
    Object.assign(store.trips[0]!, {
      orderSentAt: new Date("2026-10-15T08:00:00Z"),
      status: "ORDERED",
      ...keepingConfirmation({ orderCopies: [copy], confirmedAt: new Date("2026-10-15T08:30:00Z") }),
      confirmedAt: null,
      orderChangedAt: new Date("2026-10-15T09:40:00Z"),
      orderChanges: ["unloading details"],
    });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).resolves.toMatchObject({ contentType: "application/pdf" });
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).resolves.toMatchObject({ recordedOnly: true });
    // The confirmation stays on the copy it was given on; the order sent again waits for its own answer.
    expect(store.trips[0]!.orderCopies).toEqual([expect.objectContaining({ id: "copy-1", confirmedAt: "2026-10-15T08:30:00.000Z" }), expect.not.objectContaining({ confirmedAt: expect.anything() })]);
    // And once more after that, still running work.
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).resolves.toMatchObject({ contentType: "application/pdf" });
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
    // Who confirmed and how is required, as the dialog asks (mock test TRC-0936).
    await expect(transportOrderService.confirm(user, trip.id, " ok ")).rejects.toMatchObject({ code: "invalid_argument" });
    const t = await transportOrderService.confirm(user, trip.id, "Called dispatcher");
    expect(t).toMatchObject({ status: "CONFIRMED", transportOrder: { confirmedVia: "USER" } });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "CONFIRMED", confirmedBy: "Jana Nováková" });
    // The job's timeline hears of it, as it does of a stamp or the haulier's own answer.
    expect(outboxOf("stamp")).toEqual([expect.objectContaining({ consignmentId: c.id, payload: { stamp: "confirmed", at: expect.any(String) } })]);
    await expect(transportOrderService.confirm(user, trip.id, "")).rejects.toMatchObject({ code: "already_exists" });
  });

  it("no order goes out without the goods value, or the tick that the customer gave none (Owl Council 4, K1)", async () => {
    const { trip, c } = await planned();
    const row = store.consignments.find((x) => x.id === c.id)!;
    row.load = { ...row.load, goodsValue: null, goodsValueNotGiven: undefined };
    const send = () => transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    await expect(send()).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("No goods value") });
    expect(eventsOf("transport_order_sent")).toHaveLength(0);
    row.load = { ...row.load, goodsValueNotGiven: true };
    await expect(send()).resolves.toBeTruthy();
  });

  it("papers that ended since the send: a plain user records no confirmation, a manager with the reason, kept for the audit line (Owl Council 4, K2)", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { storedHaulier } = await import("./truckingFakes");
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ insuranceValidTo: "2026-10-14" }));
    try {
      await expect(transportOrderService.confirm(user, trip.id, "Called dispatcher")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/insurance expired .*only a manager can record its confirmation/) });
      await expect(transportOrderService.confirm(manager, trip.id, "Called dispatcher")).rejects.toMatchObject({ code: "invalid_argument" });
      expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
      await expect(transportOrderService.confirm(manager, trip.id, "Called dispatcher", "New policy seen, the copy comes today")).resolves.toMatchObject({ status: "CONFIRMED" });
      expect(eventsOf("transport_order_confirmed").at(-1)!.payload).toMatchObject({ facts: { papersOverride: ["insurance_expired"] } });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("no confirmation is recorded for an order changed after it was sent: it goes out again first (Test Council S10-01)", async () => {
    const { trip, c } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    Object.assign(store.trips[0]!, { orderChangedAt: new Date(), orderChanges: ["load"] });
    await expect(transportOrderService.confirm(user, trip.id, "Called dispatcher")).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("record it as sent again first"),
    });
    expect(store.trips[0]!.confirmedAt ?? null).toBeNull();
    expect(store.consignments.find((x) => x.id === c.id)!.confirmedAt ?? null).toBeNull();
    // The new send clears the mark; then the phone confirmation is taken.
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    await expect(transportOrderService.confirm(user, trip.id, "Called dispatcher")).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  it("a customer its screening found since the booking: the order is neither printed nor sent (Test Council S10-Q1)", async () => {
    const { trip } = await planned();
    const { customers } = await import("~encore/clients");
    const hit = (async ({ customerIds }: { customerIds: string[] }) => ({
      parties: customerIds.map((id) => ({ id, companyName: "", result: id === CUSTOMER ? "match" : "clear", screenedAt: new Date().toISOString() })),
    })) as never;
    vi.mocked(customers._internalScreeningOf).mockImplementationOnce(hit).mockImplementationOnce(hit);
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("its sanctions screening found a match"),
    });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "cs" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(store.trips[0]!.orderSentAt ?? null).toBeNull();
  });

  it("no confirmation is recorded for a haulier blocked since the send: an unconfirmed order is new work (Council Outlay 16, D25)", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    const { haulierRepository } = await import("../repositories/haulier.repository");
    vi.mocked(haulierRepository.find).mockResolvedValueOnce({ profile: { blocked: true }, lanes: [] } as never);
    await expect(transportOrderService.confirm(user, trip.id, "Called")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("is blocked: no confirmation is recorded") });
  });

  // Re-review 2 of system-29: a changed order it had confirmed is work it accepted, as its own Confirm on the link is.
  it("records a blocked haulier's confirmation of the change of an order it had confirmed before our change", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    const row = store.trips.find((t) => t.id === trip.id)!;
    Object.assign(row, { orderCopies: (row.orderCopies ?? []).map((c) => ({ ...c, confirmedAt: "2026-10-15T08:30:00.000Z" })) });
    const { haulierRepository } = await import("../repositories/haulier.repository");
    vi.mocked(haulierRepository.find).mockResolvedValueOnce({ profile: { blocked: true }, lanes: [] } as never);
    expect((await transportOrderService.confirm(user, trip.id, "Called the dispatcher")).transportOrder).toMatchObject({ confirmedVia: "USER" });
  });

  it("a recorded confirmation is refused for a haulier with a sanctions hit found since the send (Test Council S10-Q1)", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    const { customers } = await import("~encore/clients");
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce({ parties: [{ id: HAULIER, companyName: "", result: "match", screenedAt: new Date().toISOString() }] } as never);
    await expect(transportOrderService.confirm(user, trip.id, "Called")).rejects.toMatchObject({ message: expect.stringContaining("no confirmation is recorded until a manager clears it in the Customer Database") });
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

// Test Council S13-01, S8-13: the one lock order of Trucking (services/lockOrder.ts) - the job's consignments, then
// the trip. "Record confirmation…" took the trip first and met the haulier's Confirm on its link head-on.
describe("the one lock order: the job's consignments before the trip (Test Council S13-01)", () => {
  const firstCall = (fn: unknown) => vi.mocked(fn as (...a: never[]) => unknown).mock.invocationCallOrder[0]!;

  it("Record as sent and Record confirmation… take the job's consignments before they write the trip", async () => {
    const { trip } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(SHIPMENT);
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.lock));
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.update));

    vi.clearAllMocks();
    await transportOrderService.confirm(user, trip.id, "Called dispatcher");
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(SHIPMENT);
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.update));
  });

  it("a pick-up stamped a moment before Record confirmation… is not written over as Confirmed: the statuses come from the row the lock returns", async () => {
    const { trip, c } = await planned();
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    // The consignment as Record confirmation… read it before its transaction; the pick-up lands in between.
    const stale = structuredClone(store.consignments.find((x) => x.id === c.id)!);
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { pickedUpAt: new Date("2026-10-15T09:59:00Z"), pickedUpBy: "Jana Nováková", status: "PICKED_UP" });
    vi.mocked(consignmentRepository.findByTrip).mockResolvedValueOnce(stale);
    const t = await transportOrderService.confirm(user, trip.id, "Called dispatcher");
    expect(t).toMatchObject({ status: "IN_TRANSIT", transportOrder: { confirmedVia: "USER" } });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "PICKED_UP", confirmedBy: "Jana Nováková" });
  });

  // TRC-2981: the server took a send the screen's button refuses.
  it("is not recorded as sent once more after the pick-up, unless it changed since; never after the delivery", async () => {
    const { trip, c } = await planned();
    const send = () => transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" });
    await send();
    const row = store.consignments.find((x) => x.id === c.id)!;
    Object.assign(row, { pickedUpAt: new Date("2026-10-15T09:00:00Z"), status: "PICKED_UP" });
    await expect(send()).rejects.toMatchObject({ code: "failed_precondition", message: "Already picked up: the transport order is sent again only when it changed" });
    Object.assign(store.trips.find((x) => x.id === trip.id)!, { orderChangedAt: new Date("2026-10-15T09:30:00Z"), orderChanges: ["delivery"] });
    await expect(send()).resolves.toMatchObject({ recordedOnly: true });
    Object.assign(store.trips.find((x) => x.id === trip.id)!, { orderChangedAt: new Date("2026-10-15T09:40:00Z") });
    Object.assign(row, { deliveredAt: new Date("2026-10-15T09:50:00Z") });
    await expect(send()).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("an order is not sent as its consignment read before the lock: an edit that landed meanwhile turns the send back, nothing sent", async () => {
    const { truckingDocumentBucket } = await import("../storage/documentBucket");
    const { trip, c } = await planned();
    // While the send checks and prints the order, an edit commits: the goods are worth more now (an edit writes the
    // consignment, not the trip - the trip's version check alone let it through, the cover check never saw it).
    const lock = vi.mocked(consignmentRepository.forShipmentLocked);
    const real = lock.getMockImplementation()!;
    lock.mockImplementationOnce(async (...args) => {
      const row = store.consignments.find((x) => x.id === c.id)!;
      Object.assign(row, { load: { ...row.load, goodsValue: 9_000_000, goodsValueCurrency: "CZK" }, version: row.version + 1 });
      return real(...args);
    });
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "cs", to: [], note: "" })).rejects.toMatchObject({
      code: "aborted",
      message: "The consignment was changed by someone else. Reload and try again.",
    });
    expect(store.trips.find((x) => x.id === trip.id)).toMatchObject({ orderSentAt: null, status: "DRAFT" });
    expect(store.consignments.find((x) => x.id === c.id)!.status).toBe("PLANNED");
    expect(eventsOf("transport_order_sent")).toEqual([]);
    expect(store.links).toEqual([]);
    // The copy kept for the order that did not go out is taken back.
    expect(truckingDocumentBucket.remove).toHaveBeenCalled();
  });
});

// Test Council S9-02, S9-Q3, S9-09, S9-12, S9-13, S9-Q4: what each order sent keeps with its copy, and what a send may stop.
describe("what an order sent keeps with its copy (Test Council S9)", () => {
  const send = (tripId: string, over: Record<string, unknown> = {}) => transportOrderService.send(user, tripId, { pickupPin: null, language: "cs", to: [], note: "", ...over });

  it("keeps what the order told the haulier - load on, unload by - and the fingerprint of the PDF it was sent (S9-02, S9-12)", async () => {
    const { trip } = await planned({ promisedDate: "2026-10-19", promisedTime: "10:00" });
    await send(trip.id, { pickupPin: "4821" });
    const [copy] = store.trips[0]!.orderCopies!;
    expect(copy).toMatchObject({ loadOn: "2026-10-16", measuredLoadOn: "2026-10-16", unloadBy: "2026-10-19", unloadByTime: "10:00" });
    // Two fingerprints: the copy kept (no PIN, no link) and the PDF the haulier holds.
    expect(copy!.sentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(copy!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const sent = await send(trip.id);
    expect(sent.trip.orderCopies[0]).toMatchObject({ sentSha256: copy!.sentSha256, kept: true });
  });

  it("an order sent again after a move the customer asked for says the new day; the haulier is measured by it, not by the first promise (S9-02)", async () => {
    const { trip, c } = await planned({ promisedDate: "2026-10-19" });
    await send(trip.id);
    // The customer moves the pick-up: the promise becomes the 21st, the trip's day the 20th.
    Object.assign(store.consignments.find((x) => x.id === c.id)!, {
      promisedDate: "2026-10-21",
      promiseChanges: [{ at: new Date().toISOString(), by: "Jana", from: "2026-10-19", fromTime: null, to: "2026-10-21", toTime: null, reason: "Customer asked", toldAt: null, toldBy: null, cause: "CUSTOMER" }],
    });
    Object.assign(store.trips[0]!, { plannedPickupDate: "2026-10-20" });
    vi.setSystemTime(new Date("2026-10-15T11:00:00Z"));
    await send(trip.id);
    expect(store.trips[0]!.orderCopies!.map((x) => [x.loadOn, x.measuredLoadOn, x.unloadBy])).toEqual([
      ["2026-10-16", "2026-10-16", "2026-10-19"],
      ["2026-10-20", "2026-10-20", "2026-10-21"],
    ]);
  });

  it("a pick-up day moved because the haulier asked keeps the first ordered day for its scorecard (S9-Q3)", async () => {
    const { trip, c } = await planned({ promisedDate: "2026-10-19" });
    await send(trip.id);
    Object.assign(store.consignments.find((x) => x.id === c.id)!, {
      promisedDate: "2026-10-20",
      promiseChanges: [{ at: new Date("2026-10-15T10:30:00Z").toISOString(), by: "Jana", from: "2026-10-19", fromTime: null, to: "2026-10-20", toTime: null, reason: "We come tomorrow", toldAt: null, toldBy: null, cause: "HAULIER" }],
    });
    Object.assign(store.trips[0]!, { plannedPickupDate: "2026-10-17" });
    vi.setSystemTime(new Date("2026-10-15T11:00:00Z"));
    await send(trip.id);
    expect(store.trips[0]!.orderCopies!.at(-1)).toMatchObject({ loadOn: "2026-10-17", measuredLoadOn: "2026-10-16", unloadBy: "2026-10-20" });
  });

  it("a rejection is kept on the order it answered when the order is sent again (S9-09)", async () => {
    const { trip } = await planned();
    await send(trip.id);
    Object.assign(store.trips[0]!, { rejectedAt: new Date("2026-10-15T10:30:00Z"), rejectReason: "No truck free" });
    await send(trip.id);
    const copies = store.trips[0]!.orderCopies!;
    expect(copies).toHaveLength(2);
    expect(copies[0]).toMatchObject({ rejectedAt: "2026-10-15T10:30:00.000Z", rejectReason: "No truck free" });
    expect(copies[1]!.rejectedAt).toBeUndefined();
    // The trip itself is unanswered again, as before.
    expect(store.trips[0]).toMatchObject({ rejectedAt: null, rejectReason: null });
  });

  it("while the documents store is down the order still goes out; its copy is marked as not kept (S9-13)", async () => {
    const { trip, c } = await planned();
    const { truckingDocumentBucket } = await import("../storage/documentBucket");
    vi.mocked(truckingDocumentBucket.upload).mockRejectedValueOnce(new Error("bucket unavailable"));
    const sent = await send(trip.id);
    expect(sent.haulierLink).toBeTruthy();
    expect(store.trips[0]).toMatchObject({ status: "ORDERED" });
    expect(store.consignments.find((x) => x.id === c.id)).toMatchObject({ status: "ORDERED" });
    expect(sent.trip.orderCopies[0]).toMatchObject({ kept: false });
    expect((eventsOf("transport_order_sent").at(-1)!.payload as { summary: string }).summary).toContain("its copy could not be kept");
    await expect(transportOrderService.orderCopy(user, trip.id, sent.trip.orderCopies[0]!.id)).rejects.toMatchObject({ code: "not_found" });
  });

  describe("the haulier's own copy (OR30-1210, OR30-1224)", () => {
    const as = { userID: "", companyID: COMPANY, role: "user" };
    const FILED = Buffer.from("%PDF as sent");
    const renamed = () => vi.mocked(invoicing.invoiceProfileGet).mockResolvedValue({ profile: { companyName: "New Name a.s.", street: "Nová 9", city: "Brno", postalCode: "60200", country: "CZ", ico: "11111111", dic: "", email: "", phone: "" } } as never);
    const copyOf = () => transportOrderService.haulierCopy(store.trips[0]!, as, "the haulier (link)", "LINK");

    it("is the order as it was sent, whatever our company is called since", async () => {
      const { truckingDocumentBucket } = await import("../storage/documentBucket");
      const { trip } = await planned();
      await send(trip.id, { pickupPin: PIN });
      // Filed without the PIN, saying who gives it.
      expect(lastDoc()).toMatchObject({ pickupPin: null, pinAsGiven: true, podLink: null });
      renamed();
      vi.mocked(buildTransportOrderPdf).mockClear();
      vi.mocked(truckingDocumentBucket.download).mockResolvedValueOnce(FILED);
      const file = await copyOf();
      expect(Buffer.from(file.fileBase64, "base64").toString()).toBe("%PDF as sent");
      expect(file.fileName).toBe("LCZ2026000007.pdf");
      expect(truckingDocumentBucket.download).toHaveBeenLastCalledWith(store.trips[0]!.orderCopies![0]!.storageKey);
      expect(buildTransportOrderPdf).not.toHaveBeenCalled();
      // Still in the trip's history.
      expect(eventsOf("transport_order_printed").at(-1)!.payload).toMatchObject({ facts: { via: "LINK", asSent: true } });
    });

    it("is made again with our company as sent when the filed copy can't be read", async () => {
      const { truckingDocumentBucket } = await import("../storage/documentBucket");
      const { trip } = await planned();
      await send(trip.id);
      renamed();
      vi.mocked(truckingDocumentBucket.download).mockRejectedValueOnce(new Error("bucket unavailable"));
      await copyOf();
      expect(lastDoc()).toMatchObject({ ourCompany: { name: "SSL Forwarding s.r.o.", ico: "87654321" }, pinAsGiven: true, language: "both" });
    });

    it("never brings back the stop contacts once they are no longer shown (C9)", async () => {
      const { truckingDocumentBucket } = await import("../storage/documentBucket");
      const { trip, c } = await planned();
      await send(trip.id);
      renamed();
      vi.mocked(truckingDocumentBucket.download).mockClear();
      Object.assign(store.consignments.find((x) => x.id === c.id)!, { deliveredAt: new Date("2026-09-20T10:00:00Z") });
      await copyOf();
      expect(truckingDocumentBucket.download).not.toHaveBeenCalled();
      expect(lastDoc()).toMatchObject({ pickup: { contact: "" }, delivery: { contact: "" }, ourCompany: { name: "SSL Forwarding s.r.o." } });
    });

    // What the filed copy is read as, when it is read at all.
    const download = async () => {
      const { truckingDocumentBucket } = await import("../storage/documentBucket");
      vi.mocked(truckingDocumentBucket.download).mockResolvedValueOnce(FILED);
      vi.mocked(buildTransportOrderPdf).mockClear();
      const file = await copyOf();
      const asSent = Buffer.from(file.fileBase64, "base64").toString() === "%PDF as sent";
      // Read or not, the answer waits for no other test.
      vi.mocked(truckingDocumentBucket.download).mockReset();
      expect(vi.mocked(buildTransportOrderPdf).mock.calls.length).toBe(asSent ? 0 : 1);
      return asSent ? "as sent" : "made again";
    };
    const cargo = (id: string) => store.consignments.find((x) => x.id === id)!;

    it("is made again once the goods go back to the sender: its page says so, with no word of a change", async () => {
      const { trip, c } = await planned();
      await send(trip.id);
      Object.assign(store.trips[0]!, { confirmedAt: new Date("2026-10-15T09:00:00Z") });
      Object.assign(cargo(c.id), { pickedUpAt: new Date("2026-10-15T09:30:00Z") });
      expect(await download()).toBe("as sent");
      vi.spyOn(consignmentService, "get").mockResolvedValueOnce({} as never);
      await consignmentService.returnToSender(user, c.id, "refused by the consignee");
      expect(store.trips[0]).toMatchObject({ orderChangedAt: expect.any(Date), confirmedAt: expect.any(Date) });
      expect(await download()).toBe("made again");
      expect(lastDoc().delivery.name).toBe(cargo(c.id).delivery.name);
      // The same for an order whose copy does not say what it lists.
      delete store.trips[0]!.orderCopies![0]!.says;
      expect(await download()).toBe("made again");
    });

    it("is made again when a stop changed after the pick-up, which marks no change of the order", async () => {
      const { trip, c } = await planned();
      await send(trip.id);
      Object.assign(store.trips[0]!, { confirmedAt: new Date("2026-10-15T09:00:00Z") });
      Object.assign(cargo(c.id), { pickedUpAt: new Date("2026-10-15T09:30:00Z"), delivery: { ...cargo(c.id).delivery, street: "Jiná 7" } });
      expect(await download()).toBe("made again");
      expect(lastDoc().delivery.street).toBe("Jiná 7");
    });

    it("stays the order it was sent while a change waits to be sent: its page says the order changed", async () => {
      const { trip, c } = await planned();
      await send(trip.id);
      Object.assign(cargo(c.id), { delivery: { ...cargo(c.id).delivery, street: "Jiná 7" } });
      Object.assign(store.trips[0]!, { orderChangedAt: new Date(), orderChanges: ["unloading place"] });
      expect(await download()).toBe("as sent");
    });

    it("is not made again for the truck and driver the haulier gave at its Confirm, nor for a goods value", async () => {
      const { trip, c } = await planned();
      // The order names no truck: the haulier gives it.
      Object.assign(store.trips[0]!, { tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "" });
      await send(trip.id);
      Object.assign(store.trips[0]!, { confirmedAt: new Date(), tractorPlate: "1AB2345", driverName: "Petr Nový" });
      Object.assign(cargo(c.id), { load: { ...cargo(c.id).load, goodsValue: 999 } });
      expect(await download()).toBe("as sent");
    });

    it("is made again when it named a truck or driver, and that is another one now", async () => {
      const { trip } = await planned();
      Object.assign(store.trips[0]!, { tractorPlate: "2AA1111", driverName: "Petr Starý" });
      await send(trip.id);
      expect(await download()).toBe("as sent");
      // The haulier confirms with another truck, or we change it: its page shows the new one.
      Object.assign(store.trips[0]!, { confirmedAt: new Date(), tractorPlate: "1AB2345", driverName: "Petr Nový" });
      expect(await download()).toBe("made again");
      expect(lastDoc()).toMatchObject({ plates: "1AB2345", driver: expect.stringContaining("Petr Nový") });
    });

    it("is made again, saying who gives the PIN, when it was filed before copies said so", async () => {
      const { trip } = await planned();
      await send(trip.id, { pickupPin: PIN });
      const { ourCompany: _printed, says: _says, ...before } = store.trips[0]!.orderCopies![0]!;
      store.trips[0]!.orderCopies = [before];
      expect(await download()).toBe("made again");
      expect(lastDoc()).toMatchObject({ pickupPin: null, pinAsGiven: true });
      // Without a PIN too: such a copy does not say what it lists, and a stop may have changed since.
      store.trips[0]!.pinPrinted = false;
      expect(await download()).toBe("made again");
    });

    it("carries the carrier conditions its page asks to accept, then those the haulier accepted", async () => {
      const { settingsService } = await import("../services/settings.service");
      const base = await settingsService.get(COMPANY);
      const conditions = (version: number) =>
        vi.mocked(settingsService.get).mockResolvedValue({ ...base, carrierConditions: { text: `${version}. The carrier…`, version, savedAt: null, savedBy: "" } });
      try {
        conditions(1);
        const { trip } = await planned();
        await send(trip.id);
        expect(await download()).toBe("as sent");
        // Saved anew before the haulier answered: its page asks for version 2.
        conditions(2);
        expect(await download()).toBe("made again");
        expect(lastDoc().conditions).toMatchObject({ version: 2 });
        // Version 2 accepted on the page, though the copy was filed with version 1.
        Object.assign(store.trips[0]!, { confirmedAt: new Date(), confirmedVia: "LINK", conditionsAccepted: { version: 2, at: "", by: "Petr" } });
        expect(await download()).toBe("made again");
        expect(lastDoc().conditions).toMatchObject({ version: 2 });
        // Our conditions saved anew since: the order names the version accepted, not one the haulier never saw.
        conditions(3);
        expect(await download()).toBe("made again");
        expect(lastDoc().terms[0]).toContain("(version 2), which the carrier accepted by confirming the order.");
        expect(lastDoc().conditions).toBeNull();
        // Version 1 accepted, or the order confirmed to us by phone: the order as it was sent, whatever is saved since.
        store.trips[0]!.conditionsAccepted = { version: 1, at: "", by: "Petr" };
        expect(await download()).toBe("as sent");
        Object.assign(store.trips[0]!, { confirmedVia: "USER", conditionsAccepted: null });
        expect(await download()).toBe("as sent");
        // Sent before copies kept what they say, and confirmed on the link when we had no conditions yet: the SSL terms.
        const { says: _says, conditions: _version, ...before } = store.trips[0]!.orderCopies![0]!;
        Object.assign(store.trips[0]!, { orderCopies: [before], confirmedVia: "LINK" });
        expect(await download()).toBe("made again");
        expect(lastDoc()).toMatchObject({ conditions: null, terms: expect.arrayContaining([expect.stringContaining("Association of Forwarding and Logistics")]) });
      } finally {
        vi.mocked(settingsService.get).mockResolvedValue(base);
      }
    });

    describe("the conditions of an order the haulier has", () => {
      const SSL = "Association of Forwarding and Logistics";
      const firstTerm = () => lastDoc().terms[0]!;
      const store0 = () => store.trips[0]!;
      let base: Awaited<ReturnType<(typeof import("../services/settings.service"))["settingsService"]["get"]>>;
      const settings = async () => (await import("../services/settings.service")).settingsService;
      /** Our conditions as saved at a time; an empty text takes them away. */
      const saved = async (version: number, savedAt: string, text = `${version}. The carrier…`) =>
        vi.mocked((await settings()).get).mockResolvedValue({ ...base, carrierConditions: { text, version, savedAt, savedBy: "" } });
      beforeEach(async () => {
        base = await (await settings()).get(COMPANY);
      });
      afterEach(async () => {
        vi.mocked((await settings()).get).mockResolvedValue(base);
      });
      const confirmed = (via: "LINK" | "USER", over: object = {}) => Object.assign(store0(), { confirmedAt: new Date(Date.now() + 1000), confirmedVia: via, conditionsAccepted: null, ...over });

      it("are the SSL terms when the Confirm asked to accept none: ours were taken away after the send", async () => {
        await saved(1, "2026-01-01T00:00:00Z");
        const { trip } = await planned();
        await send(trip.id);
        await saved(2, "2026-02-01T00:00:00Z", "");
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain(SSL);
        confirmed("LINK");
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain(SSL);
      });

      it("are never called accepted when a user recorded the Confirm: they were printed on the order", async () => {
        await saved(1, "2026-01-01T00:00:00Z");
        const { trip } = await planned();
        await send(trip.id);
        confirmed("USER", { tractorPlate: "9ZZ9999" });
        await saved(2, "2026-02-01T00:00:00Z");
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain("This order is governed by our carrier conditions (version 1), which were printed on the order sent to the carrier.");
        expect(lastDoc().conditions).toBeNull();
      });

      it("are those of the order it confirmed by phone, not of the one sent again after", async () => {
        await saved(1, "2026-01-01T00:00:00Z");
        const { trip } = await planned();
        await send(trip.id);
        const [first] = store0().orderCopies!;
        await saved(2, "2026-02-01T00:00:00Z");
        await send(trip.id);
        const second = store0().orderCopies!.at(-1)!;
        store0().orderCopies = [{ ...first!, at: "2026-10-01T08:00:00.000Z" }, { ...second, at: "2026-10-03T08:00:00.000Z" }];
        confirmed("USER", { confirmedAt: new Date("2026-10-02T08:00:00Z") });
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain("(version 1), which were printed");
        // Confirmed after it was sent again.
        confirmed("USER", { confirmedAt: new Date("2026-10-04T08:00:00Z") });
        expect(await download()).toBe("as sent");
      });

      it("are worked out for an order sent before copies kept the version, or said to be those of the order sent", async () => {
        const { trip } = await planned();
        await send(trip.id);
        const { conditions: _version, ...before } = store0().orderCopies![0]!;
        store0().orderCopies = [{ ...before, at: "2026-10-01T08:00:00.000Z" }];
        confirmed("USER", { confirmedAt: new Date("2026-10-02T08:00:00Z") });
        // Saved before that order: it printed them.
        await saved(3, "2026-09-01T00:00:00.000Z");
        expect(await download()).toBe("made again");
        expect(lastDoc().conditions).toMatchObject({ version: 3 });
        // Our first ones, saved after it: it printed the SSL terms.
        await saved(1, "2026-11-01T00:00:00.000Z");
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain(SSL);
        // Later ones, saved after it: which it printed is not known any more.
        await saved(4, "2026-11-01T00:00:00.000Z");
        expect(await download()).toBe("made again");
        expect(firstTerm()).toContain("This order is governed by the terms printed on the order sent to the carrier.");
        expect(lastDoc().conditions).toBeNull();
      });
    });

    it("is made again once the page says no word of a change not sent: the order rejected, or its goods delivered", async () => {
      const { trip, c } = await planned();
      await send(trip.id);
      Object.assign(cargo(c.id), { delivery: { ...cargo(c.id).delivery, street: "Jiná 7" } });
      Object.assign(store.trips[0]!, { orderChangedAt: new Date(), orderChanges: ["unloading place"] });
      expect(await download()).toBe("as sent");
      Object.assign(store.trips[0]!, { rejectedAt: new Date() });
      expect(await download()).toBe("made again");
      expect(lastDoc().delivery.street).toBe("Jiná 7");
      Object.assign(store.trips[0]!, { rejectedAt: null });
      Object.assign(cargo(c.id), { deliveredAt: new Date() });
      expect(await download()).toBe("made again");
      expect(lastDoc().delivery.street).toBe("Jiná 7");
    });

    it("keeps the days of payment it was sent with when it is made again", async () => {
      const withDays = (paymentDays: number) => vi.mocked(haulierService.get).mockResolvedValue(haulier({ profile: { ...haulier().profile, paymentDays } as never }));
      withDays(45);
      const { trip } = await planned();
      await send(trip.id);
      withDays(90);
      expect(await download()).toBe("as sent");
      Object.assign(store.trips[0]!, { confirmedAt: new Date(), tractorPlate: "9ZZ9999" });
      expect(await download()).toBe("made again");
      expect(lastDoc().paymentTerms).toContain("45 days");
      // Sent before copies kept them: as the haulier's profile says now.
      delete store.trips[0]!.orderCopies![0]!.paymentDays;
      expect(await download()).toBe("made again");
      expect(lastDoc().paymentTerms).toContain("90 days");
    });

    it("is made again, saying who gives the PIN, when one is printed after the order was sent without it", async () => {
      const { trip } = await planned();
      await send(trip.id);
      expect(await download()).toBe("as sent");
      await transportOrderService.pdf(user, trip.id, { pickupPin: PIN, language: "cs" });
      expect(await download()).toBe("made again");
      expect(lastDoc()).toMatchObject({ pickupPin: null, pinAsGiven: true });
    });

    it("names us once our details can be read, when the order was sent without them", async () => {
      vi.mocked(invoicing.invoiceProfileGet).mockRejectedValueOnce(new Error("invoicing unavailable"));
      const { trip } = await planned();
      await send(trip.id);
      expect(store.trips[0]!.orderCopies![0]!.ourCompany!.name).toBe("");
      renamed();
      expect(await download()).toBe("made again");
      expect(lastDoc().ourCompany.name).toBe("New Name a.s.");
    });

    it("of an order sent before copies were kept is made from today's details, as before", async () => {
      const { trip } = await planned();
      await send(trip.id);
      Object.assign(store.trips[0]!, { orderCopies: [] });
      renamed();
      await copyOf();
      expect(lastDoc().ourCompany.name).toBe("New Name a.s.");
    });
  });

  it("Record as sent again keeps the earlier links unless told the earlier one went to the wrong person (S9-Q4)", async () => {
    const { trip } = await planned();
    await send(trip.id);
    await send(trip.id);
    expect(vi.mocked(tripRepository.revokeLinks)).not.toHaveBeenCalled();
    expect(store.links.filter((l) => !l.revokedAt)).toHaveLength(2);
    await send(trip.id, { stopEarlierLinks: true });
    // Only the newest link works now.
    expect(store.links.filter((l) => !l.revokedAt)).toHaveLength(1);
    expect((eventsOf("transport_order_sent").at(-1)!.payload as { summary: string }).summary).toContain("the links sent before were stopped");
  });
});

// Review 4, B-1: the copy kept the promised day, but an order with a window at the delivery stop prints the window
// and no "by <promise>" anywhere - so a haulier that unloaded inside the window its order said was scored late.
describe("the unload-by an order really printed (Review 4, B-1; Test Council S9-02)", () => {
  const send = (tripId: string) => transportOrderService.send(user, tripId, { pickupPin: null, language: "cs", to: [], note: "" });
  const deliveryWith = (window: { windowFrom?: string | null; windowTo?: string | null }) =>
    ({ ...stop({ name: "Beta a.s.", city: "Brno", ...window }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null }) as never;

  it("the window's end when the order prints a window, else the promise", async () => {
    const { printedUnloadBy } = await import("../lib/truckingDocs");
    const promise = { promisedDate: "2026-12-02", promisedTime: null };
    expect(printedUnloadBy({ windowFrom: null, windowTo: null }, promise)).toEqual({ unloadBy: "2026-12-02", unloadByTime: null });
    expect(printedUnloadBy({ windowFrom: null, windowTo: null }, { promisedDate: "2026-12-02", promisedTime: "10:00" })).toEqual({ unloadBy: "2026-12-02", unloadByTime: "10:00" });
    // The booking's own window, a day after the promise: 08:00-12:00 Prague (CET) on 3 Dec.
    expect(printedUnloadBy({ windowFrom: "2026-12-03T07:00:00Z", windowTo: "2026-12-03T11:00:00Z" }, promise)).toEqual({ unloadBy: "2026-12-03", unloadByTime: "12:00" });
    // "by 14:00" and "from 08:00".
    expect(printedUnloadBy({ windowFrom: null, windowTo: "2026-12-03T13:00:00Z" }, promise)).toEqual({ unloadBy: "2026-12-03", unloadByTime: "14:00" });
    expect(printedUnloadBy({ windowFrom: "2026-12-03T07:00:00Z", windowTo: null }, promise)).toEqual({ unloadBy: "2026-12-03", unloadByTime: null });
    // The window agreed with the consignee at the avizace replaces the stop's own, as on the order.
    expect(
      printedUnloadBy({ windowFrom: "2026-12-02T07:00:00Z", windowTo: "2026-12-02T11:00:00Z" }, { ...promise, avizace: { agreedFrom: "2026-12-04T12:00:00Z", agreedTo: "2026-12-04T15:00:00Z" } }),
    ).toEqual({ unloadBy: "2026-12-04", unloadByTime: "16:00" });
    // A window that ends at midnight ends with the day before.
    expect(printedUnloadBy({ windowFrom: "2026-12-03T07:00:00Z", windowTo: "2026-12-03T23:00:00Z" }, promise)).toEqual({ unloadBy: "2026-12-03", unloadByTime: null });
    expect(printedUnloadBy({ windowFrom: null, windowTo: null }, {})).toEqual({ unloadBy: null, unloadByTime: null });
  });

  it("a send keeps the window's end on the copy when the delivery stop has a window, not the promised day", async () => {
    const { trip } = await planned({ promisedDate: "2026-10-19", delivery: deliveryWith({ windowFrom: "2026-10-20T06:00:00Z", windowTo: "2026-10-20T10:00:00Z" }) });
    await send(trip.id);
    // 20 Oct, 08:00-12:00 Prague (CEST): the order prints the window and no "by 19 Oct" - in Czech, as the order is (TRC-0858).
    expect(sentDoc().delivery.windowText).toBe("20. 10. 2026, 08:00–12:00");
    expect(store.trips[0]!.orderCopies!.at(-1)).toMatchObject({ unloadBy: "2026-10-20", unloadByTime: "12:00" });
  });

  it("a window agreed at the avizace after the first send is on the copy of the order sent again", async () => {
    const { trip, c } = await planned({ promisedDate: "2026-10-19" });
    await send(trip.id);
    expect(store.trips[0]!.orderCopies!.at(-1)).toMatchObject({ unloadBy: "2026-10-19", unloadByTime: null });
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { avizace: { at: "2026-10-15T11:00:00Z", by: "Jana", agreedFrom: "2026-10-21T06:00:00Z", agreedTo: "2026-10-21T10:00:00Z" } });
    await send(trip.id);
    expect(store.trips[0]!.orderCopies!.at(-1)).toMatchObject({ unloadBy: "2026-10-21", unloadByTime: "12:00" });
  });
});
