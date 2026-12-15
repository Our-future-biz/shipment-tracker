import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The consignment service runs for real against in-memory repositories (truckingFakes) and
// stand-ins for the rate engine, the settings and the other services.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) },
  shipments: { _internalShipmentBasics: vi.fn(), _internalShipmentCreateRoad: vi.fn(), _internalShipmentRoadRetire: vi.fn() },
  quotes: { salesQuoteGet: vi.fn() },
  holidays: { _internalHolidaysCzNational: vi.fn(async () => ({ dates: [] })) },
  // The company works in Warehouse Concept (LTL is refused otherwise: Owl Council 3, D6); a test says when it does not.
  warehouseConcept: {
    _internalWarehouseSwitchState: vi.fn(async () => ({ mode: "concept", cutoverDay: "", switched: true })),
    _internalWarehouseExceptionsForShipments: vi.fn(async () => ({ exceptions: [] as unknown[] })),
  },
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
vi.mock("../repositories/truckingSwitch.repository", async () => ({ truckingSwitchRepository: (await import("./truckingFakes")).truckingSwitchRepository }));
vi.mock("../repositories/internal.repository", async () => ({ internalRepository: (await import("./truckingFakes")).internalRepository }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", async () => ({ settingsService: { get: vi.fn(async () => (await import("./truckingFakes")).settings()) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
// The quote's tariff version and the fuel index, for the fuel line set again at booking (Owl Council 3, D23).
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { findVersion: vi.fn(async () => null) } }));
// The haulier's cover against the goods value: within it unless a test says otherwise (Test Council S8-07 · S10-14).
vi.mock("../services/cover.service", () => ({ tripCoverOf: vi.fn(async () => ({ goodsCzk: 0, limitCzk: 1_000_000, missing: 0, over: false, unknown: false, released: null })) }));
vi.mock("../services/fuelIndex.service", () => ({ fuelIndexService: { list: vi.fn(async () => []) } }));


import { customers, shipments } from "~encore/clients";
import { consignmentService } from "../services/consignment.service";
import { rateService } from "../services/rate.service";
import { settingsService } from "../services/settings.service";
import { addUnsentReasons } from "../services/truckingOutbox.service";
import { searchClause } from "../repositories/consignment.repository";
import { cleanLoad } from "../lib/consignmentRules";
import { PgDialect } from "drizzle-orm/pg-core";
import type { PricedSide, RateResponse } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import { COMPANY, CUSTOMER, HAULIER, HAULIER2, SHIPMENT, TX, consignmentRepository, eventModule, load, resetStore, settings, stop, store, tripRepository, user } from "./truckingFakes";

// Minor bugs of the system-28 mock-test run: consignments, server and screens (developer M1).

const buySide = (owner: string, total: number): PricedSide =>
  ({ tariffId: `t-${owner}`, tariffName: "Buy", ownerCustomerId: owner, ownerName: owner, currency: "CZK", total, totalCzk: total, lines: [] }) as unknown as PricedSide;
const rated = (buy: PricedSide[]): RateResponse =>
  ({ ratedAt: "2026-10-15T10:00:00.000Z", results: [{ serviceLevel: "D1", buy, sell: { reason: "none" }, excluded: [] }] }) as unknown as RateResponse;

async function seed(over: Partial<TruckingConsignmentRecord> = {}) {
  return consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `TCZ2026${String(store.consignments.length + 1).padStart(6, "0")}`,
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
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.mocked(customers.customerGet).mockResolvedValue({ customer: { companyName: "Alfa s.r.o." } } as never);
  vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER }] } as never);
});

afterEach(() => vi.useRealTimers());

describe("search-misses-delivery-reference", () => {
  it("searches the delivery stop's reference as well as the pick-up's", () => {
    const rendered = new PgDialect().sqlToQuery(searchClause("PO-77")!);
    expect(rendered.sql).toContain("->>'reference'");
    expect(rendered.sql.match(/->>'reference'/g)).toHaveLength(2);
  });
});

describe("adr-class-not-checked", () => {
  const adr = (adrClass: string) => load({ adr: true, adrUn: "1203", adrClass, adrPackingGroup: "II", adrShippingName: "PETROL", adrTunnelCode: "D/E", adrQuantity: "200 l" });
  it("refuses a class the ADR does not have", () => {
    expect(() => cleanLoad(adr("99"))).toThrow(/ADR class must be one of/);
    expect(() => cleanLoad(adr("4.4"))).toThrow(/ADR class must be one of/);
  });
  it("takes the ADR classes, divisions and a class 1 compatibility group", () => {
    for (const k of ["3", "4.1", "6.2", "9", "2.1", "1.4s"]) expect(cleanLoad(adr(k)).adrClass).toBe(k.toUpperCase());
  });
  it("takes every class 1 compatibility group of the ADR (A-H, J, K, L, N, S) and no other", () => {
    for (const k of ["1.1A", "1.1J", "1.2K", "1.3L", "1.6N", "1.4S"]) expect(cleanLoad(adr(k)).adrClass).toBe(k);
    for (const k of ["1.4I", "1.4M", "1.4O", "1.4P", "1.4Q", "1.4R", "1.4T", "1.4U", "1.7S"]) expect(() => cleanLoad(adr(k))).toThrow(/ADR class must be one of/);
  });
  it("takes a subsidiary risk in brackets after a valid class", () => {
    expect(cleanLoad(adr("3 (6.1)")).adrClass).toBe("3 (6.1)");
    expect(cleanLoad(adr("8 (3, 6.1)")).adrClass).toBe("8 (3, 6.1)");
    expect(cleanLoad(adr("1.4s(6.1)")).adrClass).toBe("1.4S(6.1)");
    for (const k of ["3 (4.4)", "99 (6.1)", "3 ()", "3 (6.1", "(6.1)"]) expect(() => cleanLoad(adr(k))).toThrow(/ADR class must be one of/);
  });
  it("refuses an unknown class only on a new booking or when it differs from the class stored", () => {
    expect(() => cleanLoad(adr("1.4X"))).toThrow(/ADR class must be one of/);
    expect(cleanLoad(adr("1.4x"), false, "1.4X").adrClass).toBe("1.4X");
    expect(cleanLoad(adr("CL 3"), false, "cl 3").adrClass).toBe("CL 3");
    expect(() => cleanLoad(adr("1.4Q"), false, "1.4X")).toThrow(/ADR class must be one of/);
    expect(cleanLoad(adr("3"), false, "1.4X").adrClass).toBe("3");
  });
});

describe("customer-told-cancelled-conflict", () => {
  it("records that the customer was told on a cancelled consignment", async () => {
    const c = await seed({
      status: "CANCELLED",
      cancelledAt: new Date("2026-10-15T09:00:00Z"),
      promiseChanges: [{ at: "2026-10-14T10:00:00Z", from: "2026-10-17", to: "2026-10-19", reason: "Goods not ready", by: "Eva", toldAt: null, toldBy: null }] as never,
    });
    const d = await consignmentService.promiseTold(user, c.id);
    expect(d.promiseChanges[0]).toMatchObject({ toldBy: "Jana Nováková" });
  });
});

describe("server-accepts-switched-off-level", () => {
  it("refuses a booking on a level switched off in Settings", async () => {
    const s = settings();
    s.serviceLevels = s.serviceLevels.map((l) => (l.code === "D1" ? { ...l, active: false } : l));
    vi.mocked(settingsService.get).mockResolvedValue(s as never);
    await expect(
      consignmentService.create(user, {
        shipmentId: SHIPMENT,
        customerId: CUSTOMER,
        quoteNumber: null,
        serviceLevel: "D1",
        pickupDate: "2026-10-16",
        pickupTime: null,
        pickup: stop(),
        delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno" }),
        load: load(),
        price: { source: "TARIFF" },
      }),
    ).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/is not offered/) });
    expect(rateService.rate).not.toHaveBeenCalled();
  });
});

describe("cancelled-consignment-loses-trip and detail-misses-unsent-reason", () => {
  it("names the trip a cancelled consignment was cancelled with, and adds 'Not sent to the job' to Needs attention", async () => {
    const c = await seed({ status: "CANCELLED", cancelledAt: new Date("2026-10-15T09:00:00Z") });
    const trip = await tripRepository.insert(TX, {
      companyId: COMPANY,
      ref: "LCZ2026000001",
      haulierCustomerId: HAULIER,
      haulierName: "Bravo Trans",
      plannedPickupDate: "2026-10-16",
      status: "CANCELLED",
      cancelledAt: new Date("2026-10-15T09:00:00Z"),
      cancelledConsignmentId: c.id,
    });
    await consignmentRepository.update(TX as never, COMPANY, c.id, { tripId: trip.id });
    vi.mocked(addUnsentReasons).mockImplementationOnce(async (_companyId, items) => items.map((i) => ({ ...i, needsAttention: [...i.needsAttention, "Not sent to the job: costs"] })));
    const d = await consignmentService.get(user, c.id);
    expect(d).toMatchObject({ tripId: null, lastTripId: trip.id });
    expect(d.needsAttention).toContain("Not sent to the job: costs");
  });
});

describe("estimate-keeps-taken-off-haulier", () => {
  it("estimates the buy from the first haulier never taken off the booking", async () => {
    const c = await seed({ estBuyCzk: 9000 });
    await eventModule.appendEvent(TX, COMPANY, { kind: "trip_cancelled", consignmentId: c.id, customerId: HAULIER2, payload: {} });
    vi.mocked(rateService.rate).mockResolvedValue(rated([buySide(HAULIER, 9000), buySide(HAULIER2, 9200), buySide("h3", 9900)]));
    expect(await consignmentService.estimateWithout(COMPANY, c, HAULIER)).toBe(9900);
    // Every haulier offered was taken off: the margin is unknown, never the removed haulier's old price.
    vi.mocked(rateService.rate).mockResolvedValue(rated([buySide(HAULIER, 9000), buySide(HAULIER2, 9200)]));
    expect(await consignmentService.estimateWithout(COMPANY, c, HAULIER)).toBeNull();
    // No haulier priced at all: unknown too.
    vi.mocked(rateService.rate).mockResolvedValue(rated([]));
    expect(await consignmentService.estimateWithout(COMPANY, c, HAULIER)).toBeNull();
    // Only a rating that fails keeps the estimate it had.
    vi.mocked(rateService.rate).mockRejectedValueOnce(new Error("tariffs down"));
    expect(await consignmentService.estimateWithout(COMPANY, c, HAULIER)).toBe(9000);
  });
});
