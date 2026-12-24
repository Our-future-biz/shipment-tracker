import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What a logged-in haulier sees and does in the portal, run for real against the in-memory
// repositories (truckingFakes): its own orders only (FTL, pick-up run, line haul, delivery run,
// partner delivery), the one answer, the stamps through the trucking services' own checks, the
// POD per stop with the Billing rule, and the transport order without a PIN.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: {
    customerGet: vi.fn(async () => ({ customer: null })),
    contactList: vi.fn(async () => ({ data: [] })),
    customerSiteList: vi.fn(async () => ({ data: [] })),
    _internalHaulierList: vi.fn(),
    // Every haulier screened and clear unless a test says otherwise (Test Council S10-Q1).
    _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })),
  },
  invoicing: { invoiceProfileGet: vi.fn(async () => ({ profile: null })) },
  sales: { prefGet: vi.fn(async () => ({ value: null })) },
  shipments: {},
  quotes: {},
  holidays: { _internalHolidaysNational: vi.fn(async () => ({ dates: [] })) },
  // A clean LTL check asks our warehouse and fails closed when it cannot be read (Test Council S6-11): nothing noted here.
  warehouse: { _internalWarehouseExceptionsForShipments: vi.fn(async () => ({ exceptions: [] })) },
}));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
vi.mock("../../../lib/outbox/serviceIdentity", async () => (await import("./truckingFakes")).serviceIdentityModule);
vi.mock("../repositories/consignment.repository", async (orig) => ({
  ...(await orig<object>()),
  consignmentRepository: (await import("./truckingFakes")).consignmentRepository,
}));
vi.mock("../repositories/trip.repository", async () => ({ tripRepository: (await import("./truckingFakes")).tripRepository }));
vi.mock("../repositories/leg.repository", async () => ({ legRepository: (await import("./truckingFakes")).legRepository }));
vi.mock("../repositories/truckingDocument.repository", async () => ({ truckingDocumentRepository: (await import("./truckingFakes")).truckingDocumentRepository }));
vi.mock("../repositories/truckingOutbox.repository", async () => ({ truckingOutboxRepository: (await import("./truckingFakes")).truckingOutboxRepository }));
vi.mock("../repositories/event.repository", async () => (await import("./truckingFakes")).eventModule);
vi.mock("../repositories/exception.repository", async () => ({ exceptionRepository: (await import("./truckingFakes")).exceptionRepository }));
vi.mock("../repositories/internal.repository", async () => ({ internalRepository: (await import("./truckingFakes")).internalRepository }));
vi.mock("../repositories/portal.repository", async () => ({ portalRepository: (await import("./portalFakes")).portalRepository }));
vi.mock("../repositories/haulier.repository", async () => {
  const { storedHaulier } = await import("./truckingFakes");
  return { haulierRepository: { find: vi.fn(async () => storedHaulier()), findMany: vi.fn(async () => []) } };
});
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn(async () => []), bindingOn: vi.fn(async () => []) } }));
vi.mock("../services/haulier.service", async (orig) => ({ ...(await orig<object>()), haulierService: { get: vi.fn() } }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", async () => ({ settingsService: { get: vi.fn(async () => (await import("./truckingFakes")).settings()) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../lib/transportOrderPdf", () => ({ buildTransportOrderPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));
vi.mock("../lib/ltlTransportOrderPdf", () => ({ buildLtlTransportOrderPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));

import { truckingDocumentBucket } from "../storage/documentBucket";
import { customers } from "~encore/clients";
import { portalOrderService, CONFIRM_BEFORE_DEPARTED, ORDER_NOT_FOUND } from "../services/portalOrder.service";
import type { PortalCaller } from "../services/portalAuth.service";
import { haulierService } from "../services/haulier.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { buildTransportOrderPdf } from "../lib/transportOrderPdf";
import { buildLtlTransportOrderPdf } from "../lib/ltlTransportOrderPdf";
import type { HaulierDetail, TripKind } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { PortalUserRecord } from "../schemas/portal.schema";
import { COMPANY, CUSTOMER, HAULIER, HAULIER2, SERVICE_USER, SHIPMENT, TX, USER, eventsOf, load, outboxOf, resetStore, stop, store } from "./truckingFakes";
import { consignmentService } from "../services/consignment.service";
import { ORDER_CHANGED_HAULIER, ORDER_ON_HOLD_HAULIER } from "../lib/consignmentRules";
import { EMPTY_PARTY } from "../lib/truckingDocs";
import { keepingConfirmation, orderSays } from "../lib/orderCopies";
import { ltlService } from "../services/ltl.service";

// Our team's check of a haulier's POD (Owl Council 3, R9 · C2): Billing waits for it.
const CHECKER = "00000000-0000-0000-0000-0000000000f1";
const checker = { userID: CHECKER, companyID: COMPANY, role: "user" };

const SENDER = "00000000-0000-0000-0000-000000000003";
const SHIPMENT2 = "00000000-0000-0000-0000-0000000000d2";
const PDF = Buffer.from("%PDF-1.7\n%…").toString("base64");
const HTML = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");

/** A logged-in portal user of `haulierId` (the session check itself is portalAuth.test's). */
const callerOf = (haulierId: string): PortalCaller => ({
  session: { id: "s1" } as never,
  user: { id: "u1", companyId: COMPANY, haulierCustomerId: haulierId, name: "Eva Malá", email: "eva@bravo.cz", createdBy: USER } as PortalUserRecord,
  companyId: COMPANY,
  haulierId,
  who: "Eva Malá (haulier)",
});
const eva = callerOf(HAULIER);
const other = callerOf(HAULIER2);

let refNo = 0;
async function consignment(over: Partial<TruckingConsignmentRecord> = {}) {
  refNo += 1;
  return consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `TCZ2026${String(refNo).padStart(6, "0")}`,
    createdAt: new Date("2026-10-13T08:00:00Z"),
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    status: "ORDERED",
    pickupDate: "2026-10-15",
    pickup: { ...stop({ name: "Alfa s.r.o.", windowFrom: "2026-10-15T06:00:00Z", windowTo: "2026-10-15T10:00:00Z" }), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ name: "Beta a.s.", city: "Brno", notes: "Ramp 3" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load({ adr: true, adrUn: "1203", adrClass: "3", adrPackingGroup: "II" }),
    sell: { source: "TARIFF", total: 12345, currency: "CZK" } as never,
    sellCzk: 12345,
    estBuyCzk: 7777,
    ...over,
  });
}

async function trip(kind: TripKind, over: Partial<TruckingTripRecord> = {}) {
  refNo += 1;
  return tripRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `LCZ2026${String(refNo).padStart(6, "0")}`,
    kind,
    haulierCustomerId: HAULIER,
    haulierName: "Bravo Trans",
    plannedPickupDate: "2026-10-16",
    status: "ORDERED",
    orderSentAt: new Date("2026-10-14T08:00:00Z"),
    orderSentByUserId: SENDER,
    orderSentByRole: "user",
    pinPrinted: true,
    tractorPlate: "1AB2345",
    driverName: "Karel",
    driverPhone: "+420 600",
    buy: { source: "MANUAL", total: 9000, currency: "CZK" } as never,
    ...over,
  });
}

/** An FTL trip sent to Bravo and its consignment. */
async function ftl(over: Partial<TruckingTripRecord> = {}) {
  const t = await trip("FTL", over);
  const c = await consignment({ tripId: t.id });
  return { trip: t, c };
}

/** An LTL trip of `kind` carrying one leg of each consignment, in stop order. */
async function run(kind: Exclude<TripKind, "FTL">, cs: TruckingConsignmentRecord[], over: Partial<TruckingTripRecord> = {}) {
  const t = await trip(kind, over);
  const legKind = kind === "PICKUP_RUN" ? "PICKUP" : kind === "LINEHAUL" ? "LINEHAUL" : "DELIVERY";
  const legs = await legRepository.insertMany(
    TX as never,
    cs.map((c) => ({
      companyId: COMPANY,
      consignmentId: c.id,
      tripId: t.id,
      seq: legKind === "PICKUP" ? 1 : legKind === "LINEHAUL" ? 2 : 3,
      kind: legKind,
      status: "PLANNED",
      fromText: legKind === "PICKUP" ? "Alfa s.r.o., 110 00 Praha" : "Sklad Brandýs, 250 01 Brandýs nad Labem",
      toText: legKind === "PICKUP" ? "Sklad Brandýs, 250 01 Brandýs nad Labem" : legKind === "LINEHAUL" ? "Bravo depot, 602 00 Brno" : "Beta a.s., 602 00 Brno",
      fromPostcode: "25001",
      toPostcode: "60200",
    })),
  );
  store.trips.find((x) => x.id === t.id)!.stopOrder = legs.map((l) => l.id);
  return { trip: store.trips.find((x) => x.id === t.id)!, legs };
}

const ltl = (over: Partial<TruckingConsignmentRecord> = {}) => consignment({ scope: "LTL", lastMile: "OWN_RUN", status: "PLANNED", ...over });

/** An LTL consignment Bravo delivers as the partner: its delivery leg priced with Bravo, on no trip. */
async function partner(over: Partial<TruckingConsignmentRecord> = {}) {
  const c = await ltl({ lastMile: "PARTNER", partnerHaulierCustomerId: HAULIER, ...over });
  const [leg] = await legRepository.insertMany(TX as never, [
    {
      companyId: COMPANY,
      consignmentId: c.id,
      seq: 3,
      kind: "DELIVERY",
      status: "PLANNED",
      fromText: "Sklad Brandýs, 250 01 Brandýs nad Labem",
      toText: "Beta a.s., 602 00 Brno",
      haulierCustomerId: HAULIER,
      buy: { source: "MANUAL", total: 1500, currency: "CZK" } as never,
    },
  ]);
  return { c, leg: leg! };
}

const cOf = (id: string) => store.consignments.find((c) => c.id === id)!;
const tripOf = (id: string) => store.trips.find((t) => t.id === id)!;
const gateIn = (id: string) => (cOf(id).gateInAt = new Date("2026-10-15T07:00:00Z"));
const gateOut = (id: string) => (cOf(id).gateOutAt = new Date("2026-10-15T07:30:00Z"));

const haulier = (id: string, name: string) =>
  ({ customerId: id, companyName: name, ico: "1", dic: "CZ1", city: "Brno", profile: { adrCapable: false, paymentDays: 30 }, status: "ok", issues: [] }) as unknown as HaulierDetail;

beforeEach(() => {
  resetStore();
  refNo = 0;
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  vi.mocked(haulierService.get).mockImplementation(async (_c, id) => haulier(id, id === HAULIER ? "Bravo Trans" : "Gama"));
});

afterEach(() => vi.useRealTimers());

describe("scope: a portal user sees and acts on its own haulier's orders only", () => {
  it("lists its trips and partner deliveries, not another haulier's, a cancelled trip or a transport order not sent", async () => {
    const own = await ftl();
    await ftl({ haulierCustomerId: HAULIER2, haulierName: "Gama" });
    await ftl({ cancelledAt: new Date(), status: "CANCELLED" });
    await ftl({ orderSentAt: null, status: "DRAFT" });
    const p = await partner();
    const orders = await portalOrderService.list(eva, "open");
    expect(orders.map((o) => [o.kind, o.id])).toEqual(expect.arrayContaining([["FTL", own.trip.id], ["PARTNER_DELIVERY", p.leg.id]]));
    expect(orders).toHaveLength(2);
    expect(await portalOrderService.list(other, "open")).toHaveLength(1);
  });

  it("answers another haulier's order, a cancelled trip, an unsent one and an unknown id with the same 404 - for reading and acting", async () => {
    const own = await ftl();
    const p = await partner();
    const cancelled = await ftl({ cancelledAt: new Date(), status: "CANCELLED" });
    const draft = await ftl({ orderSentAt: null, status: "DRAFT" });
    const notFound = { code: "not_found", message: ORDER_NOT_FOUND };
    for (const id of [own.trip.id, p.leg.id]) {
      await expect(portalOrderService.get(other, id)).rejects.toMatchObject(notFound);
      await expect(portalOrderService.respond(other, id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" })).rejects.toMatchObject(notFound);
      await expect(portalOrderService.stamp(other, id, { kind: "LOADED", at: null })).rejects.toMatchObject(notFound);
      await expect(portalOrderService.transportOrder(other, id)).rejects.toMatchObject(notFound);
    }
    await expect(portalOrderService.delivered(other, own.trip.id, own.c.id, { at: null, receiverName: "" })).rejects.toMatchObject(notFound);
    await expect(portalOrderService.pod(other, p.leg.id, p.c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject(notFound);
    for (const id of [cancelled.trip.id, draft.trip.id, "00000000-0000-0000-0000-00000000ffff", "not-a-uuid"]) {
      await expect(portalOrderService.get(eva, id)).rejects.toMatchObject(notFound);
    }
    await expect(portalOrderService.stamp(eva, cancelled.trip.id, { kind: "LOADED", at: null })).rejects.toMatchObject(notFound);
    expect(store.events).toHaveLength(0);
  });

  it("a partner delivery that was handed to another partner is no longer the old partner's", async () => {
    const p = await partner();
    cOf(p.c.id).partnerHaulierCustomerId = HAULIER2;
    store.ltlLegs.find((l) => l.id === p.leg.id)!.haulierCustomerId = HAULIER2;
    await expect(portalOrderService.get(eva, p.leg.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("a blocked haulier keeps its running orders and partner deliveries, not the orders it never confirmed: new work (D25 (c))", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { storedHaulier } = await import("./truckingFakes");
    const running = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    const unconfirmed = await ftl();
    const left = await run("PICKUP_RUN", [await ltl()], { departedAt: new Date("2026-10-15T08:00:00Z"), status: "IN_TRANSIT" });
    const waiting = await run("PICKUP_RUN", [await ltl()]);
    const p = await partner();
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true, blockKind: "FRAUD" }));
    try {
      expect((await portalOrderService.list(eva, "open")).map((o) => o.id).sort()).toEqual([running.trip.id, left.trip.id, p.leg.id].sort());
      const notFound = { code: "not_found", message: ORDER_NOT_FOUND };
      for (const id of [unconfirmed.trip.id, waiting.trip.id]) {
        await expect(portalOrderService.get(eva, id)).rejects.toMatchObject(notFound);
        await expect(portalOrderService.transportOrder(eva, id)).rejects.toMatchObject(notFound);
        await expect(portalOrderService.respond(eva, id, { action: "REJECT", reason: "No truck" })).rejects.toMatchObject(notFound);
      }
      expect(await portalOrderService.get(eva, running.trip.id)).toMatchObject({ id: running.trip.id });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
    // Unblocked, all of them are back.
    expect(await portalOrderService.list(eva, "open")).toHaveLength(5);
  });

  // Re-review 2 of system-29: its Confirm of the change, and then Loaded and its POD, are taken whatever the block.
  it("a blocked haulier confirms the change of an order it had confirmed, then loads and delivers it (D25 (c))", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { storedHaulier } = await import("./truckingFakes");
    const confirmedAt = new Date("2026-10-14T09:00:00Z");
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    // Changed before the pick-up and sent again: the confirmation stays on the first copy.
    const { trip: t, c } = await ftl({ ...keepingConfirmation({ orderCopies: [copy], confirmedAt }), confirmedAt: null, status: "ORDERED" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
      await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
      await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.jpg", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T10:00:00Z", condition: "CLEAN" });
      expect(cOf(c.id)).toMatchObject({ pickedUpAt: expect.any(Date), podReceivedAt: expect.any(Date) });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("answers a blocked haulier's Reject of a changed order it had confirmed with the order rejected; it is gone afterwards", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { storedHaulier } = await import("./truckingFakes");
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    const { trip: t } = await ftl({ ...keepingConfirmation({ orderCopies: [copy], confirmedAt: new Date("2026-10-14T09:00:00Z") }), confirmedAt: null, status: "ORDERED" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      expect(await portalOrderService.respond(eva, t.id, { action: "REJECT", reason: "No truck that day" })).toMatchObject({ confirmation: { status: "REJECTED" } });
      await expect(portalOrderService.get(eva, t.id)).rejects.toMatchObject({ code: "not_found", message: ORDER_NOT_FOUND });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a blocked haulier keeps an order it confirmed that the desk then changed before the pick-up: the confirmation stays on the order's copy (D25 (c))", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { storedHaulier } = await import("./truckingFakes");
    const confirmedAt = new Date("2026-10-14T09:00:00Z");
    const copy = { id: "copy-1", at: "2026-10-14T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    // What consignment.service update writes when a confirmed order's detail changes before the pick-up.
    const changed = await ftl({ ...keepingConfirmation({ orderCopies: [copy], confirmedAt }), confirmedAt: null, status: "ORDERED", orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["unloading details"] });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      expect((await portalOrderService.list(eva, "open")).map((o) => o.id)).toEqual([changed.trip.id]);
      expect(await portalOrderService.get(eva, changed.trip.id)).toMatchObject({ id: changed.trip.id });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("never shows the customer's price, a margin, the estimate or a PIN", async () => {
    const own = await ftl();
    const p = await partner();
    for (const out of [await portalOrderService.list(eva, "open"), await portalOrderService.get(eva, own.trip.id), await portalOrderService.get(eva, p.leg.id)]) {
      // Ids are random uuids, which may hold "12345" or "7777" by chance: they are masked first.
      const json = JSON.stringify(out).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>");
      for (const secret of ["12345", "7777", "sell", "margin", "pickupPin", "pinPrinted", "customerName", "jobNumber"]) expect(json).not.toContain(secret);
    }
  });
});

describe("order views", () => {
  it("an FTL order: pick-up and delivery with windows, contacts and load, the agreed price, the truck, awaiting confirmation", async () => {
    const { trip: t, c } = await ftl();
    const order = await portalOrderService.get(eva, t.id);
    expect(order).toMatchObject({
      id: t.id,
      kind: "FTL",
      ref: t.ref,
      date: "2026-10-16",
      status: "ORDERED",
      from: "11000 Praha",
      to: "60200 Brno",
      palletPlaces: 10,
      weightKg: 5000,
      agreedPrice: { total: 9000, currency: "CZK" },
      needsAction: "Confirm the order",
      plates: "1AB2345",
      driver: "Karel, +420 600",
      confirmation: { status: "AWAITING", at: null, by: null },
      stamps: { loaded: null, departed: null, arrived: null },
    });
    expect(order.stops).toEqual([
      expect.objectContaining({ kind: "PICKUP", consignmentId: c.id, consignmentRef: c.ref, name: "Alfa s.r.o.", postcode: "110 00", windowText: expect.stringContaining("15. 10. 2026"), contact: "Jan Novák, +420 777 000 111" }),
      expect.objectContaining({ kind: "DELIVERY", name: "Beta a.s.", city: "Brno", notes: "Ramp 3", deliveredAt: null, podUploaded: false }),
    ]);
    expect(order.stops[0]!.load).toEqual({ pieces: 10, palletPlaces: 10, ldm: 4, weightKg: 5000, adr: "UN 1203 3 II", tailLift: false });
  });

  it("Express fixed date: the delivery stop says the day agreed with the customer, on an FTL order and a delivery run", async () => {
    const t = await trip("FTL");
    await consignment({ tripId: t.id, serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" });
    expect((await portalOrderService.get(eva, t.id)).stops.map((s) => [s.kind, s.windowText])).toEqual([
      ["PICKUP", "15. 10. 2026, 08:00–12:00"],
      ["DELIVERY", "21. 10. 2026"],
    ]);
    const a = await ltl({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-22" });
    const { trip: r } = await run("DELIVERY_RUN", [a]);
    expect((await portalOrderService.get(eva, r.id)).stops[0]!.windowText).toBe("22. 10. 2026");
  });

  it("a pick-up run: one pick-up stop per consignment in stop order, to our warehouse", async () => {
    const a = await ltl();
    const b = await ltl({ pickup: { ...cOfStop("Gama s.r.o.") } });
    const { trip: t } = await run("PICKUP_RUN", [b, a]);
    const order = await portalOrderService.get(eva, t.id);
    expect(order).toMatchObject({ kind: "PICKUP_RUN", to: "Sklad Brandýs, 250 01 Brandýs nad Labem", palletPlaces: 20 });
    expect(order.stops.map((s) => [s.kind, s.consignmentRef, s.name])).toEqual([
      ["PICKUP", b.ref, "Gama s.r.o."],
      ["PICKUP", a.ref, "Alfa s.r.o."],
    ]);
  });

  it("a line haul: the drop at the partner's depot, without the consignees' contacts", async () => {
    const a = await ltl();
    const { trip: t } = await run("LINEHAUL", [a]);
    const order = await portalOrderService.get(eva, t.id);
    expect(order).toMatchObject({ kind: "LINEHAUL", from: "Sklad Brandýs, 250 01 Brandýs nad Labem" });
    expect(order.stops[0]).toMatchObject({ kind: "DELIVERY", name: "Bravo depot", postcode: "602 00", city: "Brno", contact: "", notes: "", deliveredAt: null, podUploaded: false });
  });

  it("a line haul's depot stop carries the street of the partner's depot site (mock-test run system-28)", async () => {
    const a = await ltl({ partnerHaulierCustomerId: HAULIER2 });
    const { trip: t, legs } = await run("LINEHAUL", [a]);
    const siteId = "00000000-0000-0000-0000-0000000d0001";
    store.ltlLegs.find((l) => l.id === legs[0]!.id)!.depotSiteId = siteId;
    vi.mocked(customers.customerSiteList).mockResolvedValueOnce({ data: [{ id: siteId, street: "Depotní 7", postcode: "60200", city: "Brno" }] } as never);
    const order = await portalOrderService.get(eva, t.id);
    expect(order.stops[0]).toMatchObject({ name: "Bravo depot", street: "Depotní 7", postcode: "602 00", city: "Brno" });
    expect(vi.mocked(customers.customerSiteList).mock.calls.at(-1)?.[0]).toEqual({ customerId: HAULIER2 });
  });

  it("a delivery run: one delivery stop per consignment", async () => {
    const a = await ltl();
    const b = await ltl();
    const { trip: t } = await run("DELIVERY_RUN", [a, b]);
    const order = await portalOrderService.get(eva, t.id);
    expect(order.stops.map((s) => [s.kind, s.consignmentRef])).toEqual([
      ["DELIVERY", a.ref],
      ["DELIVERY", b.ref],
    ]);
  });

  it("a partner delivery: the consignee, the partner's agreed price, nothing to confirm", async () => {
    const { c, leg } = await partner({ promisedDate: "2026-10-17" });
    const order = await portalOrderService.get(eva, leg.id);
    expect(order).toMatchObject({
      id: leg.id,
      kind: "PARTNER_DELIVERY",
      ref: c.ref,
      date: "2026-10-17",
      status: "PLANNED",
      from: "Sklad Brandýs, 250 01 Brandýs nad Labem",
      agreedPrice: { total: 1500, currency: "CZK" },
      needsAction: null,
      plates: "",
      confirmation: { status: "CONFIRMED", at: null, by: null },
    });
    expect(order.stops).toEqual([expect.objectContaining({ kind: "DELIVERY", consignmentId: c.id, name: "Beta a.s." })]);
  });

  it("open and done: a delivered FTL order asks for its POD; with the POD in it is done", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    await portalOrderService.delivered(eva, t.id, c.id, { at: null, receiverName: "" });
    expect((await portalOrderService.list(eva, "open"))[0]!.needsAction).toBe("Upload POD for 1 stop");
    await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.jpg", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    expect(await portalOrderService.list(eva, "open")).toHaveLength(0);
    expect((await portalOrderService.list(eva, "done")).map((o) => o.id)).toEqual([t.id]);
    await expect(portalOrderService.list(eva, "everything")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("takes a POD of a delivery not stamped yet with its true time 12 days back, and refuses one before the pick-up (S6-03, S6-05)", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    vi.setSystemTime(new Date("2026-10-29T10:00:00Z"));
    const send = (deliveredAt: string) => portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.jpg", fileBase64: PDF, receiverName: "", deliveredAt, condition: "CLEAN" });
    await expect(send("2026-10-15T09:00:00Z")).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("The delivery cannot be before the pick-up (") });
    await send("2026-10-17T08:30:00Z");
    expect(store.consignments.find((x) => x.id === c.id)!.deliveredAt!.toISOString()).toBe("2026-10-17T08:30:00.000Z");
  });

  it("refuses Loaded on a run before any of its bookings, with none of them stamped, and a POD time before the booking (Council Outlay 16, D32)", async () => {
    const a = await ltl({ createdAt: new Date("2026-10-15T06:00:00Z") });
    const b = await ltl({ createdAt: new Date("2026-10-15T08:00:00Z") });
    const { trip: r } = await run("PICKUP_RUN", [a, b], { confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await expect(portalOrderService.stamp(eva, r.id, { kind: "LOADED", at: "2026-10-15T07:00:00Z" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining(`before ${b.ref} was booked`) });
    expect([cOf(a.id).pickedUpAt ?? null, cOf(b.id).pickedUpAt ?? null]).toEqual([null, null]);

    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    Object.assign(cOf(c.id), { createdAt: new Date("2026-10-15T08:00:00Z"), pickedUpAt: new Date("2026-10-15T07:00:00Z"), status: "PICKED_UP" });
    await expect(portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T07:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({
      message: expect.stringContaining("before this transport was booked (15.10.2026 10:00"),
    });
  });

  it("the history shows the order's own steps in our words, never an internal summary", async () => {
    const { trip: t, c } = await ftl();
    store.events.push(
      { kind: "transport_order_sent", tripId: t.id, consignmentId: c.id, at: new Date("2026-10-14T08:00:00Z"), id: "e1", payload: { changes: {}, summary: "Transport order sent to boss@bravo.cz (PIN printed)" } },
      { kind: "margin_approved", consignmentId: c.id, at: new Date("2026-10-14T07:00:00Z"), id: "e2", payload: { changes: {}, summary: "Margin 12345 CZK approved" } },
      { kind: "consignment_updated", consignmentId: c.id, at: new Date("2026-10-14T07:30:00Z"), id: "e3", payload: { changes: {}, summary: "Internal note: call the boss" } },
    );
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    const { history } = await portalOrderService.get(eva, t.id);
    expect(history.map((h) => h.text)).toEqual([expect.stringContaining(`${c.ref}: Picked up`), "Order confirmed", "Transport order sent"]);
    expect(JSON.stringify(history)).not.toMatch(/boss|12345|Internal/);
  });
});

describe("the stop contacts (Owl Council 3, C9)", () => {
  it("are shown until 14 days after the delivery, then left out and said so", async () => {
    const { trip: t, c } = await ftl();
    const before = await portalOrderService.get(eva, t.id);
    expect(before.contactsHidden).toBe(false);
    expect(before.stops.find((s) => s.kind === "DELIVERY")!.contact).not.toBe("");
    const row = store.consignments.find((x) => x.id === c.id)!;
    row.pickedUpAt = new Date(Date.now() - 20 * 86_400_000);
    row.deliveredAt = new Date(Date.now() - 15 * 86_400_000);
    const after = await portalOrderService.get(eva, t.id);
    expect(after.contactsHidden).toBe(true);
    expect(after.stops.map((s) => s.contact)).toEqual(["", ""]);
  });
});

describe("what each stop offers: Delivered and the POD only where the server takes them", () => {
  const offers = (s: { canDeliver: boolean; canUploadPod: boolean }) => [s.canDeliver, s.canUploadPod];
  const deliveryOf = async (id: string) => (await portalOrderService.get(eva, id)).stops.find((s) => s.kind === "DELIVERY")!;

  it("FTL: no Delivered before the pick-up (refused then), the POD once confirmed (it stamps the pick-up itself), each once", async () => {
    const { trip: t, c } = await ftl();
    const order = await portalOrderService.get(eva, t.id);
    expect(order.stops.map(offers)).toEqual([
      [false, false],
      [false, false],
    ]);
    await expect(portalOrderService.delivered(eva, t.id, c.id, { at: null, receiverName: "" })).rejects.toMatchObject({ message: "Stamp the pick-up first" });
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(offers(await deliveryOf(t.id))).toEqual([false, true]);
    await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    expect(offers(await deliveryOf(t.id))).toEqual([true, true]);
    await portalOrderService.delivered(eva, t.id, c.id, { at: null, receiverName: "" });
    expect(offers(await deliveryOf(t.id))).toEqual([false, true]);
    await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    expect(offers(await deliveryOf(t.id))).toEqual([false, false]);
  });

  it("line haul: its drop at the partner's depot offers neither, even confirmed and gated in - the server refuses both there", async () => {
    const a = await ltl();
    const { trip: t } = await run("LINEHAUL", [a], { confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    gateIn(a.id);
    const [drop] = (await portalOrderService.get(eva, t.id)).stops;
    expect(drop).toMatchObject({ kind: "DELIVERY", canDeliver: false, canUploadPod: false });
    await expect(portalOrderService.delivered(eva, t.id, a.id, { at: null, receiverName: "" })).rejects.toMatchObject({ code: "not_found" });
    await expect(portalOrderService.pod(eva, t.id, a.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("delivery run: Delivered once the run left our warehouse (after the gate-in), the POD once the run is confirmed as well", async () => {
    const a = await ltl();
    const { trip: t } = await run("DELIVERY_RUN", [a]);
    expect(offers(await deliveryOf(t.id))).toEqual([false, false]);
    gateIn(a.id);
    // Still in our warehouse: nothing to deliver yet.
    expect(offers(await deliveryOf(t.id))).toEqual([false, false]);
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(offers(await deliveryOf(t.id))).toEqual([false, false]);
    Object.assign(tripOf(t.id), { departedAt: new Date("2026-10-15T08:00:00Z"), status: "IN_TRANSIT" });
    expect(offers(await deliveryOf(t.id))).toEqual([true, true]);
  });

  it("partner delivery: both after the gate-out from our warehouse, with nothing to confirm", async () => {
    const { c, leg } = await partner();
    expect(offers(await deliveryOf(leg.id))).toEqual([false, false]);
    gateIn(c.id);
    expect(offers(await deliveryOf(leg.id))).toEqual([false, false]);
    gateOut(c.id);
    expect(offers(await deliveryOf(leg.id))).toEqual([true, true]);
  });

  it("partner delivery from the partner's depot: both once our line haul there has left, with no gate-out - the server takes them then", async () => {
    const { c, leg } = await partner();
    const { trip: haul } = await run("LINEHAUL", [c], { haulierCustomerId: HAULIER2, haulierName: "Gama" });
    gateIn(c.id);
    expect(offers(await deliveryOf(leg.id))).toEqual([false, false]);
    Object.assign(tripOf(haul.id), { departedAt: new Date("2026-10-15T08:00:00Z"), status: "IN_TRANSIT" });
    expect(cOf(c.id).gateOutAt).toBeNull();
    expect(offers(await deliveryOf(leg.id))).toEqual([true, true]);
    await portalOrderService.delivered(eva, leg.id, c.id, { at: null, receiverName: "" });
    expect(cOf(c.id).deliveredAt).not.toBeNull();
  });

  it("a rejected order offers neither", async () => {
    const a = await ltl();
    const { trip: t } = await run("DELIVERY_RUN", [a]);
    gateIn(a.id);
    await portalOrderService.respond(eva, t.id, { action: "REJECT", reason: "No driver that day" });
    expect(offers(await deliveryOf(t.id))).toEqual([false, false]);
    await expect(portalOrderService.delivered(eva, t.id, a.id, { at: null, receiverName: "" })).rejects.toMatchObject({ message: "This transport order was rejected" });
  });
});

describe("confirm or reject, once (trips only)", () => {
  it("confirms an FTL order as the portal user: trip and consignment confirmed, an event by the haulier", async () => {
    const { trip: t, c } = await ftl();
    const order = await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(order.confirmation).toMatchObject({ status: "CONFIRMED", by: "Eva Malá (haulier)" });
    expect(tripOf(t.id)).toMatchObject({ status: "CONFIRMED", confirmedVia: "LINK", confirmedBy: "Eva Malá (haulier)" });
    expect(cOf(c.id)).toMatchObject({ status: "CONFIRMED", confirmedBy: "Eva Malá (haulier)" });
    expect(eventsOf("transport_order_confirmed")[0]).toMatchObject({ byUserId: null, byName: "Eva Malá (haulier)", payload: expect.objectContaining({ facts: { via: "PORTAL" } }) });
    await expect(portalOrderService.respond(eva, t.id, { action: "REJECT", reason: "No truck" })).rejects.toMatchObject({ code: "failed_precondition", message: "This transport order was already answered" });
  });

  it("an LTL run that left while the haulier's Confirm waited stays in transit: worked out from the trip its lock returns (Test Council review 26)", async () => {
    const { trip: t } = await run("PICKUP_RUN", [await ltl()]);
    // The departure lands between the portal's read of the trip and the answer's transaction.
    vi.mocked(customers._internalScreeningOf).mockImplementationOnce(async ({ customerIds }) => {
      Object.assign(tripOf(t.id), { departedAt: new Date("2026-10-15T07:59:00Z"), departedBy: "Jana Nováková", status: "IN_TRANSIT" });
      return { parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) } as never;
    });
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(tripOf(t.id)).toMatchObject({ status: "IN_TRANSIT", confirmedVia: "LINK", confirmedBy: "Eva Malá (haulier)" });
  });

  it("sends the job its 'Haulier confirmed' and the truck's plate straight after the Confirm, as a stamp in the app is sent", async () => {
    const { deliverDue } = await import("../services/truckingOutbox.service");
    const { trip: t, c } = await ftl();
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    expect(outboxOf("stamp")).toHaveLength(1);
    expect(deliverDue).toHaveBeenCalledWith(c.id);
    expect(vi.mocked(deliverDue).mock.invocationCallOrder[0]!).toBeGreaterThan(vi.mocked(tripRepository.update).mock.invocationCallOrder.at(-1)!);
  });

  it("rejects an LTL run with the reason (required); no stamp after a rejection", async () => {
    const { trip: t } = await run("DELIVERY_RUN", [await ltl()]);
    await expect(portalOrderService.respond(eva, t.id, { action: "REJECT", reason: " " })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(portalOrderService.respond(eva, t.id, { action: "MAYBE", reason: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    const order = await portalOrderService.respond(eva, t.id, { action: "REJECT", reason: "No driver that day" });
    expect(order).toMatchObject({ status: "REJECTED", confirmation: { status: "REJECTED" } });
    expect(tripOf(t.id)).toMatchObject({ rejectReason: "No driver that day" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ message: "This transport order was rejected" });
    expect((await portalOrderService.list(eva, "done")).map((o) => o.id)).toEqual([t.id]);
  });

  it("a partner delivery has nothing to confirm", async () => {
    const { leg } = await partner();
    await expect(portalOrderService.respond(eva, leg.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" })).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("stamps through the trucking services' own checks", () => {
  it("FTL: Loaded is the pick-up, by the haulier; Departed / Arrived are refused with the service's own words", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    const order = await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    expect(order.stamps.loaded).toBe("2026-10-15T10:00:00.000Z");
    expect(cOf(c.id)).toMatchObject({ pickedUpBy: "Eva Malá (haulier)", status: "PICKED_UP" });
    expect(eventsOf("stamp_set")[0]).toMatchObject({ byUserId: null, byName: "Eva Malá (haulier)", payload: expect.objectContaining({ facts: { kind: "pickedUp", source: "HAULIER" } }) });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null })).rejects.toMatchObject({ code: "already_exists" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ code: "failed_precondition", message: "An FTL trip follows its consignment's stamps" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "UNLOADED", at: null })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("Loaded waits for the Confirm, as the POD does: no goods leave on an order nobody confirmed (Test Council S10-15)", async () => {
    const { trip: t, c } = await ftl();
    await expect(portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Confirm the transport order first: Loaded can be stamped once the order is confirmed.",
    });
    expect(cOf(c.id).pickedUpAt ?? null).toBeNull();
  });

  it("an order changed after it was sent is neither confirmed nor loaded in the portal until the new one is out (Test Council S10-01)", async () => {
    const { trip: t, c } = await ftl();
    Object.assign(tripOf(t.id), { orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["load"] });
    expect(await portalOrderService.get(eva, t.id)).toMatchObject({ orderChanged: true, sentAt: "2026-10-14T08:00:00.000Z" });
    const confirm = { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
    await expect(portalOrderService.respond(eva, t.id, confirm)).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_HAULIER });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null })).rejects.toMatchObject({ message: ORDER_CHANGED_HAULIER });
    expect(cOf(c.id)).toMatchObject({ confirmedAt: null, pickedUpAt: null });
  });

  it("a haulier with a sanctions hit found after the send confirms and loads nothing in the portal (Test Council S10-Q1)", async () => {
    const hit = { parties: [{ id: HAULIER, companyName: "Bravo Trans", result: "match", screenedAt: new Date().toISOString() }] } as never;
    const open = await ftl();
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(
      portalOrderService.respond(eva, open.trip.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" }),
    ).rejects.toMatchObject({ message: ORDER_ON_HOLD_HAULIER });
    const confirmed = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(portalOrderService.stamp(eva, confirmed.trip.id, { kind: "LOADED", at: null })).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_ON_HOLD_HAULIER });
    expect(cOf(confirmed.c.id).pickedUpAt ?? null).toBeNull();
  });

  it("FTL: Delivered before the pick-up is refused by the consignment's rules; a time in the future too", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await expect(portalOrderService.delivered(eva, t.id, c.id, { at: null, receiverName: "" })).rejects.toMatchObject({ code: "failed_precondition", message: "Stamp the pick-up first" });
    await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    await expect(portalOrderService.delivered(eva, t.id, c.id, { at: "2026-10-16T10:00:00Z", receiverName: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    const order = await portalOrderService.delivered(eva, t.id, c.id, { at: null, receiverName: "Petr Brož" });
    expect(order.stops[1]!.deliveredAt).toBe("2026-10-15T10:00:00.000Z");
    expect(cOf(c.id)).toMatchObject({ deliveredBy: "Eva Malá (haulier), received by Petr Brož", status: "DELIVERED" });
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ actingUserId: SERVICE_USER, payload: { actualDeliveryDate: "2026-10-15" } })]);
    // The pick-up stop is no delivery stop.
    await expect(portalOrderService.delivered(eva, t.id, "00000000-0000-0000-0000-00000000ffff", { at: null, receiverName: "" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("Departed waits for the Confirm and for an order changed to be sent again; Arrived for the departure (mock-test run system-28)", async () => {
    const a = await ltl();
    gateIn(a.id);
    const { trip: t } = await run("DELIVERY_RUN", [a]);
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ code: "failed_precondition", message: CONFIRM_BEFORE_DEPARTED });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "ARRIVED", at: null })).rejects.toMatchObject({ message: "Stamp the departure first" });
    expect(tripOf(t.id).departedAt ?? null).toBeNull();
    Object.assign(tripOf(t.id), { confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED", orderChangedAt: new Date("2026-10-15T09:00:00Z"), orderChanges: ["delivery"] });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ message: ORDER_CHANGED_HAULIER });
    Object.assign(tripOf(t.id), { orderChangedAt: null, orderChanges: [] });
    const departed = await portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null });
    expect(departed.stamps.departed).toBe("2026-10-15T10:00:00.000Z");
  });

  it("pick-up run: Loaded picks up every consignment of the run; Departed, then Arrived", async () => {
    const a = await ltl();
    const b = await ltl();
    const { trip: t } = await run("PICKUP_RUN", [a, b], { confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "ARRIVED", at: null })).rejects.toMatchObject({ message: "Stamp the departure first" });
    const loaded = await portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null });
    expect(loaded.stamps.loaded).toBe("2026-10-15T10:00:00.000Z");
    expect([cOf(a.id).pickedUpBy, cOf(b.id).pickedUpBy]).toEqual(["Eva Malá (haulier)", "Eva Malá (haulier)"]);
    await portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null });
    const arrived = await portalOrderService.stamp(eva, t.id, { kind: "ARRIVED", at: null });
    expect(arrived.stamps).toMatchObject({ departed: "2026-10-15T10:00:00.000Z", arrived: "2026-10-15T10:00:00.000Z" });
    expect(tripOf(t.id)).toMatchObject({ departedBy: "Eva Malá (haulier)", arrivedBy: "Eva Malá (haulier)", status: "DONE" });
    expect(eventsOf("trip_stamp_set")[0]).toMatchObject({ byUserId: null, payload: expect.objectContaining({ facts: { source: "HAULIER" } }) });
    expect(await portalOrderService.list(eva, "open")).toHaveLength(0);
  });

  it("line haul: cannot depart before our warehouse's gate-in of its goods; Loaded is the warehouse's", async () => {
    const a = await ltl();
    const { trip: t } = await run("LINEHAUL", [a], { confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "LOADED", at: null })).rejects.toMatchObject({ message: "Loading at our warehouse is stamped by the warehouse" });
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(`gate-in of ${a.ref}`) });
    gateIn(a.id);
    await portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null });
    await portalOrderService.stamp(eva, t.id, { kind: "ARRIVED", at: null });
    expect(store.ltlLegs.find((l) => l.tripId === t.id)!.status).toBe("DONE");
    // A line haul's drop at the depot is no delivery: no Delivered, no POD.
    await expect(portalOrderService.delivered(eva, t.id, a.id, { at: null, receiverName: "" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("delivery run: cannot depart before the gate-in; per stop Delivered and POD; the last POD of the job sends it to Billing", async () => {
    const a = await ltl();
    const b = await ltl();
    const { trip: t } = await run("DELIVERY_RUN", [a, b]);
    await expect(portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null })).rejects.toMatchObject({ message: CONFIRM_BEFORE_DEPARTED });
    await expect(portalOrderService.delivered(eva, t.id, a.id, { at: null, receiverName: "" })).rejects.toMatchObject({ message: expect.stringContaining("no gate-in") });
    gateIn(a.id);
    gateIn(b.id);
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    await portalOrderService.stamp(eva, t.id, { kind: "DEPARTED", at: null });
    const order = await portalOrderService.delivered(eva, t.id, a.id, { at: null, receiverName: "" });
    expect(order.stops[0]!.deliveredAt).toBe("2026-10-15T10:00:00.000Z");
    expect(order.needsAction).toBe("Upload POD for 1 stop");
    await portalOrderService.pod(eva, t.id, a.id, { fileName: "a.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    expect(cOf(a.id)).toMatchObject({ podSource: "HAULIER" });
    expect(outboxOf("billing")).toHaveLength(0);
    // The second stop: the POD stamps the delivery it proves, then POD received.
    const done = await portalOrderService.pod(eva, t.id, b.id, { fileName: "b.jpg", fileBase64: PDF, receiverName: "Jana", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    expect(cOf(b.id)).toMatchObject({ deliveredBy: "Eva Malá (haulier), received by Jana", podReceivedBy: "Eva Malá (haulier), received by Jana" });
    expect(done.stops.every((s) => s.podUploaded)).toBe(true);
    // In, and waiting for our team's check: the last check sends the job to Billing.
    expect([cOf(a.id).status, cOf(b.id).status]).toEqual(["POD_RECEIVED", "POD_RECEIVED"]);
    expect(outboxOf("billing")).toHaveLength(0);
    await consignmentService.checkPod(checker, a.id, { condition: "CLEAN" });
    expect(outboxOf("billing")).toHaveLength(0);
    await consignmentService.checkPod(checker, b.id, { condition: "CLEAN" });
    expect([cOf(a.id).status, cOf(b.id).status]).toEqual(["READY_TO_BILL", "READY_TO_BILL"]);
    expect(outboxOf("billing")).toEqual([expect.objectContaining({ shipmentId: SHIPMENT, actingUserId: CHECKER })]);
  });

  it("partner delivery: Delivered and the POD per stop (acting as the portal user's creator); no Loaded / Departed, no transport order", async () => {
    const { c, leg } = await partner({ shipmentId: SHIPMENT2 });
    await expect(portalOrderService.stamp(eva, leg.id, { kind: "LOADED", at: null })).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(portalOrderService.transportOrder(eva, leg.id)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(portalOrderService.pod(eva, leg.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({ message: expect.stringContaining("no gate-in") });
    expect(store.documents).toHaveLength(0);
    gateIn(c.id);
    await expect(portalOrderService.pod(eva, leg.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T09:00:00Z", condition: "CLEAN" })).rejects.toMatchObject({
      message: "The goods have not left our warehouse yet: the delivery waits for their gate-out from our warehouse to the partner",
    });
    gateOut(c.id);
    const order = await portalOrderService.pod(eva, leg.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T09:00:00Z", condition: "CLEAN" });
    expect(order).toMatchObject({ status: "DONE", stops: [expect.objectContaining({ deliveredAt: "2026-10-15T09:00:00.000Z", podUploaded: true })] });
    expect(store.ltlLegs.find((l) => l.id === leg.id)!.status).toBe("DONE");
    expect(store.documents[0]).toMatchObject({ kind: "POD", source: "HAULIER", uploadedByUserId: null, uploadedBy: "Eva Malá (haulier)", haulierCondition: "CLEAN" });
    expect(outboxOf("billing")).toHaveLength(0);
    await consignmentService.checkPod(checker, c.id, { condition: "CLEAN" });
    expect(outboxOf("billing")).toEqual([expect.objectContaining({ shipmentId: SHIPMENT2, actingUserId: CHECKER })]);
  });

  it("FTL POD: only once the order is confirmed; a photo or PDF only; stamps the pick-up and delivery it proves, POD received, and Billing", async () => {
    const { trip: t, c } = await ftl();
    await expect(portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Confirm the transport order first: the POD can be uploaded once the order is confirmed.",
    });
    await portalOrderService.respond(eva, t.id, { action: "CONFIRM", reason: "", tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" });
    await expect(portalOrderService.pod(eva, t.id, c.id, { fileName: "x.html", fileBase64: HTML, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(store.documents).toHaveLength(0);
    await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    expect(cOf(c.id)).toMatchObject({ pickedUpBy: "Eva Malá (haulier)", deliveredBy: "Eva Malá (haulier)", podSource: "HAULIER", status: "POD_RECEIVED", podCheckedAt: null });
    expect(outboxOf("billing")).toHaveLength(0);
    await consignmentService.checkPod(checker, c.id, { condition: "CLEAN" });
    expect(cOf(c.id)).toMatchObject({ status: "READY_TO_BILL", podCondition: "CLEAN", podCheckedBy: "Jana Nováková" });
    expect(outboxOf("billing")).toEqual([expect.objectContaining({ actingUserId: CHECKER })]);
  });

  // As the link's POD: the job is locked after the POD's own lock and before the document and the
  // stamps are written, so two PODs of one job at the same moment take turns instead of deadlocking.
  it("locks the job's consignments before the document and the stamps are written", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    vi.clearAllMocks();
    await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    const locks = vi.mocked(consignmentRepository.forShipmentLocked).mock;
    expect(locks.calls[0]![2]).toBe(SHIPMENT);
    expect(locks.invocationCallOrder[0]!).toBeGreaterThan(vi.mocked(truckingDocumentRepository.lockPod).mock.invocationCallOrder[0]!);
    expect(locks.invocationCallOrder[0]!).toBeLessThan(vi.mocked(truckingDocumentRepository.insert).mock.invocationCallOrder[0]!);
    expect(locks.invocationCallOrder[0]!).toBeLessThan(vi.mocked(consignmentRepository.update).mock.invocationCallOrder[0]!);
  });

  it("one POD per stop: a second is refused before anything is stored", async () => {
    const { trip: t, c } = await ftl({ confirmedAt: new Date("2026-10-14T09:00:00Z"), status: "CONFIRMED" });
    await portalOrderService.pod(eva, t.id, c.id, { fileName: "pod.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" });
    vi.mocked(truckingDocumentBucket.upload).mockClear();
    await expect(portalOrderService.pod(eva, t.id, c.id, { fileName: "pod2.pdf", fileBase64: PDF, receiverName: "", deliveredAt: "2026-10-15T08:30:00Z", condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("A POD for this stop is already uploaded"),
    });
    expect(truckingDocumentBucket.upload).not.toHaveBeenCalled();
    expect(store.documents).toHaveLength(1);
  });

  it("the history shows an agreed price changed after the order went out, never the reason", async () => {
    const { trip: t } = await ftl();
    store.events.push({
      kind: "trip_repriced",
      tripId: t.id,
      at: new Date("2026-10-14T12:00:00Z"),
      id: "e9",
      payload: { changes: {}, reason: "secret deal", summary: "priced by a manager: secret deal", facts: { afterOrder: true, priceBefore: { total: 9000, currency: "CZK" }, priceAfter: { total: 9500, currency: "CZK" } } },
    } as never);
    const { history } = await portalOrderService.get(eva, t.id);
    expect(history.map((h) => h.text)).toContain("Agreed price changed: 9000.00 CZK → 9500.00 CZK");
    expect(JSON.stringify(history)).not.toContain("secret");
  });
});

describe("the transport order PDF", () => {
  it("is regenerated without a PIN - it says the dispatcher gives it - and the download is logged", async () => {
    const { trip: t } = await ftl();
    const file = await portalOrderService.transportOrder(eva, t.id);
    expect(file).toMatchObject({ fileName: `${t.ref}.pdf`, contentType: "application/pdf" });
    const doc = vi.mocked(buildTransportOrderPdf).mock.calls[0]![0];
    expect(doc).toMatchObject({ pickupPin: null, pinAsGiven: true, podLink: null, language: "both" });
    expect(doc.terms.join(" ")).not.toContain("PIN");
    expect(eventsOf("transport_order_printed")[0]).toMatchObject({
      byUserId: null,
      byName: "Eva Malá (haulier)",
      payload: expect.objectContaining({ summary: `Transport order ${t.ref} downloaded in the haulier portal`, facts: expect.objectContaining({ pinPrinted: false, via: "PORTAL" }) }),
    });
    expect(tripOf(t.id).pinPrinted).toBe(true);
    // The internal calls go as the portal user's creator with the least role.
    expect(customers.customerGet).toHaveBeenCalledWith({ id: HAULIER }, { authData: { userID: SERVICE_USER, companyID: COMPANY, role: "user" } });
  });

  it("an LTL run's order too", async () => {
    const { trip: t } = await run("DELIVERY_RUN", [await ltl()]);
    await portalOrderService.transportOrder(eva, t.id);
    expect(vi.mocked(buildLtlTransportOrderPdf).mock.calls[0]![0]).toMatchObject({ pickupPin: null, pinAsGiven: true });
  });

  describe("a run's order as it was sent, when its copy was filed (OR30-1224)", () => {
    const filed = { id: "c1", at: "2026-10-14T08:00:00Z", by: "Jana", fileName: "x.pdf", storageKey: "transport-orders/x.pdf", sha256: "", sizeBytes: 4, pinNoted: true, ourCompany: { ...EMPTY_PARTY, name: "SSL Forwarding s.r.o." } };
    /** Files a copy that lists the run as it is now, its depot (if any) as read then. */
    const file = async (tripId: string, depot?: { street: string; postcode: string; city: string }) => {
      const t = tripOf(tripId);
      const onRun = await legRepository.forTrips(COMPANY, [tripId]);
      const legs = t.stopOrder.map((id) => onRun.find((l) => l.id === id)!);
      t.orderCopies = [{ ...filed, ...orderSays(t, legs.map((leg) => ({ leg, depot, consignment: cOf(leg.consignmentId) })), 0) }];
      vi.mocked(truckingDocumentBucket.download).mockResolvedValue(Buffer.from("%PDF as sent"));
    };
    const download = async (tripId: string) => Buffer.from((await portalOrderService.transportOrder(eva, tripId)).fileBase64, "base64").toString();
    const printed = () => vi.mocked(buildLtlTransportOrderPdf).mock.calls.at(-1)![0].stops.map((s) => s.consignmentRef);
    afterEach(() => {
      vi.mocked(truckingDocumentBucket.download).mockReset();
    });

    it("while the run is as it was", async () => {
      const { trip: t } = await run("DELIVERY_RUN", [await ltl(), await ltl()]);
      await file(t.id);
      expect(await download(t.id)).toBe("%PDF as sent");
      expect(buildLtlTransportOrderPdf).not.toHaveBeenCalled();
    });

    it("not once its legs changed after the send: the PDF lists what the page lists", async () => {
      const [a, b] = [await ltl(), await ltl()];
      const { trip: t, legs } = await run("DELIVERY_RUN", [a], { buy: { source: "MANUAL", total: 9000, totalCzk: 9000, currency: "CZK" } as never, buyCzk: 9000 });
      await file(t.id);
      const [next] = await legRepository.insertMany(TX as never, [
        { companyId: COMPANY, consignmentId: b.id, seq: 3, kind: "DELIVERY", status: "OPEN", fromText: "x", toText: "y", fromPostcode: "25001", toPostcode: "60200" },
      ]);
      await ltlService.assignLegs({ userID: USER, companyID: COMPANY, role: "manager" }, t.id, { version: tripOf(t.id).version, add: [next!.id], remove: [legs[0]!.id], stopOrder: null });
      expect(await download(t.id)).toBe("%PDF");
      expect(printed()).toEqual([b.ref]);
      expect((await portalOrderService.get(eva, t.id)).stops.map((s) => s.consignmentRef)).toEqual([b.ref]);
    });

    it("nor once its stops go in another order, or a stop reads otherwise", async () => {
      const [a, b] = [await ltl(), await ltl()];
      const { trip: t, legs } = await run("DELIVERY_RUN", [a, b]);
      await file(t.id);
      tripOf(t.id).stopOrder = [legs[1]!.id, legs[0]!.id];
      expect(await download(t.id)).toBe("%PDF");
      expect(printed()).toEqual([b.ref, a.ref]);
      await file(t.id);
      cOf(a.id).delivery = { ...cOf(a.id).delivery, contactName: "Someone Else" };
      expect(await download(t.id)).toBe("%PDF");
    });

    it("nor once its price changed: the page shows the new one", async () => {
      const buy = { source: "MANUAL", total: 2000, totalCzk: 2000, currency: "CZK" };
      const { trip: t } = await run("DELIVERY_RUN", [await ltl()], { buy: buy as never, buyCzk: 2000 });
      await file(t.id);
      expect(await download(t.id)).toBe("%PDF as sent");
      tripOf(t.id).buy = { ...buy, total: 4100 } as never;
      expect(await download(t.id)).toBe("%PDF");
    });

    it("nor once its truck or driver changed: the page shows the new one", async () => {
      const { trip: t } = await run("DELIVERY_RUN", [await ltl()]);
      await file(t.id);
      tripOf(t.id).tractorPlate = "9ZZ9999";
      expect(await download(t.id)).toBe("%PDF");
      expect(vi.mocked(buildLtlTransportOrderPdf).mock.calls.at(-1)![0].plates).toContain("9ZZ9999");
    });

    it("nor once the partner's depot has another address - but one that can't be read now changes nothing", async () => {
      const depot = { street: "Depotní 7", postcode: "60200", city: "Brno" };
      const siteId = "00000000-0000-0000-0000-0000000000e7";
      const { trip: t, legs } = await run("LINEHAUL", [await ltl({ lastMile: "PARTNER", partnerHaulierCustomerId: HAULIER2 })]);
      store.ltlLegs.find((l) => l.id === legs[0]!.id)!.depotSiteId = siteId;
      const siteNow = (site: typeof depot) => vi.mocked(customers.customerSiteList).mockResolvedValueOnce({ data: [{ id: siteId, ...site }] } as never);
      await file(t.id, depot);
      siteNow(depot);
      expect(await download(t.id)).toBe("%PDF as sent");
      vi.mocked(customers.customerSiteList).mockRejectedValueOnce(new Error("customers unavailable"));
      expect(await download(t.id)).toBe("%PDF as sent");
      siteNow({ ...depot, street: "Nová 12" });
      expect(await download(t.id)).toBe("%PDF");
      expect(vi.mocked(buildLtlTransportOrderPdf).mock.calls.at(-1)![0].stops[0]).toMatchObject({ street: "Nová 12" });
      // Sent while the depot could not be read, so without its street: made again once it can.
      await file(t.id);
      siteNow(depot);
      expect(await download(t.id)).toBe("%PDF");
    });

    it("nor one filed before a copy said which legs it lists", async () => {
      const { trip: t } = await run("DELIVERY_RUN", [await ltl()]);
      await file(t.id);
      tripOf(t.id).orderCopies = [filed];
      expect(await download(t.id)).toBe("%PDF");
    });
  });

  it("the PIN-less PDF really builds", async () => {
    const { buildTransportOrderPdf: real } = await vi.importActual<typeof import("../lib/transportOrderPdf")>("../lib/transportOrderPdf");
    const { trip: t } = await ftl();
    await portalOrderService.transportOrder(eva, t.id);
    const doc = vi.mocked(buildTransportOrderPdf).mock.calls[0]![0];
    const bytes = await real(doc);
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
});

/** A pick-up stop named `name` (for a second consignment of a run). */
function cOfStop(name: string): TruckingConsignmentRecord["pickup"] {
  return { ...stop({ name }), postcode: "11000", id: "s3", kind: "PICKUP", actualArrival: null, actualDeparture: null };
}
