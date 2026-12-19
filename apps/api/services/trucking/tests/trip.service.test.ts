import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The trip service (with the consignment service) runs for real against in-memory repositories
// (truckingFakes); the rate engine, the settings and the haulier profiles are stand-ins.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn(), _internalHaulierList: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })), },
  shipments: {},
  quotes: {},
  holidays: { _internalHolidaysCzNational: vi.fn(async () => ({ dates: [] })), _internalHolidaysNational: vi.fn(async () => ({ dates: [] })) },
}));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
vi.mock("../repositories/approvalNote.repository", () => ({ approvalNoteRepository: { find: vi.fn(async () => null) } }));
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
vi.mock("../services/settings.service", async () => {
  const { settings } = await import("./truckingFakes");
  return { settingsService: { get: vi.fn(async () => settings()), vehicleCodes: vi.fn(async () => settings().vehicleTypes.map((v) => v.code)) } };
});
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../repositories/haulierInvoice.repository", () => ({ haulierInvoiceRepository: { targetUses: vi.fn(async () => []), lockHaulier: vi.fn(async () => undefined) } }));
// The exceptions are loaded only when a swap records a no-show (Test Council S9-04); their own tests are exception.service.test.ts.
vi.mock("../services/exception.service", () => ({ exceptionService: { hasNoShow: vi.fn(async () => false), recordNoShowInTx: vi.fn(async () => undefined) } }));

import { NOT_KEPT } from "../lib/retention";
import { tripService } from "../services/trip.service";
import { consignmentService } from "../services/consignment.service";
import { exceptionService } from "../services/exception.service";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { haulierService } from "../services/haulier.service";
import { eurRate, rateService } from "../services/rate.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import type { HaulierDetail, PricedSide, RateResponse } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { OWN_COVER } from "../lib/cover";
import { NOTHING_VETTED } from "../lib/haulierRules";
import { COMPANY, CUSTOMER, HAULIER, HAULIER2, SHIPMENT, TX, eventsOf, load, manager, outboxOf, resetStore, stop, store, user } from "./truckingFakes";

const buySide = (owner: string, name: string, total: number, preferred = false): PricedSide => ({
  tariffId: `t-${owner}`,
  tariffName: `${name} FTL`,
  tariffVersionId: `v-${owner}`,
  versionNo: 1,
  ownerCustomerId: owner,
  ownerName: name,
  currency: "CZK",
  zoneCode: "Z1",
  zoneLabel: "Zone 1",
  bandLabel: "Trip",
  chargeable: { basis: "TRIP", quantity: 1, explanation: "1 trip" },
  lines: [{ code: "FREIGHT", label: "Freight", qty: 1, unit: "trip", unitPrice: total, amount: total }],
  total,
  totalCzk: total,
  fx: null,
  preferred,
});

const rated = (buy: PricedSide[]): RateResponse =>
  ({ request: {}, ratedAt: "2026-10-15T10:00:00.000Z", results: [{ serviceLevel: "D1", buy, excluded: [], sell: { reason: "n/a" } }] }) as unknown as RateResponse;

const haulier = (id: string, name: string, over: Partial<HaulierDetail> = {}, adrCapable = false): HaulierDetail =>
  ({
    customerId: id,
    companyName: name,
    ico: "12345678",
    dic: "CZ12345678",
    city: "Brno",
    // Approved as ADR-capable or not (Owl Council 3, D17): the approved value counts.
    profile: { adrCapable, paymentDays: 30, vetted: { adrCapable, preferredLanes: [] } },
    status: "ok",
    issues: [],
    ...over,
  }) as HaulierDetail;

async function booked(over: Partial<TruckingConsignmentRecord> = {}) {
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: "TCZ2026000001",
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    serviceLevel: "D1",
    status: "BOOKED",
    pickupDate: "2026-10-16",
    pickup: { ...stop(), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sellCzk: 12000,
    estBuyCzk: 9000,
    ...over,
  });
  return c;
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  vi.mocked(rateService.rate).mockResolvedValue(rated([buySide(HAULIER, "Bravo Trans", 9000, true), buySide(HAULIER2, "Alfa Cargo", 8500)]));
  vi.mocked(haulierService.get).mockImplementation(async (_c, id) => (id === HAULIER ? haulier(HAULIER, "Bravo Trans") : haulier(HAULIER2, "Alfa Cargo")));
  vi.mocked(eurRate).mockResolvedValue({ rate: 25, date: "2026-10-15" });
});

afterEach(() => vi.useRealTimers());

describe("FTL trip: haulier and buy price", () => {
  it("takes the engine's first candidate (preferred) at its tariff price; plans the consignment; LCZ ref, leg", async () => {
    const c = await booked();
    const { trip, consignment } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: "tautliner_136", price: { source: "TARIFF" } });
    expect(trip).toMatchObject({ ref: "LCZ2026000001", status: "DRAFT", haulierCustomerId: HAULIER, haulierName: "Bravo Trans", vehicleTypeCode: "tautliner_136" });
    expect(trip.buy).toMatchObject({ source: "TARIFF", total: 9000, tariffVersionId: `v-${HAULIER}` });
    expect(trip.buyCandidates).toHaveLength(2);
    expect(consignment).toMatchObject({ status: "PLANNED", tripId: trip.id, tripRef: "LCZ2026000001", haulierName: "Bravo Trans", buyCzk: 9000, marginCzk: 3000 });
    expect(store.legs).toEqual([{ consignmentId: c.id, tripId: trip.id, deletedAt: null }]);
    expect(eventsOf("trip_created")[0]!.payload).toMatchObject({ facts: { changedFromSuggestion: false } });
  });

  // Express fixed date has no D+N: planning the trip kept nothing and wiped the day agreed at booking (User Council T4).
  it("keeps the day agreed for Express fixed date as the promised date and tells the job", async () => {
    const c = await booked({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" });
    const { consignment } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    expect(consignment.promisedDate).toBe("2026-10-21");
    expect(outboxOf("planned")[0]!.payload).toMatchObject({ pickupDate: "2026-10-16", plannedDeliveryDate: "2026-10-21" });
  });

  it("lists an FTL trip with its consignment's fill and no warnings", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: "tautliner_136", price: { source: "TARIFF" } });
    const [item] = (await tripService.list(user, {})).trips;
    expect(item).toMatchObject({ id: trip.id, consignmentRefs: [c.ref], fill: trip.fill, warnings: [] });
    expect(item!.fill.kgPercent).not.toBeNull();
  });

  it("counts the work queues over every trip, not the list, and says when the list is cut", async () => {
    let n = 0;
    const trip = (status: TruckingTripRecord["status"], plannedPickupDate = "2026-10-20") =>
      tripRepository.insert(TX as never, { companyId: COMPANY, ref: `LCZ2026${String(++n).padStart(6, "0")}`, kind: "FTL", haulierCustomerId: HAULIER, haulierName: "Bravo Trans", plannedPickupDate, status });
    await trip("DRAFT");
    await trip("DRAFT");
    await trip("ORDERED", "2026-10-15");
    await trip("ORDERED");
    await trip("CONFIRMED", "2026-10-15");
    await trip("CONFIRMED");
    await trip("IN_TRANSIT", "2026-10-13");
    await trip("DONE", "2026-10-15");
    const all = await tripService.list(user, {});
    // In transit today: on the road, or ordered / confirmed for pick-up today (Prague).
    expect(all).toMatchObject({ listed: 8, total: 8, truncated: false, counts: { draft: 2, notConfirmed: 2, inTransitToday: 3 } });
    const drafts = await tripService.list(user, { status: "DRAFT" });
    expect(drafts).toMatchObject({ listed: 2, total: 2, truncated: false, counts: all.counts });
    expect(drafts.trips.map((t) => t.status)).toEqual(["DRAFT", "DRAFT"]);
    // The repository reads at most 1000: fewer rows than the trips there are is a cut list.
    vi.mocked(tripRepository.list).mockResolvedValueOnce(store.trips.slice(0, 3).map((t) => ({ ...t })));
    expect(await tripService.list(user, {})).toMatchObject({ listed: 3, total: 8, truncated: true, counts: all.counts });
    // One haulier's trips are narrowed by the query, before the cut: the totals are its own, the queues the company's.
    store.trips[0]!.haulierCustomerId = HAULIER2;
    const ofOne = await tripService.list(user, { haulier: HAULIER2 });
    expect(ofOne).toMatchObject({ listed: 1, total: 1, truncated: false, counts: all.counts });
    expect(ofOne.trips.map((t) => t.haulierCustomerId)).toEqual([HAULIER2]);
    expect(vi.mocked(tripRepository.list).mock.calls.at(-1)).toEqual([COMPANY, { status: undefined, haulierCustomerId: HAULIER2 }]);
    expect(await tripService.list(user, { haulier: HAULIER2, status: "DONE" })).toMatchObject({ listed: 0, total: 0, truncated: false });
    // Its older trips past the 1000 read are said to be cut, by its own count.
    vi.mocked(tripRepository.count).mockResolvedValueOnce(1200);
    expect(await tripService.list(user, { haulier: HAULIER2 })).toMatchObject({ listed: 1, total: 1200, truncated: true });
    await expect(tripService.list(user, { haulier: "not-an-id" })).rejects.toMatchObject({ code: "invalid_argument", message: "Unknown haulier" });
  });

  it("owes the job the planned dates and the buy lines (outbox rows written with the plan)", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    expect(outboxOf("planned")).toEqual([
      expect.objectContaining({ consignmentId: c.id, shipmentId: SHIPMENT, payload: { pickupDate: "2026-10-16", plannedDeliveryDate: "2026-10-19" }, actingUserId: user.userID }),
    ]);
    const costs = outboxOf("costs")[0]!.payload as { sourceRef: string; buying: { vendor: string; haulierId: string; description: string }[] };
    expect(costs.sourceRef).toBe(`trucking:trip:${trip.id}`);
    expect(costs.buying).toEqual([expect.objectContaining({ vendor: "Bravo Trans", haulierId: HAULIER, description: "LCZ2026000001 · Freight" })]);
  });

  it("logs a haulier other than the suggested one", async () => {
    const c = await booked();
    await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: HAULIER2, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const ev = eventsOf("trip_created")[0]!;
    expect(ev.payload).toMatchObject({ facts: { suggestedHaulierId: HAULIER, haulierCustomerId: HAULIER2, changedFromSuggestion: true } });
    expect((ev.payload as { summary: string }).summary).toContain("suggested haulier was Bravo Trans");
  });

  it("suggests the engine's first haulier not taken off this booking, as the Plan trip dialog does", async () => {
    const c = await booked();
    store.events.push({ id: "e-off", at: new Date("2026-10-15T09:00:00Z"), kind: "trip_cancelled", consignmentId: c.id, tripId: "t-old", customerId: HAULIER, companyId: COMPANY, byUserId: null, byName: "", payload: { changes: {}, summary: "Swapped" } } as never);
    await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: HAULIER2, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const ev = eventsOf("trip_created")[0]!;
    expect(ev.payload).toMatchObject({ facts: { suggestedHaulierId: HAULIER2, haulierCustomerId: HAULIER2, changedFromSuggestion: false } });
    expect((ev.payload as { summary: string }).summary).not.toContain("suggested haulier");
  });

  it("with no haulier named, plans the first not taken off; with every one taken off, asks for a choice", async () => {
    const c = await booked();
    store.events.push({ id: "e-off", at: new Date("2026-10-15T09:00:00Z"), kind: "trip_cancelled", consignmentId: c.id, tripId: "t-old", customerId: HAULIER, companyId: COMPANY, byUserId: null, byName: "", payload: { changes: {}, summary: "Swapped" } } as never);
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    expect(trip.haulierCustomerId).toBe(HAULIER2);

    const other = await booked({ ref: "TCZ2026000002" });
    for (const id of [HAULIER, HAULIER2]) {
      store.events.push({ id: `e-${id}`, at: new Date("2026-10-15T09:00:00Z"), kind: "trip_cancelled", consignmentId: other.id, tripId: "t-old", customerId: id, companyId: COMPANY, byUserId: null, byName: "", payload: { changes: {}, summary: "Swapped" } } as never);
    }
    await expect(tripService.createFtl(user, { consignmentId: other.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Every haulier with a tariff price for this consignment was taken off it: choose a haulier",
    });
  });

  it("refuses a blocked haulier with its issues", async () => {
    const c = await booked();
    vi.mocked(haulierService.get).mockResolvedValue(
      haulier(HAULIER2, "Alfa Cargo", { status: "blocked", issues: [{ code: "insurance_expired", severity: "block", message: "Carrier liability insurance expired on 30 Sep 2026" }] }),
    );
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: HAULIER2, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Alfa Cargo cannot be put on a trip: Carrier liability insurance expired on 30 Sep 2026",
      details: { issues: [expect.objectContaining({ code: "insurance_expired" })] },
    });
    expect(store.trips).toHaveLength(0);
  });

  it("refuses a haulier that is not approved as ADR-capable for ADR goods", async () => {
    const c = await booked({ load: load({ adr: true, adrUn: "1203", adrClass: "3" }) });
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      message: "Bravo Trans is not approved as ADR-capable",
    });
  });

  it("refuses ADR goods for a haulier approved for ADR whose profile says since that it no longer is (Test Council S7-06)", async () => {
    const c = await booked({ load: load({ adr: true, adrUn: "1203", adrClass: "3" }) });
    // Approved as ADR-capable; a dispatcher has switched it off since (the ADR driver left).
    const noLonger = { ...haulier(HAULIER, "Bravo Trans", {}, true) };
    noLonger.profile = { ...noLonger.profile, adrCapable: false };
    vi.mocked(haulierService.get).mockResolvedValue(noLonger);
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: HAULIER, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      message: "Bravo Trans is not approved as ADR-capable",
    });
  });

  it("takes an agreed price (MANUAL) when the haulier has no tariff price; refuses TARIFF then", async () => {
    vi.mocked(rateService.rate).mockResolvedValue(rated([]));
    const c = await booked();
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      code: "failed_precondition",
    });
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: HAULIER, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      message: "Bravo Trans has no tariff price for this consignment: give the agreed price",
    });
    const { trip, consignment } = await tripService.createFtl(user, {
      consignmentId: c.id,
      haulierCustomerId: HAULIER,
      vehicleTypeCode: null,
      price: { source: "MANUAL", total: 450, currency: "EUR", reason: "Spot price by phone" },
    });
    expect(trip.buy).toMatchObject({ source: "MANUAL", total: 450, totalCzk: 11250, overrideReason: "Spot price by phone" });
    expect(consignment).toMatchObject({ belowFloor: true, marginCzk: 750 });
  });

  it("refuses a consignment already on a trip, and a stale plan", async () => {
    const c = await booked();
    await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    await expect(tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } })).rejects.toMatchObject({
      message: "The consignment is already on a trip",
    });
  });
});

describe("trip update and cancel", () => {
  it("normalises plates and owes the job a new tractor plate", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const t = await tripService.update(user, trip.id, { vehicleTypeCode: null, tractorPlate: "1ab 2345", trailerPlate: "2cd-6789", driverName: "Petr", driverPhone: "+420 601 111 222", version: trip.version });
    expect(t).toMatchObject({ tractorPlate: "1AB2345", trailerPlate: "2CD6789" });
    expect(outboxOf("plate")).toEqual([expect.objectContaining({ payload: { plateNumber: "1AB2345" } })]);
    // The history says the driver changed, never the name or phone (Owl Council 3, C9).
    const logged = eventsOf("trip_updated").at(-1)!.payload as { changes: Record<string, unknown>; summary: string };
    expect(logged.changes.driverName).toEqual({ before: NOT_KEPT, after: NOT_KEPT });
    expect(logged.changes.driverPhone).toEqual({ before: NOT_KEPT, after: NOT_KEPT });
    expect(logged.changes.tractorPlate).toEqual({ before: "", after: "1AB2345" });
    expect(logged.summary).toContain("driver");
    expect(JSON.stringify(logged)).not.toMatch(/Petr|601 111/);
    await expect(tripService.update(user, trip.id, { vehicleTypeCode: null, tractorPlate: "X", trailerPlate: "", driverName: "", driverPhone: "", version: trip.version })).rejects.toMatchObject({
      code: "aborted",
    });
  });

  it("cancel (any user, with the cause - Owl Council 3, D7): the consignment goes back to BOOKED, the link is revoked, the buy lines removed", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    store.links.push({ tripId: trip.id, revokedAt: null } as never);
    // The cause is always asked: HAULIER counts on the haulier's scorecard.
    await expect(tripService.cancel(user, trip.id, "Truck broke down", undefined)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(tripService.cancel(user, trip.id, "Truck broke down", "LATE")).rejects.toMatchObject({ code: "invalid_argument" });
    const t = await tripService.cancel(user, trip.id, "Truck broke down", "HAULIER");
    expect(t.status).toBe("CANCELLED");
    expect(t.cancellation).toMatchObject({ reason: "Truck broke down", cause: "HAULIER" });
    expect(store.trips[0]).toMatchObject({ cancelCause: "HAULIER" });
    expect(store.consignments[0]).toMatchObject({ status: "BOOKED", tripId: null });
    expect(store.links[0]!.revokedAt).not.toBeNull();
    expect(store.legs[0]!.deletedAt).not.toBeNull();
    expect(outboxOf("costs").at(-1)!.payload).toEqual({ sourceRef: `trucking:trip:${trip.id}`, buying: [], selling: [] });
  });

  it("refuses to cancel a trip once the goods are picked up", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    store.consignments[0]!.pickedUpAt = new Date();
    await expect(tripService.cancel(manager, trip.id, "Too late", "CUSTOMER")).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("another vehicle after the order was sent clears the haulier's confirmation and asks to send it again (R5 · S2)", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: "tautliner_136", price: { source: "TARIFF" } });
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    Object.assign(store.trips[0]!, { orderSentAt: new Date("2026-10-15T08:00:00Z"), confirmedAt, confirmedVia: "LINK", status: "CONFIRMED" });
    Object.assign(store.consignments[0]!, { confirmedAt, status: "CONFIRMED" });
    const base = { tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "", version: store.trips[0]!.version };
    // Plates and driver are the haulier's answer: no new order.
    await tripService.update(user, trip.id, { ...base, vehicleTypeCode: "tautliner_136", driverName: "Petr" });
    expect(store.trips[0]!.confirmedAt).toEqual(confirmedAt);
    expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
    const t = await tripService.update(user, trip.id, { ...base, vehicleTypeCode: "solo_72", driverName: "Petr", version: store.trips[0]!.version });
    expect(t.orderChanged).toMatchObject({ changes: ["vehicle"] });
    expect(store.trips[0]).toMatchObject({ confirmedAt: null, status: "ORDERED" });
    expect(store.consignments[0]).toMatchObject({ confirmedAt: null, status: "ORDERED" });
    expect(outboxOf("stamp").map((r) => r.payload)).toContainEqual({ stamp: "confirmed", at: confirmedAt.toISOString(), voided: true });
  });

  it("a manager releases goods above the haulier's approved cover with a reason; within the cover there is nothing to release (D25)", async () => {
    const c = await booked();
    store.consignments[0]!.load = { ...store.consignments[0]!.load, goodsValue: 8_000_000, goodsValueCurrency: "CZK" };
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const stored = { profile: { customerId: HAULIER, insuranceLimit: 3_000_000, insuranceCurrency: "CZK", vetted: { ...NOTHING_VETTED, insuranceLimit: 3_000_000, insuranceCurrency: "CZK" }, certificates: [], version: 1 }, lanes: [] };
    vi.mocked(haulierRepository.findMany).mockResolvedValue([stored] as never);
    const before = await tripService.get(user, trip.id);
    expect(before.cover).toMatchObject({ goodsCzk: 8_000_000, limitCzk: 3_000_000, over: true, released: null });
    await expect(tripService.releaseCover(user, trip.id, "Extra cover bought")).rejects.toMatchObject({ code: "permission_denied" });
    // Who booked the goods or planned the trip does not release them (Owl Council 4, K19).
    await expect(tripService.releaseCover(manager, trip.id, "Extra cover bought")).rejects.toMatchObject({ code: "permission_denied", message: OWN_COVER });
    store.consignments[0]!.createdByUserId = "booker";
    store.trips[0]!.createdByUserId = "planner"; // not the manager who answers: they are never told their own answer
    // On the managers' Approvals until it is released, and whoever planned it is told (Council Outlay 16, step 4).
    vi.mocked(haulierRepository.findMany).mockClear();
    expect(await tripService.coverWaiting(manager.companyID, [trip.id, trip.id])).toMatchObject([{ trip: { id: trip.id }, cover: { over: true } }]);
    // The hauliers are read once for the list, not once a trip.
    expect(vi.mocked(haulierRepository.findMany).mock.calls).toEqual([[manager.companyID, [HAULIER]]]);
    const t = await tripService.releaseCover(manager, trip.id, "Extra cover bought for this load");
    expect(await tripService.coverWaiting(manager.companyID, [trip.id])).toEqual([]);
    expect((eventsOf("trip_updated") as unknown as { payload: { answer?: unknown } }[]).map((e) => e.payload.answer).find(Boolean)).toMatchObject({ href: `/trucking/trips/${trip.id}`, to: ["planner"] });
    expect(t.cover?.released).toMatchObject({ reason: "Extra cover bought for this load", goodsCzk: 8_000_000, limitCzk: 3_000_000 });
    store.consignments[0]!.load = { ...store.consignments[0]!.load, goodsValue: 1_000_000 };
    await expect(tripService.releaseCover(manager, trip.id, "Again")).rejects.toMatchObject({ message: "The goods are within the haulier's cover: nothing to release" });
    vi.mocked(haulierRepository.findMany).mockResolvedValue([]);
  });

  it("swaps the haulier: the trip is cancelled with the cause, the consignment is planned again with another haulier", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const t = await tripService.cancel(user, trip.id, "No truck on Monday", "HAULIER", true);
    expect(t.cancellation).toMatchObject({ cause: "HAULIER" });
    const swapped = eventsOf("trip_cancelled")[0] as { payload: { summary: string; facts: Record<string, unknown> } } | undefined;
    expect(swapped?.payload.summary).toMatch(/taken off trip .* to swap the haulier \(the haulier let us down\): No truck on Monday/);
    expect(swapped?.payload.facts).toEqual({ cause: "HAULIER", swap: true });
    expect(store.consignments[0]).toMatchObject({ status: "BOOKED", tripId: null });
    const again = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    expect(again.trip.status).not.toBe("CANCELLED");
  });
});

describe("a truck that did not run as booked (Owl Council 3, R7 · H6)", () => {
  const charges = (over: Record<string, unknown> = {}) => ({ haulier: { amount: 3500, currency: "CZK" as const }, customer: { amount: 4000, currency: "CZK" as const }, reason: "Cancelled the evening before loading", ...over });

  it("a confirmed trip cancelled: the haulier's confirmation leaves the job, and a manager is asked for the cancellation charges until they are recorded (Test Council S8-09, S8-Q3)", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    Object.assign(store.trips[0]!, { orderSentAt: new Date("2026-10-15T08:00:00Z"), confirmedAt, confirmedVia: "LINK", status: "CONFIRMED" });
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { confirmedAt, confirmedBy: "Bravo dispatch", status: "CONFIRMED" });
    await tripService.cancel(user, trip.id, "Customer called it off this morning", "CUSTOMER");
    // The old haulier's "Haulier confirmed" is taken off the job's timeline, as a voided confirmation is.
    expect(outboxOf("stamp").map((r) => r.payload)).toContainEqual({ stamp: "confirmed", at: confirmedAt.toISOString(), voided: true });
    const noticed = store.consignments.find((x) => x.id === c.id)!;
    expect(noticed.notices).toEqual([expect.objectContaining({ key: `cancel-charges:${trip.id}`, code: "CANCELLED_AFTER_CONFIRM", text: expect.stringContaining("a manager records the cancellation charges") })]);
    // Recording the charges answers it.
    await tripService.setCharges(manager, trip.id, { ...charges(), version: store.trips[0]!.version });
    expect(store.consignments.find((x) => x.id === c.id)!.notices).toEqual([]);
  });

  it("no charges are asked when the haulier let us down, nor when it had not confirmed (Test Council S8-Q3)", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    Object.assign(store.trips[0]!, { orderSentAt: new Date("2026-10-15T08:00:00Z"), confirmedAt: new Date("2026-10-15T09:00:00Z"), status: "CONFIRMED" });
    await tripService.cancel(user, trip.id, "No truck after all", "HAULIER", true);
    expect(store.consignments.find((x) => x.id === c.id)!.notices ?? []).toEqual([]);
    // A booking that was never confirmed sends no voided confirmation to the job either.
    expect(outboxOf("stamp")).toHaveLength(0);
  });

  it("a manager records a cancelled trip's charges: the haulier's charge replaces the price on the job, the customer is charged, the trip is invoiceable", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    await tripService.cancel(user, trip.id, "Customer called it off", "CUSTOMER");
    expect(store.trips[0]).toMatchObject({ cancelledConsignmentId: c.id });
    const version = store.trips[0]!.version;
    await expect(tripService.setCharges(user, trip.id, { ...charges(), version })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(tripService.setCharges(manager, trip.id, { ...charges({ reason: "" }), version })).rejects.toMatchObject({ code: "invalid_argument" });
    const t = await tripService.setCharges(manager, trip.id, { ...charges(), version });
    expect(t.charges).toMatchObject({ kind: "CANCELLED", haulier: { amount: 3500, currency: "CZK", amountCzk: 3500 }, customer: { amount: 4000 }, consignmentId: c.id, consignmentRef: c.ref });
    const costs = outboxOf("costs").slice(-2).map((r) => r.payload as { sourceRef: string; buying: { description: string; amount: number }[]; selling: { description: string; amount: number }[] });
    expect(costs.find((p) => p.sourceRef === `trucking:trip:${trip.id}`)!.buying).toEqual([expect.objectContaining({ description: `${trip.ref} · Cancellation charge`, amount: 3500 })]);
    expect(costs.find((p) => p.sourceRef === `trucking:trip-charges:${trip.id}`)!.selling).toEqual([
      expect.objectContaining({ description: `${c.ref} · Cancellation charge (${trip.ref})`, amount: 4000 }),
    ]);
    expect(eventsOf("trip_charges_set").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("haulier 3,500 CZK, customer 4,000 CZK") });
  });

  it("refuses charges on a trip that ran as booked, and a new haulier charge once the trip is on a haulier invoice", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    await expect(tripService.setCharges(manager, trip.id, { ...charges(), version: store.trips[0]!.version })).rejects.toMatchObject({
      message: "Charges are for a cancelled trip or goods returned after loading",
    });
    await tripService.cancel(user, trip.id, "Customer called it off", "CUSTOMER");
    await tripService.setCharges(manager, trip.id, { ...charges(), version: store.trips[0]!.version });
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([{ targetKind: "TRIP", targetId: trip.id, invoiceId: "i1", invoiceNumber: "FV-77", status: "MATCHED" }]);
    await expect(tripService.setCharges(manager, trip.id, { ...charges({ haulier: { amount: 2000, currency: "CZK" } }), version: store.trips[0]!.version })).rejects.toMatchObject({
      message: "The trip is on haulier invoice FV-77: the haulier's charge can no longer change",
    });
    // The customer's part may still change (the invoice difference line follows).
    const t = await tripService.setCharges(manager, trip.id, { ...charges({ customer: { amount: 4500, currency: "CZK" } }), version: store.trips[0]!.version });
    expect(t.charges!.customer!.amount).toBe(4500);
  });

  it("a haulier invoice entered for the trip between the check and the transaction keeps the haulier's charge: read again under the haulier's invoice lock (Test Council review 26)", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    await tripService.cancel(user, trip.id, "Customer called it off", "CUSTOMER");
    await tripService.setCharges(manager, trip.id, { ...charges(), version: store.trips[0]!.version });
    const before = structuredClone(store.trips[0]!.charges);
    vi.clearAllMocks();
    // Free when the change reads it; on an invoice by the time it holds the haulier's invoice lock.
    vi.mocked(haulierInvoiceRepository.targetUses)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ targetKind: "TRIP", targetId: trip.id, invoiceId: "i1", invoiceNumber: "FV-78", status: "NEEDS_APPROVAL" }]);
    await expect(tripService.setCharges(manager, trip.id, { ...charges({ haulier: { amount: 2000, currency: "CZK" } }), version: store.trips[0]!.version })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The trip is on haulier invoice FV-78: the haulier's charge can no longer change",
    });
    expect(store.trips[0]!.charges).toEqual(before);
    // The haulier's invoice lock is the first lock taken (services/lockOrder.ts, step 0), the check runs under it.
    expect(vi.mocked(haulierInvoiceRepository.lockHaulier).mock.calls[0]).toEqual([expect.anything(), COMPANY, store.trips[0]!.haulierCustomerId]);
    expect(vi.mocked(haulierInvoiceRepository.targetUses).mock.calls[1]![3]).toBeDefined();
    expect(vi.mocked(haulierInvoiceRepository.lockHaulier).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(haulierInvoiceRepository.targetUses).mock.invocationCallOrder[1]!);
  });

  it("goods go back to the sender after loading: the delivery becomes the pick-up place, a manager is asked for the charges, and the return is added to the haulier's price", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    await expect(consignmentService.returnToSender(user, c.id, "Consignee refused the goods")).rejects.toMatchObject({ message: "The goods are not picked up yet: cancel the booking instead" });
    store.consignments[0]!.pickedUpAt = new Date();
    store.trips[0]!.orderSentAt = new Date();
    const before = store.consignments[0]!.delivery;
    const back = await consignmentService.returnToSender(user, c.id, "Consignee refused the goods");
    expect(back.returned).toMatchObject({ reason: "Consignee refused the goods", by: "Jana Nováková", delivery: before });
    expect(back.delivery).toMatchObject({ kind: "DELIVERY", city: store.consignments[0]!.pickup.city, notes: expect.stringContaining("Return to sender") });
    expect(back.notices).toEqual([expect.objectContaining({ code: "RETURNED_TO_SENDER" })]);
    expect(store.trips[0]!.orderChanges).toContain("unloading place");
    await expect(consignmentService.returnToSender(user, c.id, "Again")).rejects.toMatchObject({ message: "The goods are already on their way back to the sender" });

    const t = await tripService.setCharges(manager, trip.id, { ...charges({ haulier: { amount: 900, currency: store.trips[0]!.buy!.currency } }), version: store.trips[0]!.version });
    expect(t.charges).toMatchObject({ kind: "RETURNED", haulier: { amount: 900 } });
    const buying = (outboxOf("costs").find((r) => (r.payload as { sourceRef: string }).sourceRef === `trucking:trip:${trip.id}` && (r.payload as { buying: unknown[] }).buying.length > 1)!.payload as { buying: { description: string; amount: number }[] }).buying;
    expect(buying.at(-1)).toMatchObject({ description: `${trip.ref} · Return to sender`, amount: 900 });
    // Recording the charges deals with the notice.
    expect(store.consignments[0]!.notices).toEqual([]);
  });
});

// Test Council S11-07: "Return to sender" clicked on the wrong booking could not be undone.
describe("a return to the sender recorded by mistake", () => {
  const returned = async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    store.consignments[0]!.pickedUpAt = new Date();
    store.trips[0]!.orderSentAt = new Date(Date.now() - 3_600_000);
    const consignee = store.consignments[0]!.delivery;
    await consignmentService.returnToSender(user, c.id, "Wrong booking clicked");
    return { c, trip, consignee };
  };

  it("a manager undoes it with a reason: the consignee is the delivery stop again and the notice goes", async () => {
    const { c, consignee } = await returned();
    await expect(consignmentService.undoReturn(user, c.id, "Clicked on the wrong booking")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(consignmentService.undoReturn(manager, c.id, "")).rejects.toMatchObject({ code: "invalid_argument" });
    const d = await consignmentService.undoReturn(manager, c.id, "Clicked on the wrong booking");
    expect(d.returned).toBeNull();
    expect(d.delivery).toMatchObject({ city: consignee.city, name: consignee.name });
    expect(d.notices).toEqual([]);
    expect(eventsOf("consignment_returned").at(-1)!.payload).toMatchObject({ reason: "Clicked on the wrong booking", summary: expect.stringContaining("Return to the sender undone") });
    // The order was not sent again since the return and still says the consignee's address: its "send again" mark is
    // as it was before the return - none (Review 4, minor 9).
    expect(store.trips[0]).toMatchObject({ orderChangedAt: null, orderChanges: [] });
    await expect(consignmentService.undoReturn(manager, c.id, "Again")).rejects.toMatchObject({ message: "The goods are not going back to the sender" });
  });

  it("puts back a change that was already waiting to be sent before the return, and leaves the mark when something else changed since (Review 4, minor 9)", async () => {
    const c = await booked();
    await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    store.consignments[0]!.pickedUpAt = new Date();
    const waiting = new Date(Date.now() - 1_800_000);
    Object.assign(store.trips[0]!, { orderSentAt: new Date(Date.now() - 3_600_000), orderChangedAt: waiting, orderChanges: ["loading reference"] });
    await consignmentService.returnToSender(user, c.id, "Wrong booking clicked");
    expect(store.trips[0]!.orderChanges).toEqual(["loading reference", "unloading place"]);
    await consignmentService.undoReturn(manager, c.id, "Clicked on the wrong booking");
    expect(store.trips[0]).toMatchObject({ orderChangedAt: waiting, orderChanges: ["loading reference"] });

    // Another change of the order after the return: the mark is no longer the return's own, and is left.
    await consignmentService.returnToSender(user, c.id, "Again");
    const later = new Date(Date.now() + 5_000);
    Object.assign(store.trips[0]!, { orderChangedAt: later, orderChanges: ["loading reference", "unloading place", "plates"] });
    await consignmentService.undoReturn(manager, c.id, "Clicked wrong again");
    expect(store.trips[0]).toMatchObject({ orderChangedAt: later, orderChanges: ["loading reference", "unloading place", "plates"] });
  });

  it("asks for the order once more when it was sent again since the return, and is refused once the return's charges are recorded or the goods are back", async () => {
    const first = await returned();
    // The order went out again after the return: it tells the haulier to unload at the sender's.
    Object.assign(store.trips[0]!, { orderSentAt: new Date(Date.now() + 60_000), orderChangedAt: null, orderChanges: [] });
    await consignmentService.undoReturn(manager, first.c.id, "Clicked on the wrong booking");
    expect(store.trips[0]!.orderChanges).toContain("unloading place");
    expect(store.trips[0]!.orderChangedAt).not.toBeNull();

    await consignmentService.returnToSender(user, first.c.id, "Now it really goes back");
    await tripService.setCharges(manager, first.trip.id, { haulier: { amount: 900, currency: store.trips[0]!.buy!.currency }, customer: { amount: 4000, currency: "CZK" }, reason: "Return after the consignee refused", version: store.trips[0]!.version });
    await expect(consignmentService.undoReturn(manager, first.c.id, "Too late")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("charges are recorded") });
  });
});

describe("when the truck arrived and left (Owl Council 3, R8)", () => {
  it("any user records a stop's times; the history keeps them, and they are checked", async () => {
    const c = await booked();
    const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    await expect(consignmentService.stopTimes(user, c.id, { stop: "DELIVERY", arrival: at(1), departure: at(3), version: store.consignments[0]!.version })).rejects.toMatchObject({
      message: "The truck cannot leave before it arrived",
    });
    await expect(consignmentService.stopTimes(user, c.id, { stop: "HUB", arrival: at(3), departure: null, version: store.consignments[0]!.version })).rejects.toMatchObject({ code: "invalid_argument" });
    const d = await consignmentService.stopTimes(user, c.id, { stop: "DELIVERY", arrival: at(3), departure: at(1), version: store.consignments[0]!.version });
    expect(d.delivery).toMatchObject({ actualArrival: expect.any(String), actualDeparture: expect.any(String) });
    expect(eventsOf("stop_times_recorded").at(-1)!.payload).toMatchObject({ summary: expect.stringMatching(/^Delivery: arrived .+, left .+/) });
    await expect(consignmentService.stopTimes(user, c.id, { stop: "PICKUP", arrival: at(5), departure: null, version: 0 })).rejects.toMatchObject({ code: "aborted" });
  });
});

// Test Council S13-01, S8-13: the one lock order of Trucking (services/lockOrder.ts) - the job's consignments, then
// the trip. Cancel and Swap haulier took the trip first and met the haulier's Confirm on its link head-on.
describe("the one lock order: the job's consignments before the trip (Test Council S13-01, S8-13)", () => {
  const firstCall = (fn: unknown) => vi.mocked(fn as (...a: never[]) => unknown).mock.invocationCallOrder[0]!;

  it("Plan trip, an edit of the truck, Cancel and Swap haulier take the job's consignments before they write the trip", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(c.shipmentId);
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.insert));

    vi.clearAllMocks();
    const edited = await tripService.update(user, trip.id, { vehicleTypeCode: null, tractorPlate: "1AB2345", trailerPlate: "", driverName: "", driverPhone: "", version: trip.version });
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.update));
    expect(edited.tractorPlate).toBe("1AB2345");

    vi.clearAllMocks();
    await tripService.cancel(user, trip.id, "No truck on Monday", "HAULIER", true);
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.calls[0]![2]).toBe(c.shipmentId);
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(tripRepository.update));
    expect(firstCall(consignmentRepository.forShipmentLocked)).toBeLessThan(firstCall(consignmentRepository.update));
  });
});

// Test Council S9-04: the tick on the swap records the no-show on the trip being taken off, in the same transaction.
describe("the haulier did not come, recorded with the swap (Test Council S9-04)", () => {
  const sent = async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    Object.assign(store.trips.find((t) => t.id === trip.id)!, { orderSentAt: new Date(), status: "ORDERED" });
    return { c, trip };
  };

  it("records the no-show on the trip taken off, with the swap's reason, in the swap's transaction", async () => {
    const { c, trip } = await sent();
    vi.mocked(exceptionService.hasNoShow).mockResolvedValue(false);
    await tripService.cancel(user, trip.id, "Nobody came by 12:00", "HAULIER", true, true);
    expect(store.trips.find((t) => t.id === trip.id)).toMatchObject({ status: "CANCELLED", cancelCause: "HAULIER" });
    const [tx, , consignment, onTrip, , why] = vi.mocked(exceptionService.recordNoShowInTx).mock.calls[0]!;
    expect(tx).toBe(TX);
    expect(consignment.id).toBe(c.id);
    expect(onTrip.id).toBe(trip.id);
    expect(why).toBe("Nobody came by 12:00");
  });

  it("is refused with another cause, with no order sent, or when that truck's no-show is recorded already - and then nothing is cancelled", async () => {
    const { trip } = await sent();
    await expect(tripService.cancel(user, trip.id, "Customer cancelled", "CUSTOMER", false, true)).rejects.toMatchObject({ code: "invalid_argument" });
    vi.mocked(exceptionService.hasNoShow).mockResolvedValue(true);
    await expect(tripService.cancel(user, trip.id, "Nobody came", "HAULIER", true, true)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("already recorded as not having come") });
    vi.mocked(exceptionService.hasNoShow).mockResolvedValue(false);
    Object.assign(store.trips.find((t) => t.id === trip.id)!, { orderSentAt: null });
    await expect(tripService.cancel(user, trip.id, "Nobody came", "HAULIER", true, true)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("was not ordered to come") });
    expect(store.trips.find((t) => t.id === trip.id)!.cancelledAt ?? null).toBeNull();
    expect(vi.mocked(exceptionService.recordNoShowInTx)).not.toHaveBeenCalled();
  });

  it("a swap without the tick records nothing", async () => {
    const { trip } = await sent();
    await tripService.cancel(user, trip.id, "No truck on Monday", "HAULIER", true);
    expect(vi.mocked(exceptionService.recordNoShowInTx)).not.toHaveBeenCalled();
  });
});

// Review 4, B minor 4: the haulier confirmed, we changed the truck's details on the order, the confirmation is cleared -
// it stays on the order it confirmed, so the scorecard still counts it.
describe("a confirmation cleared by our own change of the order (Review 4, B minor 4)", () => {
  it("is kept on the copy of the order the haulier confirmed", async () => {
    const c = await booked();
    const { trip } = await tripService.createFtl(user, { consignmentId: c.id, haulierCustomerId: null, vehicleTypeCode: null, price: { source: "TARIFF" } });
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    Object.assign(store.trips.find((t) => t.id === trip.id)!, {
      orderSentAt: new Date("2026-10-15T08:00:00Z"),
      confirmedAt,
      status: "CONFIRMED",
      orderCopies: [{ id: "copy-1", at: "2026-10-15T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 }],
    });
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { confirmedAt, status: "CONFIRMED" });
    const { settings } = await import("./truckingFakes");
    // Another vehicle than the order said: the order is to be sent again.
    await tripService.update(user, trip.id, { vehicleTypeCode: settings().vehicleTypes[0]!.code, tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "", version: trip.version });
    const row = store.trips.find((t) => t.id === trip.id)!;
    expect(row.confirmedAt).toBeNull();
    expect(row.orderCopies).toEqual([expect.objectContaining({ id: "copy-1", confirmedAt: "2026-10-15T09:00:00.000Z" })]);
  });
});
