import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock-test run of system-28 (Trucking): a consignment's money and attention as the service gives them -
// an internal consignment priced from the Internal tariff at booking (D20), an exception charged to the customer in
// the sell, an internal consignment's charges of every month, a draft quote named at a tariff price, a job deleted
// after the pick-up. The service runs against the in-memory repositories (truckingFakes).
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: {
    customerGet: vi.fn(),
    _internalHaulierList: vi.fn(async () => ({ hauliers: [] })),
    _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })),
  },
  shipments: { _internalShipmentBasics: vi.fn(), _internalShipmentCreateRoad: vi.fn(), _internalShipmentRoadRetire: vi.fn() },
  quotes: { salesQuoteGet: vi.fn() },
  holidays: { _internalHolidaysCzNational: vi.fn(async () => ({ dates: [] })), _internalHolidaysNational: vi.fn(async () => ({ dates: [] })) },
  warehouse: {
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
vi.mock("../repositories/internal.repository", async () => ({ internalRepository: (await import("./truckingFakes")).internalRepository }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", async () => ({ settingsService: { get: vi.fn(async () => (await import("./truckingFakes")).settings()) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { findVersion: vi.fn(async () => null) } }));
vi.mock("../services/cover.service", () => ({ tripCoverOf: vi.fn(async () => ({ goodsCzk: 0, limitCzk: 1_000_000, missing: 0, over: false, unknown: false, released: null })) }));
vi.mock("../services/fuelIndex.service", () => ({ fuelIndexService: { list: vi.fn(async () => []) } }));

import { customers, quotes, shipments } from "~encore/clients";
import { consignmentService, type ConsignmentCreateInput } from "../services/consignment.service";
import { APIError } from "../../../lib/tests/encoreApi.stub";
import { eurRate, rateService } from "../services/rate.service";
import { consignmentRepository } from "../repositories/consignment.repository";
import { chargedExceptionsCzk } from "../lib/consignmentView";
import type { PricedSide, RateLevelResult, RateResponse } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";
import type { TruckingInternalChargeRecord } from "../schemas/internal.schema";
import { COMPANY, CUSTOMER, HAULIER, SHIPMENT, load, outboxOf, resetStore, stop, store, user, TX } from "./truckingFakes";

const OCEAN_JOB = "00000000-0000-0000-0000-0000000000d2";

const side = (total: number, over: Partial<PricedSide> = {}): PricedSide => ({
  tariffId: "t-sell",
  tariffName: "Standard FTL",
  tariffVersionId: "v-sell",
  versionNo: 3,
  ownerCustomerId: null,
  ownerName: null,
  currency: "CZK",
  zoneCode: "Z1",
  zoneLabel: "Zone 1",
  bandLabel: "Trip",
  chargeable: { basis: "KG", quantity: 9000, explanation: "" },
  lines: [{ code: "FREIGHT", label: "Freight", qty: 1, unit: "trip", unitPrice: total, amount: total }],
  total,
  totalCzk: total,
  fx: null,
  preferred: false,
  ...over,
});

// The customer's sell list 12,000, the haulier 9,000, the Internal tariff 10,000 (TRC-2908).
const rated = (internal: PricedSide | { reason: string } | null): RateResponse => ({
  request: {} as RateResponse["request"],
  ratedAt: "2026-12-15T10:00:00.000Z",
  results: [
    {
      serviceLevel: "D1",
      label: "+1 day",
      promisedDate: "2026-12-17",
      promisedTime: null,
      promiseNote: "",
      sell: side(12_000),
      buy: [side(9_000, { tariffId: "t-buy", ownerCustomerId: HAULIER, ownerName: "Bravo Trans" })],
      excluded: [],
      internal,
      marginCzk: null,
      marginPercent: null,
      belowFloor: false,
    } as RateLevelResult,
  ],
});
const internalSide = side(10_000, { tariffId: "t-int", tariffVersionId: "v-int", tariffName: "Internal FTL" });

const input = (over: Partial<ConsignmentCreateInput> = {}): ConsignmentCreateInput => ({
  shipmentId: OCEAN_JOB,
  customerId: CUSTOMER,
  quoteNumber: null,
  serviceLevel: "D1",
  pickupDate: "2026-12-16",
  pickupTime: null,
  pickup: stop(),
  delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno" }),
  load: load(),
  price: { source: "TARIFF" },
  ...over,
});

const jobs = (ocean: string) =>
  vi.mocked(shipments._internalShipmentBasics).mockImplementation(
    async ({ ids }) =>
      ({
        shipments: ids.map((id) => ({ id, jobNumber: id === OCEAN_JOB ? "CZ00000029" : "CZ00000042", customerId: CUSTOMER, department: id === OCEAN_JOB ? ocean : "Road Department" })),
      }) as never,
  );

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
    pickupDate: "2026-12-16",
    pickup: { ...stop(), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sellCzk: 12_000,
    estBuyCzk: 9_000,
    department: "Road Department",
    ...over,
  });
}

const exception = (consignmentId: string, over: Partial<TruckingExceptionRecord>) =>
  store.exceptions.push({ id: `e${store.exceptions.length + 1}`, companyId: COMPANY, consignmentId, kind: "SHORTAGE", decision: "CHARGE_CUSTOMER", amount: 800, currency: "CZK", deletedAt: null, closedAt: null, createdAt: new Date(), ...over } as TruckingExceptionRecord);

const quote = (status: string) => ({
  quoteNumber: "QCZROAD20261215002",
  customerId: CUSTOMER,
  status,
  effectiveStatus: status,
  validUntil: null,
  roadMargin: null,
  data: {},
});

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
  vi.mocked(customers.customerGet).mockResolvedValue({ customer: { companyName: "Alfa s.r.o." } } as never);
  jobs("Ocean Department");
  vi.mocked(shipments._internalShipmentCreateRoad).mockResolvedValue({ shipmentId: SHIPMENT, jobNumber: "CZROAD00000004" });
  vi.mocked(rateService.rate).mockResolvedValue(rated(internalSide));
  vi.mocked(eurRate).mockResolvedValue({ rate: 25, date: "2026-12-15" });
});

afterEach(() => vi.useRealTimers());

describe("an internal consignment is priced from the Internal tariff at booking (D20, TRC-2908)", () => {
  it("takes the Internal tariff's 10,000 as its price: the margin and the floor are on it, the customer's sell list is not asked", async () => {
    const d = await consignmentService.create(user, input());
    expect(d).toMatchObject({ internal: true, sellCzk: 10_000, buyCzk: 9_000, marginCzk: 1_000, sell: null, department: "Ocean Department" });
    expect(d.internalPrice).toEqual({ bookedCzk: 10_000, exceptionsCzk: 0, charged: null });
    expect(store.consignments[0]).toMatchObject({ sellCzk: 10_000, sell: expect.objectContaining({ internal: true, tariffVersionId: "v-int", total: 10_000 }) });
    // The floor is checked on the internal price: 1,000 of 10,000 (10 %) is above it.
    expect(d.belowFloor).toBe(false);
    // Rated for the Internal and the buy side only, with no customer's sell list.
    expect(rateService.rate).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ customerId: null, includeInternal: true, includeBuy: true }), ["BUY", "INTERNAL"]);
    // No selling line goes to the other department's job.
    expect(outboxOf("costs")).toEqual([]);
  });

  // Review of the fixes: a booking for another department is not refused for want of an Internal tariff price (a Sea
  // Export job's truck to Hamburg); it is booked with no price, as a department change is (flipPrice).
  it("is booked with no price and a notice when no Internal tariff prices it, never priced from the customer's sell list instead", async () => {
    vi.mocked(rateService.rate).mockResolvedValue(rated({ reason: "No internal FTL tariff" }));
    const d = await consignmentService.create(user, input());
    expect(d).toMatchObject({ internal: true, sellCzk: null, marginCzk: null, belowFloor: false, internalPrice: { bookedCzk: null, charged: null } });
    expect(store.consignments[0]).toMatchObject({ sell: null, sellCzk: null, estBuyCzk: 9_000 });
    expect(store.consignments[0]!.notices).toEqual([expect.objectContaining({ key: `internal-price:${d.id}`, code: "INTERNAL_NOT_PRICED", text: expect.stringContaining("No internal FTL tariff") })]);
    expect(outboxOf("costs")).toEqual([]);
  });

  it("books a lane the Internal tariff does not price (outside CZ) with no price, without rating it", async () => {
    vi.mocked(rateService.rate).mockClear();
    const d = await consignmentService.create(user, input({ delivery: stop({ name: "Beta GmbH", postcode: "20095", city: "Hamburg", country: "DE" }) }));
    expect(d).toMatchObject({ internal: true, sellCzk: null, belowFloor: false });
    expect(store.consignments[0]!.notices[0]).toMatchObject({ code: "INTERNAL_NOT_PRICED", text: expect.stringContaining("Czech pick-up and delivery postcodes") });
    expect(rateService.rate).not.toHaveBeenCalled();
  });

  it("is still refused for a real input error the rating finds", async () => {
    vi.mocked(rateService.rate).mockRejectedValue(APIError.invalidArgument("Nothing to charge: give the pallet places"));
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({ code: "invalid_argument", message: "Nothing to charge: give the pallet places" });
    expect(store.consignments).toEqual([]);
  });

  it("a Road job keeps the customer's sell list", async () => {
    const d = await consignmentService.create(user, input({ shipmentId: SHIPMENT }));
    expect(d).toMatchObject({ internal: false, sellCzk: 12_000, marginCzk: 3_000, internalPrice: null });
    expect(d.sell).toMatchObject({ total: 12_000 });
    expect(d.sell?.internal).toBeUndefined();
  });

  // Review of the fixes: the job's selling line was removed and could not be put back after the pick-up.
  it("a job back with Road after an Internal tariff price is priced again from the customer's source, its selling line sent", async () => {
    const d = await consignmentService.create(user, input());
    jobs("Road Department");
    store.outbox = [];
    const back = await consignmentService.get(user, d.id);
    expect(back).toMatchObject({ internal: false, sellCzk: 12_000, marginCzk: 3_000 });
    expect(back.sell).toMatchObject({ source: "TARIFF", total: 12_000 });
    expect(back.sell?.internal).toBeUndefined();
    expect(store.consignments[0]!.notices).toEqual([]);
    const sellingLines = outboxOf("costs").flatMap((r) => (r.payload as { selling: { amount: number }[] }).selling);
    expect(sellingLines.map((l) => l.amount)).toEqual([12_000]);
  });

  it("back with Road and not priceable from the customer's source: no price, a notice, and Price again works after the pick-up", async () => {
    const d = await consignmentService.create(user, input());
    const noSellList = rated(internalSide);
    noSellList.results[0] = { ...noSellList.results[0]!, sell: { reason: "No Standard FTL sell list" } } as RateLevelResult;
    vi.mocked(rateService.rate).mockResolvedValue(noSellList);
    jobs("Road Department");
    store.outbox = [];
    const back = await consignmentService.get(user, d.id);
    expect(back).toMatchObject({ internal: false, sellCzk: null, sell: null });
    expect(back.needsAttention).toContain(`Job CZ00000029 is billed to the customer again: the consignment has no customer price yet - Edit → Price again`);
    // The internal price never reaches the customer's selling lines.
    expect(outboxOf("costs").flatMap((r) => (r.payload as { selling: unknown[] }).selling)).toEqual([]);
    // Picked up meanwhile: the price may still be given, so the job can be billed.
    Object.assign(store.consignments[0]!, { pickedUpAt: new Date("2026-12-16T07:00:00Z"), status: "PICKED_UP" });
    vi.mocked(rateService.rate).mockResolvedValue(rated(internalSide));
    store.outbox = [];
    const priced = await consignmentService.update(user, d.id, { ...input(), version: store.consignments[0]!.version, reprice: true });
    expect(priced).toMatchObject({ internal: false, sellCzk: 12_000, promisedDate: back.promisedDate });
    expect(store.consignments[0]!.notices).toEqual([]);
    expect(outboxOf("costs").flatMap((r) => (r.payload as { selling: { amount: number }[] }).selling).map((l) => l.amount)).toEqual([12_000]);
    // Once it has a customer price, the price after the pick-up stays as it is.
    await expect(consignmentService.update(user, d.id, { ...input(), version: store.consignments[0]!.version, reprice: true })).rejects.toMatchObject({
      message: "After the pick-up the price cannot change",
    });
  });

  it("booked unpriced for another department, then back with Road: priced from the customer's source, the internal notice gone (TRC-2908)", async () => {
    vi.mocked(rateService.rate).mockResolvedValue(rated({ reason: "No internal FTL tariff" }));
    const d = await consignmentService.create(user, input());
    expect(store.consignments[0]!.notices).toHaveLength(1);
    jobs("Road Department");
    expect(await consignmentService.get(user, d.id)).toMatchObject({ internal: false, sellCzk: 12_000 });
    expect(store.consignments[0]!.notices).toEqual([]);
    // And to the other department again, still with no Internal tariff: its notice is back, the other one never shown.
    jobs("Ocean Department");
    await consignmentService.get(user, d.id);
    expect(store.consignments[0]!.notices.map((n) => n.code)).toEqual(["INTERNAL_NOT_PRICED"]);
  });

  it("back with Road and no customer price either: only the notice that asks for the customer's price is left", async () => {
    const nothing = rated({ reason: "No internal FTL tariff" });
    nothing.results[0] = { ...nothing.results[0]!, sell: { reason: "No Standard FTL sell list" } } as RateLevelResult;
    vi.mocked(rateService.rate).mockResolvedValue(nothing);
    const d = await consignmentService.create(user, input());
    jobs("Road Department");
    await consignmentService.get(user, d.id);
    expect(store.consignments[0]!.notices.map((n) => n.code)).toEqual(["CUSTOMER_PRICE_NEEDED"]);
  });

  it("an internal consignment priced again with no Internal tariff price is left without one, and the notice says so", async () => {
    const d = await consignmentService.create(user, input());
    vi.mocked(rateService.rate).mockResolvedValue(rated({ reason: "No internal FTL tariff" }));
    const again = await consignmentService.update(user, d.id, { ...input(), version: store.consignments[0]!.version, reprice: true });
    expect(again).toMatchObject({ internal: true, sellCzk: null, belowFloor: false });
    expect(store.consignments[0]!.notices).toEqual([expect.objectContaining({ code: "INTERNAL_NOT_PRICED" })]);
    // Priced again once there is an Internal tariff: the notice goes.
    vi.mocked(rateService.rate).mockResolvedValue(rated(internalSide));
    await consignmentService.update(user, d.id, { ...input(), version: store.consignments[0]!.version, reprice: true });
    expect(store.consignments[0]).toMatchObject({ sellCzk: 10_000, notices: [] });
  });

  // TRC-2326: an agreed price was lost on the way to another department and back, as no tariff gives it again.
  it("an agreed price comes back with the job, not the sell list's", async () => {
    const agreed = { ...side(15_500), source: "MANUAL", serviceLevel: "D1", ratedAt: "", overrideReason: "Agreed by phone" };
    const c = await seed({ shipmentId: OCEAN_JOB, jobNumber: "CZ00000029", sellCzk: 15_500, sell: agreed as never });
    expect(await consignmentService.get(user, c.id)).toMatchObject({ internal: true, sellCzk: 10_000, sell: null });
    jobs("Road Department");
    store.outbox = [];
    const back = await consignmentService.get(user, c.id);
    expect(back).toMatchObject({ internal: false, sellCzk: 15_500, sell: { source: "MANUAL", total: 15_500, overrideReason: "Agreed by phone" } });
    expect(store.consignments[0]!.customerPrice).toBeNull();
    expect(outboxOf("costs").flatMap((r) => (r.payload as { selling: { amount: number }[] }).selling).map((l) => l.amount)).toEqual([15_500]);
  });

  it("a quote's price comes back while it covers the load; another load is priced again", async () => {
    const quoted = { ...side(13_300), source: "QUOTE", serviceLevel: "D1", ratedAt: "", overrideReason: null };
    const c = await seed({ shipmentId: OCEAN_JOB, jobNumber: "CZ00000029", quoteNumber: "QCZROAD20261215002", sellCzk: 13_300, sell: quoted as never });
    await consignmentService.get(user, c.id);
    expect(store.consignments[0]!.customerPrice).toMatchObject({ price: { total: 13_300 }, covers: expect.stringContaining("QCZROAD20261215002") });
    jobs("Road Department");
    expect(await consignmentService.get(user, c.id)).toMatchObject({ internal: false, sellCzk: 13_300 });
    // Moved again, its load changed there: the quote's price no longer covers it.
    jobs("Ocean Department");
    await consignmentService.get(user, c.id);
    Object.assign(store.consignments[0]!, { load: { ...store.consignments[0]!.load, weightKg: 21_000 } });
    jobs("Road Department");
    expect((await consignmentService.get(user, c.id)).sellCzk).not.toBe(13_300);
  });

  it("an exception charged before the delivery is added to the booked price, not shown in its place", async () => {
    const d = await consignmentService.create(user, input());
    store.internalCharges.push({ id: "x1", companyId: COMPANY, consignmentId: d.id, month: "2026-12", amount: 500, notPriced: false, reversesId: null, exceptionId: "e1" } as TruckingInternalChargeRecord);
    expect(await consignmentService.get(user, d.id)).toMatchObject({ sellCzk: 10_500, marginCzk: 1_500, internalPrice: { bookedCzk: 10_500, exceptionsCzk: 500, charged: null } });
  });

  it("a Road consignment moved to another department is priced from the Internal tariff", async () => {
    const c = await seed({ shipmentId: OCEAN_JOB, jobNumber: "CZ00000029", sell: { ...side(12_000), source: "TARIFF", serviceLevel: "D1", ratedAt: "", overrideReason: null } as never });
    const d = await consignmentService.get(user, c.id);
    expect(d).toMatchObject({ internal: true, sellCzk: 10_000 });
    expect(store.consignments[0]!.sell).toMatchObject({ internal: true, total: 10_000 });
  });
});

describe("an internal consignment's price shows every month's charges (TRC-2287)", () => {
  it("sums the ledger's rows of every month: a December exception on a November delivery counts", async () => {
    const c = await seed({ internal: true, department: "Ocean Department", shipmentId: OCEAN_JOB });
    const row = (month: string, amount: number, over: Partial<TruckingInternalChargeRecord> = {}) =>
      ({ id: `${month}-${amount}`, companyId: COMPANY, consignmentId: c.id, month, amount, notPriced: false, reversesId: null, exceptionId: null, ...over }) as TruckingInternalChargeRecord;
    store.internalCharges.push(row("2026-11", 0), row("2026-12", 300, { exceptionId: "e1" }));
    expect((await consignmentService.get(user, c.id)).internalPrice).toEqual({ bookedCzk: null, exceptionsCzk: 0, charged: { amount: 300, notPriced: false } });
  });
});

describe("an exception charged to the customer is part of the sell (TRC-2870)", () => {
  it("adds 800 CZK to a Road consignment's sell and margin; an internal one's counts as the ledger charged it", async () => {
    const road = await seed();
    exception(road.id, {});
    const d = await consignmentService.get(user, road.id);
    expect(d).toMatchObject({ sellCzk: 12_800, marginCzk: 3_800 });
    const internal = await seed({ internal: true, department: "Ocean Department", shipmentId: OCEAN_JOB });
    exception(internal.id, {});
    expect((await consignmentService.get(user, internal.id)).sellCzk).toBe(12_000);
    // TRC-2287: once charged internally it is part of the internal price, so of the margin.
    store.internalCharges.push({ id: "x1", companyId: COMPANY, consignmentId: internal.id, month: "2026-12", amount: 500, notPriced: false, reversesId: null, exceptionId: "e2" } as TruckingInternalChargeRecord);
    expect(await consignmentService.get(user, internal.id)).toMatchObject({ sellCzk: 12_500, marginCzk: 3_500 });
  });

  it("a cancelled consignment counts only what is charged all the same: its exceptions, never the booking's price", async () => {
    const charged = await seed({ status: "CANCELLED", cancelledAt: new Date("2026-12-15T09:00:00Z") });
    exception(charged.id, {});
    expect(await consignmentService.get(user, charged.id)).toMatchObject({ sellCzk: 800, buyCzk: 0, marginCzk: 800, belowFloor: false });
    const free = await seed({ status: "CANCELLED", cancelledAt: new Date("2026-12-15T09:00:00Z") });
    expect(await consignmentService.get(user, free.id)).toMatchObject({ sellCzk: null, buyCzk: null, marginCzk: null, belowFloor: false });
  });

  it("counts EUR at the delivery day's ČNB rate, and leaves out one with no rate rather than counting it as 0 CZK", () => {
    const charged = [
      { consignmentId: "a", amount: 800, currency: "CZK" as const },
      { consignmentId: "a", amount: 40, currency: "EUR" as const },
      { consignmentId: "b", amount: 10, currency: "EUR" as const },
    ];
    const dayOf = new Map([
      ["a", "2026-12-14"],
      ["b", "2026-12-13"],
    ]);
    const out = chargedExceptionsCzk(charged, dayOf, new Map([["2026-12-14", 25]]));
    expect(out.czk).toEqual(new Map([["a", 1_800]]));
    expect(out.unconverted).toEqual(["b"]);
  });
});

describe("a quote named on a consignment priced otherwise (TRC-2801)", () => {
  it("refuses a draft quote before any job is made; a won one passes", async () => {
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue({ quote: quote("draft") } as never);
    await expect(consignmentService.create(user, input({ shipmentId: null, quoteNumber: "QCZROAD20261215002" }))).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Quote QCZROAD20261215002 has not been sent to the customer: only a quoted or won quote can price a consignment",
    });
    expect(shipments._internalShipmentCreateRoad).not.toHaveBeenCalled();
    expect(store.consignments).toEqual([]);
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue({ quote: { ...quote("won"), customerId: HAULIER } } as never);
    await expect(consignmentService.create(user, input({ shipmentId: SHIPMENT, quoteNumber: "QCZROAD20261215002" }))).rejects.toMatchObject({ message: "Quote QCZROAD20261215002 is for another customer" });
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue({ quote: quote("won") } as never);
    await expect(consignmentService.create(user, input({ shipmentId: SHIPMENT, quoteNumber: "QCZROAD20261215002" }))).resolves.toMatchObject({ quoteNumber: "QCZROAD20261215002" });
  });

  it("refuses a lost quote named on an edit", async () => {
    const c = await seed();
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue({ quote: quote("lost") } as never);
    await expect(
      consignmentService.update(user, c.id, { ...input({ shipmentId: SHIPMENT, quoteNumber: "QCZROAD20261215002" }), version: c.version, reprice: false }),
    ).rejects.toMatchObject({ code: "failed_precondition", message: "Quote QCZROAD20261215002 is lost" });
  });
});

describe("the consignment's page (TRC-0321)", () => {
  it("gives the pick-up time, so Edit shows it and a save of a note sends it back unchanged", async () => {
    const d = await consignmentService.create(user, input({ shipmentId: SHIPMENT, pickupTime: "14:00" }));
    expect(d.pickupTime).toBe("14:00");
    expect((await consignmentService.get(user, (await seed()).id)).pickupTime).toBeNull();
  });
});

describe("a job deleted in Shipments after the pick-up (TRC-2925)", () => {
  it("keeps the consignment and puts it in Needs attention, once", async () => {
    const picked = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
    await consignmentService.retireShipment(SHIPMENT, COMPANY);
    await consignmentService.retireShipment(SHIPMENT, COMPANY);
    const row = store.consignments.find((c) => c.id === picked.id)!;
    expect(row.notices).toEqual([expect.objectContaining({ key: `job-deleted:${picked.id}`, code: "JOB_DELETED" })]);
    const { consignments } = await consignmentService.list(user, { view: "attention" });
    expect(consignments.map((c) => c.id)).toContain(picked.id);
    expect(consignments.find((c) => c.id === picked.id)!.needsAttention).toContain(
      "Job CZ00000042 was deleted in Shipments after the pick-up: the consignment has no job to bill and cannot be moved to another one - charge it by hand on the right job in Shipments, then a manager clears this",
    );
  });
});
