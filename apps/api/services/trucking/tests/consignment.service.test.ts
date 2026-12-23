import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The consignment service runs for real against in-memory repositories (truckingFakes) and
// stand-ins for the rate engine, the settings and the other services.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn(), _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })) },
  shipments: { _internalShipmentBasics: vi.fn(), _internalShipmentCreateRoad: vi.fn(), _internalShipmentRoadRetire: vi.fn(), _internalShipmentRoadHandledBy: vi.fn(), _internalTruckingCargoClaims: vi.fn(async () => ({ claims: [] })) },
  quotes: { salesQuoteGet: vi.fn() },
  holidays: { _internalHolidaysNational: vi.fn(async () => ({ dates: [] as string[] })) },
  // The warehouse's exceptions of a job (none, unless a test says so).
  warehouse: {
    _internalWarehouseExceptionsForShipments: vi.fn(async () => ({ exceptions: [] as unknown[] })),
  },
}));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
vi.mock("../../../lib/companyUsers", async (original) => ({ ...(await original<typeof import("../../../lib/companyUsers")>()), companyUsers: vi.fn(async () => []) }));
vi.mock("../../../lib/outbox/serviceIdentity", async () => (await import("./truckingFakes")).serviceIdentityModule);
vi.mock("../repositories/approvalNote.repository", () => ({ approvalNoteRepository: { find: vi.fn(async () => null) } }));
vi.mock("../repositories/consignment.repository", async (orig) => ({
  ...(await orig<object>()),
  consignmentRepository: (await import("./truckingFakes")).consignmentRepository,
}));
vi.mock("../repositories/trip.repository", async () => ({ tripRepository: (await import("./truckingFakes")).tripRepository }));
vi.mock("../repositories/leg.repository", async () => ({ legRepository: (await import("./truckingFakes")).legRepository }));
vi.mock("../repositories/truckingDocument.repository", async () => ({ truckingDocumentRepository: (await import("./truckingFakes")).truckingDocumentRepository }));
vi.mock("../repositories/truckingOutbox.repository", async () => ({ truckingOutboxRepository: (await import("./truckingFakes")).truckingOutboxRepository }));
vi.mock("../repositories/event.repository", async () => (await import("./truckingFakes")).eventModule);
// No haulier has a profile: none is approved for ADR.
vi.mock("../repositories/haulier.repository", async () => {
  const { storedHaulier } = await import("./truckingFakes");
  return { haulierRepository: { findMany: vi.fn(async () => []), find: vi.fn(async () => storedHaulier()) } };
});
vi.mock("../repositories/exception.repository", async () => ({ exceptionRepository: (await import("./truckingFakes")).exceptionRepository }));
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

import { companyUsers } from "../../../lib/companyUsers";
import { customers, holidays, quotes, shipments, warehouse } from "~encore/clients";
import { consignmentService, countsOf, inView, tariffRefusal, type ConsignmentCreateInput } from "../services/consignment.service";
import { shipmentChangesService } from "../services/shipmentChanges.service";
import { tripService } from "../services/trip.service";
import { APIError } from "../../../lib/tests/encoreApi.stub";
import { eurRate, rateService } from "../services/rate.service";
import { consignmentRepository, searchClause } from "../repositories/consignment.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { PgDialect } from "drizzle-orm/pg-core";
import { recordSellingDifferences } from "../services/sellingDifference.service";
import type { ConsignmentListItem, PricedSide, RateLevelResult, RateResponse } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import { COMPANY, CUSTOMER, HAULIER, SERVICE_USER, SHIPMENT, USER, eventsOf, load, manager, outboxOf, resetStore, stop, store, storedHaulier, tripRepository, user, TX } from "./truckingFakes";
import { NO_GOODS_VALUE, ORDER_CHANGED_SEND_FIRST, OWN_MARGIN, PROMISE_REASON_NEEDED } from "../lib/consignmentRules";
import { tripCoverOf } from "../services/cover.service";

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
  chargeable: { basis: "KG", quantity: 5000, explanation: "5 000 kg (actual weight)" },
  lines: [
    { code: "FREIGHT", label: "Freight", qty: 1, unit: "trip", unitPrice: total - 500, amount: total - 500 },
    { code: "FUEL", label: "Fuel surcharge", qty: 1, unit: "", unitPrice: 500, amount: 500 },
  ],
  total,
  totalCzk: total,
  fx: null,
  preferred: false,
  ...over,
});

const rated = (sell: number, buy: number[]): RateResponse => ({
  request: {} as RateResponse["request"],
  ratedAt: "2026-10-15T10:00:00.000Z",
  results: [
    {
      serviceLevel: "D1",
      label: "+1 day",
      promisedDate: "2026-10-19",
      promisedTime: null,
      promiseNote: "",
      sell: side(sell),
      buy: buy.map((b, i) => side(b, { tariffId: `t-buy-${i}`, ownerCustomerId: HAULIER, ownerName: "Bravo Trans" })),
      excluded: [],
      internal: null,
      marginCzk: null,
      marginPercent: null,
      belowFloor: false,
    } as RateLevelResult,
  ],
});

const input = (over: Partial<ConsignmentCreateInput> = {}): ConsignmentCreateInput => ({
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
  ...over,
});

/** A consignment straight in the store: booked, or on a trip with the transport order sent. */
async function seedAny(over: Partial<TruckingConsignmentRecord> = {}, opts: { trip?: boolean; sent?: boolean } = {}) {
  const trip = opts.trip
    ? await tripRepository.insert(TX, {
        companyId: COMPANY,
        ref: "LCZ2026000001",
        haulierCustomerId: HAULIER,
        haulierName: "Bravo Trans",
        plannedPickupDate: "2026-10-16",
        status: opts.sent ? "ORDERED" : "DRAFT",
        orderSentAt: opts.sent ? new Date("2026-10-15T08:00:00Z") : null,
        orderSentByUserId: "00000000-0000-0000-0000-000000000003",
        orderSentByRole: "user",
        buyCzk: 9000,
      })
    : null;
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `TCZ2026${String(store.consignments.length + 1).padStart(6, "0")}`,
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    serviceLevel: "D1",
    status: trip ? (opts.sent ? "ORDERED" : "PLANNED") : "BOOKED",
    pickupDate: "2026-10-16",
    pickup: { ...stop(), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sellCzk: 12000,
    estBuyCzk: 9000,
    tripId: trip?.id ?? null,
    ...over,
  });
  store.written = [];
  return { c, trip };
}

const seed = seedAny;
const row = (id: string) => store.consignments.find((c) => c.id === id)!;

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  vi.mocked(customers.customerGet).mockResolvedValue({ customer: { companyName: "Alfa s.r.o." } } as never);
  vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER }] } as never);
  vi.mocked(shipments._internalShipmentCreateRoad).mockResolvedValue({ shipmentId: SHIPMENT, jobNumber: "CZ00000099", handledByUnread: false });
  vi.mocked(rateService.rate).mockResolvedValue(rated(12000, [9000, 9500]));
  vi.mocked(eurRate).mockResolvedValue({ rate: 25, date: "2026-10-15" });
});

afterEach(() => vi.useRealTimers());

// Test Council S11-12: the job's delivery date is the last delivery's only while every consignment of it is delivered.
describe("a consignment booked on a job Trucking has dated", () => {
  it("takes the job's delivery date back until the new consignment is delivered too", async () => {
    const first = await consignmentService.create(user, input());
    Object.assign(store.consignments.find((x) => x.id === first.id)!, { pickedUpAt: new Date("2026-10-14T06:00:00Z"), deliveredAt: new Date("2026-10-15T09:00:00Z"), status: "DELIVERED" });
    store.outbox = [];
    await consignmentService.create(user, input());
    expect(outboxOf("delivered").map((r) => r.payload)).toEqual([{ actualDeliveryDate: "" }]);
  });

  it("says nothing of the date while the job was not dated", async () => {
    await consignmentService.create(user, input());
    store.outbox = [];
    await consignmentService.create(user, input());
    expect(outboxOf("delivered")).toEqual([]);
  });
});

describe("create and price sources", () => {
  it("prices from the tariff: TCZ ref, snapshot, margin estimate, event and the sell lines owed to Costs", async () => {
    const d = await consignmentService.create(user, input());
    expect(d.ref).toBe("TCZ2026000001");
    expect(d.status).toBe("BOOKED");
    expect(d.jobNumber).toBe("CZ00000042");
    expect(d.sell).toMatchObject({ source: "TARIFF", tariffVersionId: "v-sell", versionNo: 3, total: 12000, serviceLevel: "D1" });
    expect(d).toMatchObject({ sellCzk: 12000, buyCzk: 9000, marginCzk: 3000, belowFloor: false, promisedDate: "2026-10-19", chargeableKg: 5000 });
    expect(d.pickup.postcode).toBe("11000");
    expect(eventsOf("consignment_created")).toHaveLength(1);
    const [costs] = outboxOf("costs");
    expect(costs).toMatchObject({ shipmentId: SHIPMENT, actingUserId: user.userID, actingRole: "user" });
    const payload = costs!.payload as { sourceRef: string; selling: { description: string; amount: number }[]; buying: unknown[] };
    expect(payload.sourceRef).toBe(`trucking:consignment:${d.id}`);
    expect(payload.buying).toEqual([]);
    // In the customer's words (Owl Council 3, S3): what the invoice prints.
    expect(payload.selling.map((l) => l.description)).toEqual([
      // Czech and English on a domestic lane (Test Council S12-Q4); it pinned the English alone.
      "TCZ2026000001 · Silniční doprava (následující pracovní den) / Road transport (next working day)",
      "TCZ2026000001 · Palivový příplatek / Fuel surcharge",
    ]);
    expect(rateService.rate).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ scope: "FTL", fromPostcode: "11000", toPostcode: "60200", serviceLevels: ["D1"], includeBuy: true }));
  });

  it("asks the delivery notice surcharge only for the delivery stop, not for a pick-up site's contact (Owl Council 3, S6)", async () => {
    await consignmentService.create(user, input({ pickup: stop({ avizaceRequired: true }), delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno", avizaceRequired: false }) }));
    expect(vi.mocked(rateService.rate).mock.calls.at(-1)![1].extras).toMatchObject({ avizace: false });
    store.consignments = [];
    await consignmentService.create(user, input({ delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno", avizaceRequired: true }) }));
    expect(vi.mocked(rateService.rate).mock.calls.at(-1)![1].extras).toMatchObject({ avizace: true });
  });

  it("creates a Road / Domestic job when the order has none", async () => {
    const d = await consignmentService.create(user, input({ shipmentId: null }));
    expect(d.jobNumber).toBe("CZ00000099");
    expect(shipments._internalShipmentCreateRoad).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER, pickupPostcode: "11000", deliveryPostcode: "60200", pickupDate: "2026-10-16", plannedDeliveryDate: "2026-10-19", loadType: "Full Load" }),
    );
  });

  it("books a consignment on a job opened long before: no cut-over day refuses an old job", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER, createdAt: "2020-01-01T10:00:00.000Z" }] } as never);
    await expect(consignmentService.create(user, input())).resolves.toMatchObject({ jobNumber: "CZ00000042" });
  });

  it("owes Shipments the booker's name on a job nobody handles, with the booking: it is sent again until it gets there (Council Outlay 16, D18)", async () => {
    const job = (personInCharge: string) => vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER, personInCharge }] } as never);
    job("jana@firma.cz");
    await consignmentService.create(user, input());
    expect(outboxOf("handled_by")).toEqual([]);
    job("");
    const booked = await consignmentService.create(user, input());
    expect(outboxOf("handled_by")).toMatchObject([{ consignmentId: booked.id, shipmentId: SHIPMENT, payload: {}, actingUserId: user.userID, actingRole: user.role }]);
    // Through the outbox only: never a call of its own that a Shipments that is down would lose.
    expect(shipments._internalShipmentRoadHandledBy).not.toHaveBeenCalled();
  });

  it("owes the booker's name on a job it made while the users could not be read, and only then (S29-0571)", async () => {
    await consignmentService.create(user, input({ shipmentId: null }));
    expect(outboxOf("handled_by")).toEqual([]);
    vi.mocked(shipments._internalShipmentCreateRoad).mockResolvedValue({ shipmentId: SHIPMENT, jobNumber: "CZ00000099", handledByUnread: true });
    const booked = await consignmentService.create(user, input({ shipmentId: null }));
    expect(outboxOf("handled_by")).toMatchObject([{ consignmentId: booked.id, shipmentId: SHIPMENT, actingUserId: user.userID }]);
  });

  it("refuses a job cancelled in Shipments: its cancel may have gone through while Trucking could not be asked", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ1", customerId: CUSTOMER, status: " Cancelled Shipment " }] } as never);
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({ code: "failed_precondition", message: "Job CZ1 is cancelled in Shipments" });
  });

  it("refuses a job of another customer", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ1", customerId: HAULIER }] } as never);
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("refuses a tariff price the engine cannot give, with its reason and what to do instead (User Council T2)", async () => {
    const r = rated(1, []);
    r.results[0]!.sell = { reason: "No zone for postcode 790 01" };
    vi.mocked(rateService.rate).mockResolvedValue(r);
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({ code: "failed_precondition", message: "No zone for postcode 790 01: use Agreed price instead" });
    r.results[0]!.sell = { reason: "No Standard LTL sell list" };
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({
      code: "failed_precondition",
      message: "No Standard LTL sell list: add a Standard sell tariff under Tariffs or use Agreed price",
    });
    expect(store.consignments).toHaveLength(0);
  });

  it("advises Agreed price only where the tariff cannot price, not where a figure is missing (mock council S6-3)", () => {
    for (const reason of [
      "No zone for postcode 790 01 in Standard LTL",
      "Standard LTL has no EXP prices",
      "Standard LTL has no STD price for zone Z3",
      "Above the top band — price on request",
      "Standard LTL has no version valid on 15 Oct 2026",
      "Neither Kovo LTL nor the Standard LTL sell list has a version valid on 15 Oct 2026",
      "No ČNB rate for EUR on 15 Oct 2026",
    ]) {
      expect(tariffRefusal(reason)).toBe(`${reason}: use Agreed price instead`);
    }
    expect(tariffRefusal("Nothing to charge: give the pallet places")).toBe("Nothing to charge: give the pallet places");
    expect(tariffRefusal("Nothing to charge: give the weight or size")).toBe("Nothing to charge: give the weight or size");
  });

  it("marks a price below the floor (saved, not refused)", async () => {
    vi.mocked(rateService.rate).mockResolvedValue(rated(10000, [9900]));
    const d = await consignmentService.create(user, input());
    expect(d).toMatchObject({ belowFloor: true, marginApproved: false });
    expect(d.needsAttention).toContain("Margin below the floor: needs a manager's approval");
  });

  const quote = (over: Record<string, unknown> = {}) => ({
    quote: {
      quoteNumber: "QCZ20261010001",
      customerId: CUSTOMER,
      status: "quoted",
      effectiveStatus: "quoted",
      validUntil: "2026-10-31",
      roadMargin: { needsApproval: false },
      data: {
        road: { fromPostcode: "110 00", toPostcode: "602 00", scope: "FTL" },
        roadPricing: {
          ratedAt: "2026-10-10T09:00:00.000Z",
          serviceLevel: "D2",
          sell: { tariffId: "t1", tariffName: "Alfa FTL", tariffVersionId: "v1", versionNo: 2, currency: "CZK", total: 15000, totalCzk: 15000 },
          buy: { haulierCustomerId: HAULIER, haulierName: "Bravo", tariffVersionId: "vb", versionNo: 1, currency: "CZK", total: 11000, totalCzk: 11000, preferred: true },
        },
        sellingLines: [
          { chargeCode: "road_freight", description: "Freight", qty: 1, unit: "trip", unitPrice: 15000, amount: 15000, currency: "CZK", tariffRef: "trucking:v1:D2" },
          { chargeCode: "customs", description: "Customs", amount: 900, currency: "CZK" },
        ],
      },
      ...over,
    },
  });

  it("takes the price of a road quote: its trucking lines, its buy estimate", async () => {
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote() as never);
    const d = await consignmentService.create(user, input({ quoteNumber: "QCZ20261010001", serviceLevel: null, price: { source: "QUOTE" } }));
    expect(d.sell).toMatchObject({ source: "QUOTE", total: 15000, tariffVersionId: "v1", serviceLevel: "D2" });
    expect(d.sell!.lines).toEqual([{ code: "road_freight", label: "Freight", qty: 1, unit: "trip", unitPrice: 15000, amount: 15000 }]);
    expect(d).toMatchObject({ serviceLevel: "D2", buyCzk: 11000, marginCzk: 4000 });
    expect(rateService.rate).not.toHaveBeenCalled();
  });

  it("an Express fixed date quote booked with no level of its own keeps the agreed day given: the level is the quote's", async () => {
    const data = quote().quote.data;
    const fixedQuote = quote({ data: { ...data, roadPricing: { ...data.roadPricing, serviceLevel: "EXP_FIXED" } } });
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue(fixedQuote as never);
    const asQuote = { quoteNumber: "QCZ20261010001", serviceLevel: null, price: { source: "QUOTE" as const } };
    // The day is still asked, once the quote says the level.
    await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ message: "Express fixed date needs the fixed delivery date agreed with the customer" });
    const d = await consignmentService.create(user, input({ ...asQuote, fixedDeliveryDate: "2026-10-21" }));
    expect(d).toMatchObject({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21", promisedFinal: true });
    // A quote of another level counts its own day: the one given is ignored.
    store.consignments = [];
    vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote() as never);
    expect((await consignmentService.create(user, input({ ...asQuote, fixedDeliveryDate: "2026-12-24" }))).promisedDate).toBe("2026-10-20");
  });

  it("refuses a quote of another customer, a lost one and one not priced from the tariffs", async () => {
    const asQuote = { quoteNumber: "QCZ20261010001", serviceLevel: null, price: { source: "QUOTE" as const } };
    vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(quote({ customerId: HAULIER }) as never);
    await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ message: "Quote QCZ20261010001 is for another customer" });
    vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(quote({ status: "lost", effectiveStatus: "lost" }) as never);
    await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ message: "Quote QCZ20261010001 is lost" });
    vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(quote({ data: {} }) as never);
    await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ code: "failed_precondition" });
  });

  describe("the booking matches the quote (Owl Council 3, S1 · S10, D21)", () => {
    const asQuote = { quoteNumber: "QCZ20261010001", price: { source: "QUOTE" as const } };
    const data = quote().quote.data;
    const withRoad = (road: Record<string, unknown>, over: Record<string, unknown> = {}) =>
      quote({ data: { ...data, road: { ...data.road, palletPlaces: 2, ldm: 1, weightKg: 800, cbm: 3, extras: { adr: false, tailLift: true, avizace: false, timeWindow: false, b2c: false, nonStackable: false }, ...road }, ...over } });

    it("refuses the quote's price for another level, a bigger load or an extra it did not sell", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(withRoad({}) as never);
      await expect(consignmentService.create(user, input({ ...asQuote, serviceLevel: "EXP_1000" }))).rejects.toMatchObject({ message: expect.stringMatching(/^Quote QCZ20261010001 is priced for D2: book it at that level/) });
      await expect(consignmentService.create(user, input({ ...asQuote, serviceLevel: null, load: load({ palletPlaces: 10, weightKg: 800, ldm: 1, cbm: 3 }) }))).rejects.toMatchObject({
        message: "The load is more than Quote QCZ20261010001 was priced for: pallet places 10 (quoted 2) - price it from the tariff, or quote it again",
      });
      await expect(consignmentService.create(user, input({ ...asQuote, serviceLevel: null, load: load({ palletPlaces: 2, weightKg: 800, ldm: 1, cbm: 3, nonStackable: true }) }))).rejects.toMatchObject({
        message: expect.stringContaining("does not include non-stackable goods"),
      });
      // The quote's level, its load or less, its tail lift: priced from it.
      const d = await consignmentService.create(user, input({ ...asQuote, serviceLevel: "D2", load: load({ palletPlaces: 1, weightKg: 500, ldm: 0.5, cbm: 1, tailLift: true }) }));
      expect(d.sell).toMatchObject({ source: "QUOTE", total: 15000 });
    });

    it("sets the quote's fuel line again by the loading month's index (D23)", async () => {
      const { tariffRepository } = await import("../repositories/tariff.repository");
      const { fuelIndexService } = await import("../services/fuelIndex.service");
      vi.mocked(tariffRepository.findVersion).mockResolvedValueOnce({ input: { surcharges: [{ code: "FUEL", calc: "FUEL_INDEX", value: 0, min: null, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } } } as never);
      vi.mocked(fuelIndexService.list).mockResolvedValueOnce([{ month: "2026-10", percent: 8 }] as never);
      const withFuel = quote({
        data: {
          ...data,
          sellingLines: [
            { chargeCode: "road_freight", description: "Road transport", qty: 1, unit: "trip", unitPrice: 15000, amount: 15000, currency: "CZK", tariffRef: "trucking:v1:D2" },
            { chargeCode: "road_fuel", description: "Fuel surcharge 6 %", qty: 15000, unit: "base", unitPrice: 0.06, amount: 900, currency: "CZK", tariffRef: "trucking:v1:D2" },
          ],
        },
      });
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(withFuel as never);
      const d = await consignmentService.create(user, input({ ...asQuote, serviceLevel: null }));
      // Worded as the quote's lines are on a domestic lane (Test Council S12-Q4); it pinned "Fuel surcharge 8 %".
      expect(d.sell!.lines.at(-1)).toMatchObject({ label: "Palivový příplatek 8 % / Fuel surcharge 8 %", amount: 1200 });
      expect(d.sell!.total).toBe(16200);
    });

    it("keeps a fuel line Sales changed by hand and says so in Needs attention (Test Council S12-Q1, S12-11)", async () => {
      const { tariffRepository } = await import("../repositories/tariff.repository");
      const { fuelIndexService } = await import("../services/fuelIndex.service");
      vi.mocked(tariffRepository.findVersion).mockResolvedValueOnce({ input: { surcharges: [{ code: "FUEL", calc: "FUEL_INDEX", value: 0, min: null, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } } } as never);
      vi.mocked(fuelIndexService.list).mockResolvedValueOnce([{ month: "2026-10", percent: 8 }] as never);
      // An all-in price: Sales set the fuel line to 0.
      const allIn = quote({
        data: {
          ...data,
          sellingLines: [
            { chargeCode: "road_freight", description: "Road transport", qty: 1, unit: "trip", unitPrice: 15000, amount: 15000, currency: "CZK", tariffRef: "trucking:v1:D2" },
            { chargeCode: "road_fuel", description: "Fuel surcharge 6 %", qty: 15000, unit: "base", unitPrice: 0.06, amount: 0, currency: "CZK", tariffRef: "trucking:v1:D2" },
          ],
        },
      });
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(allIn as never);
      const d = await consignmentService.create(user, input({ ...asQuote, serviceLevel: null }));
      expect(d.sell!.total).toBe(15000);
      expect(d.needsAttention).toContain("Quote price: the fuel surcharge was changed by hand on the quote and is kept as quoted, not set by the fuel index of the month of loading");
    });

    it("books a quote that left the loading metres at 0 at its price when its list charges per trip (Test Council S12-10)", async () => {
      const { tariffRepository } = await import("../repositories/tariff.repository");
      const perTrip = {
        rates: [{ serviceLevel: "D2", zoneCode: "1", bandId: "b", amount: 15000, priceType: "FLAT" }],
        bands: [{ id: "b", basis: "TRIP", fromExcl: 0, toIncl: null }],
        factors: { kgPerLdm: 1750, kgPerCbm: 333, kgPerPalletPlace: 700 },
        rounding: { moneyStep: 1, weightStepKg: 1 },
        surcharges: [],
      };
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(withRoad({ palletPlaces: 0, ldm: 0, weightKg: 22000, cbm: 0, extras: {} }) as never);
      const real = input({ ...asQuote, serviceLevel: null, load: load({ palletPlaces: 33, ldm: 13.6, weightKg: 22000, cbm: 80 }) });
      // The list not found: the quoted 0 caps, as before.
      await expect(consignmentService.create(user, real)).rejects.toMatchObject({ message: expect.stringContaining("loading metres 13.6 m (quoted 0 m)") });
      vi.mocked(tariffRepository.findVersion).mockResolvedValueOnce({ input: perTrip } as never);
      expect((await consignmentService.create(user, real)).sell).toMatchObject({ source: "QUOTE", total: 15000 });
    });

    it("carries the quote's margin approval when the margin is the same or better", async () => {
      const approval = { byUserId: "u-boss", byName: "boss@ourfuture.biz", at: "2026-10-10T10:00:00Z", reason: "Strategic lane", marginCzk: 500 };
      // 15,000 sell and 14,500 buy: 500 CZK, below the floor.
      const low = (marginApproval: unknown, buy = 14500) =>
        quote({ roadMargin: { needsApproval: false }, data: { ...data, marginApproval, roadPricing: { ...data.roadPricing, buy: { ...data.roadPricing.buy, total: buy, totalCzk: buy } } } });
      vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approval) as never);
      const ok = await consignmentService.create(user, input({ ...asQuote, serviceLevel: null }));
      // Named by the manager's display name (users mock), not the e-mail the quote keeps (TRC-0426).
      expect(ok).toMatchObject({ belowFloor: true, marginApproved: true, marginApproval: { byName: "Jana Nováková", reason: "Approved on quote QCZ20261010001: Strategic lane" } });
      expect(ok.needsAttention).not.toContain("Margin below the floor: needs a manager's approval");
      // Worse than approved: asked again.
      store.consignments = [];
      vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low({ ...approval, marginCzk: 600 }) as never);
      const again = await consignmentService.create(user, input({ ...asQuote, serviceLevel: null }));
      expect(again).toMatchObject({ belowFloor: true, marginApproved: false });
    });

    describe("never the booking's own people's approval (Test Council S8-03)", () => {
      const approvalBy = (byUserId: string) => ({ byUserId, byName: "Martin Vedoucí", at: "2026-10-10T10:00:00Z", reason: "Strategic lane", marginCzk: 500 });
      const low = (marginApproval: unknown) =>
        quote({ roadMargin: { needsApproval: false }, data: { ...data, marginApproval, roadPricing: { ...data.roadPricing, buy: { ...data.roadPricing.buy, total: 14500, totalCzk: 14500 } } } });

      it("a manager who approved the quote's margin and books it himself has not approved his booking: it waits for another manager", async () => {
        vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approvalBy(manager.userID)) as never);
        const own = await consignmentService.create(manager, input({ ...asQuote, serviceLevel: null }));
        expect(own).toMatchObject({ belowFloor: true, marginApproved: false, marginApproval: null });
        expect(own.needsAttention).toContain("Margin below the floor: needs a manager's approval");
        expect(row(own.id).marginApproval ?? null).toBeNull();
      });

      it("'Price again' from the quote does not carry the approval of the one who planned the live trip, or of the one who booked", async () => {
        const planner = "00000000-0000-0000-0000-0000000000a1";
        const booker = "00000000-0000-0000-0000-0000000000b2";
        // Booked by one person, its trip planned by another; the quote's margin was approved by the planner.
        const { c } = await seed({ createdByUserId: booker, quoteNumber: "QCZ20261010001" }, { trip: true });
        Object.assign(store.trips[0]!, { createdByUserId: planner, buyCzk: 14500 });
        const again = (version: number) => consignmentService.update(user, c.id, { ...input({ ...asQuote, serviceLevel: null }), version, reprice: true });

        vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approvalBy(planner)) as never);
        expect(await again(1)).toMatchObject({ belowFloor: true, marginApproved: false });
        vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approvalBy(booker)) as never);
        expect(await again(row(c.id).version)).toMatchObject({ belowFloor: true, marginApproved: false });
        // Another manager's approval of the quote still carries.
        vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approvalBy("u-boss")) as never);
        expect(await again(row(c.id).version)).toMatchObject({ belowFloor: true, marginApproved: true, marginApproval: { reason: "Approved on quote QCZ20261010001: Strategic lane" } });
      });

      it("'Price again' from the quote does not carry the approval of the manager who makes the edit: the last to price it (Test Council S8-Q1)", async () => {
        // Booked and planned by others; the manager editing it approved the quote's margin.
        const { c } = await seed({ createdByUserId: "00000000-0000-0000-0000-0000000000b2", quoteNumber: "QCZ20261010001" }, { trip: true });
        Object.assign(store.trips[0]!, { createdByUserId: "00000000-0000-0000-0000-0000000000a1", buyCzk: 14500 });
        vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(low(approvalBy(manager.userID)) as never);
        const edited = await consignmentService.update(manager, c.id, { ...input({ ...asQuote, serviceLevel: null }), version: 1, reprice: true });
        expect(edited).toMatchObject({ belowFloor: true, marginApproved: false, marginApproval: null });
        expect(row(c.id).marginApproval ?? null).toBeNull();
      });
    });
  });

  describe("only a quote that may price it (decision 10, C9)", () => {
    const asQuote = { quoteNumber: "QCZ20261010001", serviceLevel: null, price: { source: "QUOTE" as const } };
    const refused = async (over: Record<string, unknown>, message: string | RegExp) => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(quote(over) as never);
      await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ message: typeof message === "string" ? message : expect.stringMatching(message) });
    };
    const data = quote().quote.data;

    it("refuses a draft, an expired one, an unapproved low margin, another lane or scope", async () => {
      await refused({ status: "draft", effectiveStatus: "draft" }, /has not been sent to the customer/);
      // A replaced quote was sent - its revision is the one to price from now.
      await refused({ status: "replaced", effectiveStatus: "replaced", data: { ...data, replacedBy: "QCZ20261010001-R1" } }, "Quote QCZ20261010001 was replaced by its revision QCZ20261010001-R1: price from that one");
      await refused({ effectiveStatus: "expired" }, /is no longer valid/);
      await refused({ validUntil: "2026-10-14" }, "Quote QCZ20261010001 is no longer valid (valid until 2026-10-14)");
      await refused({ roadMargin: { needsApproval: true } }, "Quote QCZ20261010001 has a margin below the floor that no manager approved");
      await refused({ data: { ...data, road: { ...data.road, toPostcode: "700 30" } } }, /must have the same pick-up and delivery postcodes/);
      await refused({ data: { ...data, road: { ...data.road, scope: "LTL" } } }, "Quote QCZ20261010001 is priced for LTL, not FTL");
      await refused({ data: { ...data, road: undefined } }, /names no lane/);
      expect(store.consignments).toEqual([]);
    });

    it("a won quote prices it; a second consignment from the same quote is refused, a cancelled one frees it", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote({ status: "won", effectiveStatus: "won" }) as never);
      const first = await consignmentService.create(user, input(asQuote));
      await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({ code: "already_exists", message: `Quote QCZ20261010001 is already on consignment ${first.ref}: one consignment per quote` });
      // Repricing the same consignment from its own quote is not a second use.
      const again = await consignmentService.update(user, first.id, { ...input(asQuote), version: store.consignments[0]!.version, reprice: true });
      expect(again.sell).toMatchObject({ source: "QUOTE", total: 15000 });
      await consignmentService.cancel(manager, first.id, "Booked twice");
      expect((await consignmentService.create(user, input(asQuote))).sell).toMatchObject({ source: "QUOTE" });
    });

    it("stores the quote as Sales numbers it now, and prices one consignment whatever spelling of it is sent", async () => {
      // The quote has taken its Freight Mode letters; the user typed it without them.
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote({ quoteNumber: "QCZROAD20261010001", status: "won", effectiveStatus: "won" }) as never);
      const first = await consignmentService.create(user, input({ ...asQuote, shipmentId: undefined }));
      expect(store.consignments[0]!.quoteNumber).toBe("QCZROAD20261010001");
      // The job made for it names the quote as Sales does now too.
      expect(shipments._internalShipmentCreateRoad).toHaveBeenCalledWith(expect.objectContaining({ quoteNumber: "QCZROAD20261010001" }));
      await expect(consignmentService.create(user, input({ ...asQuote, quoteNumber: "QCZROAD20261010001" }))).rejects.toMatchObject({
        code: "already_exists",
        message: `Quote QCZROAD20261010001 is already on consignment ${first.ref}: one consignment per quote`,
      });
    });

    // T4: the rule holds whatever the consignment is priced by - an agreed price naming the quote
    // takes it as one priced from it does, in any letter form of its number.
    it("refuses an agreed-price consignment naming a quote another consignment is priced from, and the other way round", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote({ quoteNumber: "QCZROAD20261010001", status: "won", effectiveStatus: "won" }) as never);
      const manual = { price: { source: "MANUAL" as const, total: 400, currency: "EUR" as const, reason: "Agreed by phone" } };
      const fromQuote = await consignmentService.create(user, input(asQuote));
      await expect(consignmentService.create(user, input({ ...manual, quoteNumber: "QCZ20261010001" }))).rejects.toMatchObject({
        code: "already_exists",
        message: `Quote QCZ20261010001 is already on consignment ${fromQuote.ref}: one consignment per quote`,
      });
      await expect(consignmentService.create(user, input({ ...manual, quoteNumber: "QCZROAD20261010001" }))).rejects.toMatchObject({ code: "already_exists" });
      await consignmentService.cancel(manager, fromQuote.id, "Booked twice");

      const agreed = await consignmentService.create(user, input({ ...manual, quoteNumber: "QCZ20261010001" }));
      await expect(consignmentService.create(user, input(asQuote))).rejects.toMatchObject({
        code: "already_exists",
        message: `Quote QCZROAD20261010001 is already on consignment ${agreed.ref}: one consignment per quote`,
      });
      // Nor can another consignment take the quote by an edit; the consignment's own number stays its own.
      const other = await consignmentService.create(user, input(manual));
      const row = () => store.consignments.find((x) => x.id === other.id)!;
      await expect(consignmentService.update(user, other.id, { ...input({ ...manual, quoteNumber: "QCZROAD20261010001" }), version: row().version, reprice: false })).rejects.toMatchObject({ code: "already_exists" });
      const own = store.consignments.find((x) => x.id === agreed.id)!;
      await expect(consignmentService.update(user, agreed.id, { ...input({ ...manual, quoteNumber: "QCZ20261010001", pickupDate: "2026-10-19" }), version: own.version, reprice: false, promiseReason: "Customer asked" })).resolves.toMatchObject({ pickupDate: "2026-10-19" });
    });

    it("takes back the job it made when the consignment can't be saved (two bookings of one quote at once)", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote({ status: "won", effectiveStatus: "won" }) as never);
      vi.mocked(consignmentRepository.insert).mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { cause: { code: "23505", constraint: "trucking_consignment_quote_unique" } }));
      await expect(consignmentService.create(user, input({ ...asQuote, shipmentId: undefined }))).rejects.toMatchObject({ code: "already_exists", message: "Quote QCZ20261010001 is already on another consignment: one consignment per quote" });
      expect(shipments._internalShipmentRoadRetire).toHaveBeenCalledWith({ shipmentId: SHIPMENT }, { authData: { userID: user.userID, companyID: user.companyID, role: user.role } });
      expect(store.consignments).toEqual([]);
    });

    it("takes the total from the trucking lines as they stand (an amount edited by hand), not the tariff's", async () => {
      const edited = { ...data, sellingLines: [
        { chargeCode: "road_freight", description: "Freight", qty: 1, unit: "trip", unitPrice: 15000, amount: 13500, currency: "CZK", tariffRef: "trucking:v1:D2" },
        { chargeCode: "road_freight", description: "Fuel surcharge", qty: 1, unit: "", unitPrice: 1200, amount: 1200, currency: "CZK", tariffRef: "trucking:v1:D2" },
        { chargeCode: "customs", description: "Customs", amount: 900, currency: "CZK" },
      ] };
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(quote({ data: edited }) as never);
      const d = await consignmentService.create(user, input(asQuote));
      expect(d.sell).toMatchObject({ total: 14700, totalCzk: 14700, currency: "CZK" });
      expect(d.sell!.lines.map((l) => l.amount)).toEqual([13500, 1200]);
      expect(outboxOf("costs")[0]!.payload).toMatchObject({ selling: [expect.objectContaining({ amount: 13500, currency: "CZK" }), expect.objectContaining({ amount: 1200 })] });
    });

    it("keeps the lines' own currency (EUR at the quote's rate) and refuses mixed currencies", async () => {
      const eur = { ...data, roadPricing: { ...data.roadPricing, sell: { ...data.roadPricing.sell, currency: "EUR", total: 600, totalCzk: 15000 } }, sellingLines: [
        { chargeCode: "road_freight", description: "Freight", qty: 1, unit: "trip", unitPrice: 600, amount: 580, currency: "EUR", tariffRef: "trucking:v1:D2" },
      ] };
      const mixed = { ...data, sellingLines: [...data.sellingLines, { chargeCode: "road_freight", description: "Toll", amount: 40, currency: "EUR", tariffRef: "trucking:v1:D2" }] };
      await refused({ data: mixed }, "Quote QCZ20261010001 sells road transport in CZK and EUR: one currency only");
      vi.mocked(quotes.salesQuoteGet).mockResolvedValueOnce(quote({ data: eur }) as never);
      expect((await consignmentService.create(user, input(asQuote))).sell).toMatchObject({ currency: "EUR", total: 580, totalCzk: 14500 });
    });
  });

  it("takes an agreed price in EUR at the ČNB rate, with the reason", async () => {
    const d = await consignmentService.create(user, input({ price: { source: "MANUAL", total: 400, currency: "EUR", reason: "Agreed by phone" } }));
    expect(d.sell).toMatchObject({ source: "MANUAL", currency: "EUR", total: 400, totalCzk: 10000, overrideReason: "Agreed by phone" });
    expect(d.buyCzk).toBe(9000);
    await expect(consignmentService.create(user, input({ price: { source: "MANUAL", total: 400, currency: "EUR", reason: "" } }))).rejects.toMatchObject({
      code: "invalid_argument",
    });
  });
});

describe("stamps", () => {
  it("keeps the order: no pick-up before the transport order is sent", async () => {
    const { c } = await seed({}, { trip: true, sent: false });
    await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(consignmentService.stamp(user, c.id, "delivered", null)).rejects.toMatchObject({ message: "Stamp the pick-up first" });
  });

  it("stamps the pick-up once: status, trip in transit, event; a second stamp is 409 Already stamped", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    const d = await consignmentService.stamp(user, c.id, "pickedUp", null);
    expect(d.status).toBe("PICKED_UP");
    expect(d.stamps.pickedUp).toEqual({ at: "2026-10-15T10:00:00.000Z", by: "Jana Nováková" });
    expect(store.trips.find((t) => t.id === trip!.id)!.status).toBe("IN_TRANSIT");
    expect(eventsOf("stamp_set")).toHaveLength(1);
    await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toMatchObject({ code: "already_exists", message: "Already stamped" });
  });

  it("a sanctions hit on the haulier found after the send: only a manager stamps Confirmed or Picked up, with the reason (Test Council S10-Q1)", async () => {
    const { c } = await seed({}, { trip: true, sent: true });
    const hit = { parties: [{ id: HAULIER, companyName: "Bravo Trans", result: "match", screenedAt: new Date().toISOString() }] } as never;
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Bravo Trans: its sanctions screening found a match — only a manager stamps Picked up now, with the reason",
    });
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    await expect(consignmentService.stamp(manager, c.id, "pickedUp", null)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(row(c.id).pickedUpAt ?? null).toBeNull();
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce(hit);
    const d = await consignmentService.stamp(manager, c.id, "pickedUp", null, undefined, "Same name, another company: cleared with compliance by phone");
    expect(d.status).toBe("PICKED_UP");
    expect(eventsOf("consignment_updated").at(-1)!.payload).toMatchObject({
      summary: "Picked up stamped although Bravo Trans's sanctions screening found a match: Same name, another company: cleared with compliance by phone",
      facts: { screeningOverride: "match" },
    });
  });

  it("an unconfirmed order of a blocked haulier: never confirmed for it, and only a manager stamps what it took (Council Outlay 16, D25)", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { c } = await seed({}, { trip: true, sent: true });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      for (const who of [user, manager]) await expect(consignmentService.stamp(who, c.id, "confirmed", null)).rejects.toThrow(/is blocked and had not confirmed/);
      await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toThrow(/only a manager stamps Picked up now/);
      expect((await consignmentService.stamp(manager, c.id, "pickedUp", null)).status).toBe("PICKED_UP");
      expect(eventsOf("consignment_updated").at(-1)!.payload).toMatchObject({
        summary: "Picked up stamped by a manager although Bravo Trans is blocked and had not confirmed the order",
        facts: { blockedOverride: true },
      });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  // Re-review 2 of system-29: the confirmation our own change cleared stays on the order's copy - running work.
  it("an order of a blocked haulier that it confirmed before our own change: any user stamps Picked up, and no line says it never confirmed", async () => {
    const { haulierRepository } = await import("../repositories/haulier.repository");
    const { keepingConfirmation } = await import("../lib/orderCopies");
    const { c, trip } = await seed({}, { trip: true, sent: true });
    const copy = { id: "copy-1", at: "2026-10-15T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1 };
    Object.assign(store.trips.find((t) => t.id === trip!.id)!, keepingConfirmation({ orderCopies: [copy], confirmedAt: new Date("2026-10-15T08:30:00Z") }));
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true, insuranceValidTo: "2026-10-14" }));
    try {
      expect((await consignmentService.stamp(user, c.id, "pickedUp", null)).status).toBe("PICKED_UP");
      expect(eventsOf("consignment_updated").map((e) => (e.payload as { facts?: object }).facts ?? {})).not.toContainEqual(expect.objectContaining({ blockedOverride: true }));
      expect(JSON.stringify(eventsOf("consignment_updated"))).not.toMatch(/had not confirmed/);
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a vehicle change that asked for the order again while the stamp waited for the job: Confirmed and Picked up are refused, the trip's cleared confirmation stays cleared (Test Council review 26)", async () => {
    for (const kind of ["confirmed", "pickedUp"] as const) {
      resetStore();
      const { c, trip } = await seed({}, { trip: true, sent: true });
      // The trip as it is once the vehicle change committed (trip.service update): confirmation cleared, order to send again.
      const lock = vi.mocked(consignmentRepository.forShipmentLocked);
      const real = lock.getMockImplementation()!;
      lock.mockImplementationOnce(async (...args) => {
        Object.assign(store.trips.find((t) => t.id === trip!.id)!, { vehicleTypeCode: "van", orderChangedAt: new Date("2026-10-15T09:59:00Z"), orderChanges: ["vehicle"], confirmedAt: null, status: "ORDERED" });
        return real(...args);
      });
      await expect(consignmentService.stamp(user, c.id, kind, null)).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_SEND_FIRST });
      expect(store.trips.find((t) => t.id === trip!.id)).toMatchObject({ confirmedAt: null, status: "ORDERED" });
      expect(row(c.id)).toMatchObject({ confirmedAt: null, pickedUpAt: null, status: "ORDERED" });
      expect(eventsOf("stamp_set")).toEqual([]);
    }
  });

  it("a void works out the trip's status from the trip its lock returns: a confirmation recorded while it waited is not written back over (Test Council review 26)", async () => {
    // Picked up on a trip whose haulier's confirmation is not recorded yet (the booking's was stamped).
    const { c, trip } = await seed({ status: "PICKED_UP", confirmedAt: new Date("2026-10-15T07:00:00Z"), confirmedBy: "Jana", pickedUpAt: new Date("2026-10-15T09:00:00Z"), pickedUpBy: "Jana" }, { trip: true, sent: true });
    Object.assign(store.trips.find((t) => t.id === trip!.id)!, { status: "IN_TRANSIT" });
    // "Record confirmation…" commits while the void waits for the job: the trip is confirmed, the booking already was.
    const lock = vi.mocked(consignmentRepository.forShipmentLocked);
    const real = lock.getMockImplementation()!;
    lock.mockImplementationOnce(async (...args) => {
      Object.assign(store.trips.find((t) => t.id === trip!.id)!, { confirmedAt: new Date("2026-10-15T09:30:00Z"), confirmedVia: "USER", confirmedBy: "Petr" });
      return real(...args);
    });
    await consignmentService.voidStamp(manager, c.id, "pickedUp", "Stamped on the wrong booking");
    expect(row(c.id)).toMatchObject({ pickedUpAt: null, status: "CONFIRMED" });
    // Worked out from the copy read before (no confirmation), the trip went back to ORDERED.
    expect(store.trips.find((t) => t.id === trip!.id)).toMatchObject({ status: "CONFIRMED", confirmedVia: "USER" });
  });

  it("answers Already stamped when another stamp won the race (the guarded update touched no row)", async () => {
    const { c } = await seed({}, { trip: true, sent: true });
    const stale = structuredClone(row(c.id));
    row(c.id).pickedUpAt = new Date("2026-10-15T09:00:00Z");
    vi.mocked(consignmentRepository.find).mockResolvedValueOnce(stale);
    await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toMatchObject({ code: "already_exists", message: "Already stamped" });
  });

  it("allows a past time within 7 days, not a future one, and not a delivery before the pick-up", async () => {
    const { c } = await seed({ createdAt: new Date("2026-10-13T08:00:00Z") }, { trip: true, sent: true });
    await expect(consignmentService.stamp(user, c.id, "pickedUp", "2026-10-01T10:00:00Z")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(consignmentService.stamp(user, c.id, "pickedUp", "2026-10-15T12:00:00Z")).rejects.toMatchObject({ code: "invalid_argument" });
    await consignmentService.stamp(user, c.id, "pickedUp", "2026-10-15T08:00:00Z");
    await expect(consignmentService.stamp(user, c.id, "delivered", "2026-10-15T07:00:00Z")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("refuses a time before the consignment was booked, whoever stamps (Council Outlay 16, D32)", async () => {
    const { c } = await seed({ createdAt: new Date("2026-10-15T07:30:00Z") }, { trip: true, sent: true });
    for (const who of [user, manager]) {
      await expect(consignmentService.stamp(who, c.id, "pickedUp", "2026-10-15T07:00:00Z")).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("before the consignment was booked (15.10.2026 09:30") });
    }
    expect(row(c.id).pickedUpAt ?? null).toBeNull();
    await consignmentService.stamp(user, c.id, "pickedUp", "2026-10-15T07:30:00Z");
  });

  it("owes the job its actual delivery date when delivered", async () => {
    const { c } = await seed({ pickedUpAt: new Date("2026-10-15T06:00:00Z"), status: "PICKED_UP" }, { trip: true, sent: true });
    const d = await consignmentService.stamp(user, c.id, "delivered", null);
    expect(d.status).toBe("DELIVERED");
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ consignmentId: c.id, shipmentId: SHIPMENT, payload: { actualDeliveryDate: "2026-10-15" } })]);
  });

  it("a job with two deliveries gets its delivery date only once both are delivered, the last day; a void takes it away (Owl Council 3, F6 · S7)", async () => {
    const first = (await seed({ pickedUpAt: new Date("2026-10-15T06:00:00Z"), status: "PICKED_UP", createdAt: new Date("2026-10-13T08:00:00Z") }, { trip: true, sent: true })).c;
    const second = (await seed({ pickedUpAt: new Date("2026-10-15T06:30:00Z"), status: "PICKED_UP", createdAt: new Date("2026-10-13T08:00:00Z") }, { trip: true, sent: true })).c;
    await consignmentService.stamp(user, first.id, "delivered", "2026-10-15T08:00:00Z");
    expect(outboxOf("delivered")).toEqual([]);
    await consignmentService.stamp(user, second.id, "delivered", null);
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ payload: { actualDeliveryDate: "2026-10-15" } })]);
    await consignmentService.voidStamp(manager, second.id, "delivered", "Stamped on the wrong job");
    expect(outboxOf("delivered").at(-1)!.payload).toEqual({ actualDeliveryDate: "" });
  });

  it("a job delivered across month-end is dated by the last delivery and Needs attention says so", async () => {
    const early = (await seed({ pickedUpAt: new Date("2026-09-30T06:00:00Z"), deliveredAt: new Date("2026-09-30T12:00:00Z"), status: "DELIVERED" }, { trip: true, sent: true })).c;
    const late = (await seed({ pickedUpAt: new Date("2026-10-15T06:00:00Z"), status: "PICKED_UP" }, { trip: true, sent: true })).c;
    const d = await consignmentService.stamp(user, late.id, "delivered", null);
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ payload: { actualDeliveryDate: "2026-10-15" } })]);
    expect(d.notices).toEqual([expect.objectContaining({ code: "DELIVERED_ACROSS_MONTHS", text: expect.stringContaining("delivered in September 2026 and October 2026") })]);
    expect(row(early.id).notices ?? []).toEqual([]);
  });

  it("a cancel that leaves only delivered consignments dates the job", async () => {
    await seed({ pickedUpAt: new Date("2026-10-15T06:00:00Z"), deliveredAt: new Date("2026-10-15T08:00:00Z"), status: "DELIVERED" }, { trip: true, sent: true });
    const open = (await seed({}, { trip: true, sent: true })).c;
    await consignmentService.cancel(user, open.id, "Customer called it off");
    expect(outboxOf("delivered")).toEqual([expect.objectContaining({ payload: { actualDeliveryDate: "2026-10-15" } })]);
  });

  const delivered = { pickedUpAt: new Date("2026-10-14T06:00:00Z"), deliveredAt: new Date("2026-10-14T14:00:00Z"), status: "DELIVERED" as const };

  // Test Council S6-Q2 (b): this test used to let a manager stamp POD received with no file and no word why.
  it("POD received needs a POD document - or a manager, who says why there is no file; the history says so", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    await expect(consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" })).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "No POD file is uploaded: say in a few words why POD received is stamped without one (3 to 500 characters)",
    });
    const d = await consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN", reason: "Paper CMR kept in the office" });
    expect(d.stamps.podReceived).not.toBeNull();
    const stamped = eventsOf("stamp_set").at(-1)!.payload as { summary: string; reason?: string; facts: Record<string, unknown> };
    expect(stamped.summary).toContain("— without a POD file: Paper CMR kept in the office");
    expect(stamped).toMatchObject({ reason: "Paper CMR kept in the office", facts: { withoutFile: true } });
  });

  it("asks no reason when the POD file is on record, and does not call it file-less", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c1", consignmentId: c.id, kind: "POD" } as never);
    await consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN" });
    expect((eventsOf("stamp_set").at(-1)!.payload as { summary: string }).summary).not.toContain("without a POD file");
  });

  it("hands the POD on file to the job when it is stamped", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    store.documents.push({ consignmentId: c.id, kind: "POD", fileName: "pod.pdf", contentType: "application/pdf", sha256: "abc", storageKey: "k/1" } as never);
    await consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" });
    expect(outboxOf("pod")).toEqual([expect.objectContaining({ shipmentId: SHIPMENT, payload: expect.objectContaining({ fileName: "pod.pdf", sha256: "abc", storageKey: "k/1" }) })]);
  });

  it("hands over nothing when a manager stamps it with no file", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    await consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN", reason: "Paper CMR kept in the office" });
    expect(outboxOf("pod")).toEqual([]);
  });

  it("Billing: the last POD of the job makes every consignment ready to bill and owes the Billing step once", async () => {
    const a = await seed(delivered, { trip: true, sent: true });
    const b = await seed(delivered);
    await seed({ cancelledAt: new Date(), status: "CANCELLED" });
    store.documents.push({ consignmentId: a.c.id, kind: "POD" } as never, { consignmentId: b.c.id, kind: "POD" } as never);

    const first = await consignmentService.stamp(user, a.c.id, "podReceived", null, { condition: "CLEAN" });
    expect(first.status).toBe("POD_RECEIVED");
    expect(outboxOf("billing")).toHaveLength(0);

    const second = await consignmentService.stamp(user, b.c.id, "podReceived", null, { condition: "CLEAN" });
    expect(second.status).toBe("READY_TO_BILL");
    expect(row(a.c.id).status).toBe("READY_TO_BILL");
    expect(outboxOf("billing")).toEqual([expect.objectContaining({ shipmentId: SHIPMENT, payload: {} })]);
    expect(eventsOf("ready_to_bill")).toHaveLength(2);
  });

  it("voids a stamp (manager), last one first; a voided POD takes the job's others back to POD received", async () => {
    const a = await seed({ ...delivered, podReceivedAt: new Date("2026-10-14T15:00:00Z"), readyToBillAt: new Date(), status: "READY_TO_BILL" });
    const b = await seed({ ...delivered, podReceivedAt: new Date("2026-10-14T15:00:00Z"), readyToBillAt: new Date(), status: "READY_TO_BILL" });
    await expect(consignmentService.voidStamp(user, a.c.id, "podReceived", "Wrong file")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(consignmentService.voidStamp(manager, a.c.id, "delivered", "Wrong day")).rejects.toMatchObject({ message: "Void the later stamp first" });
    const d = await consignmentService.voidStamp(manager, a.c.id, "podReceived", "Wrong file");
    expect(d.status).toBe("DELIVERED");
    expect(d.stamps.podReceived).toBeNull();
    expect(row(b.c.id)).toMatchObject({ status: "POD_RECEIVED", readyToBillAt: null });
    // The void, the other consignment leaving ready to bill, and - the job was in Billing - the Needs attention note (Test Council S6-Q5 (b)).
    expect(eventsOf("stamp_voided")).toHaveLength(3);
  });

  it("a voided stamp takes back the fact of that very stamp; set again, it is a fact of its own", async () => {
    const { c } = await seed({}, { trip: true, sent: true });
    await consignmentService.stamp(user, c.id, "confirmed", null);
    // Any user voids the haulier's confirmation (D7); the later stamps stay a manager's.
    await consignmentService.voidStamp(user, c.id, "confirmed", "Wrong trip");
    vi.setSystemTime(new Date("2026-10-15T11:30:00Z"));
    await consignmentService.stamp(user, c.id, "confirmed", null);
    expect(outboxOf("stamp").map((r) => r.payload)).toEqual([
      { stamp: "confirmed", at: "2026-10-15T10:00:00.000Z" },
      { stamp: "confirmed", at: "2026-10-15T10:00:00.000Z", voided: true },
      { stamp: "confirmed", at: "2026-10-15T11:30:00.000Z" },
    ]);
  });

  // Two PODs of one job at the same moment each wrote their own consignment and then, in
  // settleBilling, locked all of the job's - each waiting for the other's: a deadlock. The job's
  // consignments are locked first now, in every transaction that stamps, voids or cancels.
  it("locks the job's consignments before it writes the stamp, the void or the cancel", async () => {
    const a = await seed(delivered, { trip: true, sent: true });
    await seed(delivered);
    const lockedBefore = (written: (values: Record<string, unknown>) => boolean) => {
      const writes = vi.mocked(consignmentRepository.update).mock;
      const at = writes.calls.findIndex((call) => written(call[3] as Record<string, unknown>));
      const locks = vi.mocked(consignmentRepository.forShipmentLocked).mock;
      return at >= 0 && locks.calls.some((call, i) => call[2] === SHIPMENT && locks.invocationCallOrder[i]! < writes.invocationCallOrder[at]!);
    };
    await consignmentService.stamp(manager, a.c.id, "podReceived", null, { condition: "CLEAN", reason: "Paper CMR kept in the office" });
    expect(lockedBefore((v) => !!v.podReceivedAt)).toBe(true);
    vi.clearAllMocks();
    await consignmentService.voidStamp(manager, a.c.id, "podReceived", "Wrong file");
    expect(lockedBefore((v) => "podReceivedAt" in v && v.podReceivedAt === null)).toBe(true);
    vi.clearAllMocks();
    // A plain stamp too: in one transaction the haulier's POD stamps the pick-up and delivery first.
    const open = await seed({}, { trip: true, sent: true });
    await consignmentService.stamp(user, open.c.id, "pickedUp", null);
    expect(lockedBefore((v) => !!v.pickedUpAt)).toBe(true);
    vi.clearAllMocks();
    await consignmentService.cancel(manager, (await seed()).c.id, "Not needed");
    expect(lockedBefore((v) => !!v.cancelledAt)).toBe(true);
  });

  it("a voided POD takes its fact off the job's timeline (the file stays in its Documents); a corrected one is a new fact", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    store.documents.push({ consignmentId: c.id, kind: "POD", fileName: "pod.pdf", contentType: "application/pdf", sha256: "abc", storageKey: "k/1" } as never);
    await consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" });
    await consignmentService.voidStamp(manager, c.id, "podReceived", "Wrong file");
    vi.setSystemTime(new Date("2026-10-15T11:30:00Z"));
    await consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" });
    expect(outboxOf("pod").map((r) => r.payload)).toEqual([
      expect.objectContaining({ sha256: "abc", stampedAt: "2026-10-15T10:00:00.000Z" }),
      { stampedAt: "2026-10-15T10:00:00.000Z", voided: true },
      expect.objectContaining({ sha256: "abc", stampedAt: "2026-10-15T11:30:00.000Z" }),
    ]);
  });
});

describe("cancel and margin approval", () => {
  it("is any user's (a dispatcher cancels - Owl Council 3, D7), with a reason, and refused after the pick-up", async () => {
    const { c } = await seed({}, { trip: true, sent: true });
    await expect(consignmentService.cancel(user, c.id, "")).rejects.toMatchObject({ code: "invalid_argument" });
    expect((await consignmentService.get(user, c.id)).permissions).toMatchObject({ canCancel: true, canVoidConfirmation: true, canVoidStamp: false });
    const d = await consignmentService.cancel(user, c.id, "Customer called");
    expect(d.status).toBe("CANCELLED");
    const picked = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
    expect((await consignmentService.get(user, picked.c.id)).permissions).toMatchObject({ canCancel: false, canVoidConfirmation: false });
    await expect(consignmentService.cancel(manager, picked.c.id, "Customer called")).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("nobody approves their own margin: not who booked the consignment, not who planned its trip (M2 · R6)", async () => {
    const OTHER = "00000000-0000-0000-0000-0000000000a7";
    const booker = await seed({ sellCzk: 10000, estBuyCzk: 9900, createdByUserId: USER });
    expect((await consignmentService.get(manager, booker.c.id)).permissions).toMatchObject({ canApproveMargin: false, ownMargin: true });
    await expect(consignmentService.approveMargin(manager, booker.c.id, "My customer")).rejects.toMatchObject({ code: "permission_denied", message: OWN_MARGIN });
    const planner = await seed({ sellCzk: 9100, estBuyCzk: 9000, createdByUserId: OTHER }, { trip: true, sent: true });
    store.trips.find((t) => t.id === planner.trip!.id)!.createdByUserId = USER;
    await expect(consignmentService.approveMargin(manager, planner.c.id, "I chose this haulier")).rejects.toMatchObject({ message: OWN_MARGIN });
    // Another manager approves it.
    const other = { ...manager, userID: OTHER.replace("a7", "a8") };
    expect((await consignmentService.get(other, planner.c.id)).permissions).toMatchObject({ ownMargin: false });
    const d = await consignmentService.approveMargin(other, planner.c.id, "I chose this haulier");
    expect(d.marginApproved).toBe(true);
  });

  it("nor who last changed its price: a manager who lowered the agreed price does not approve the margin that caused (Test Council S8-Q1)", async () => {
    const BOOKER = "00000000-0000-0000-0000-0000000000a7";
    const OTHER = "00000000-0000-0000-0000-0000000000a8";
    const { c } = await seed({ sellCzk: 9100, estBuyCzk: 9000, createdByUserId: BOOKER });
    // The manager's own edit of the agreed price, as the history keeps it.
    store.events.push({ id: "e-price", at: new Date("2026-10-15T09:30:00Z"), kind: "consignment_updated", consignmentId: c.id, tripId: null, byUserId: USER, byName: "Jana Nováková", payload: { changes: { sell: { before: null, after: null } }, summary: "Agreed price changed" } } as never);
    expect((await consignmentService.get(manager, c.id)).permissions).toMatchObject({ canApproveMargin: false, ownMargin: true });
    await expect(consignmentService.approveMargin(manager, c.id, "Fine by me")).rejects.toMatchObject({ code: "permission_denied", message: OWN_MARGIN });
    // An edit that did not touch the price is nobody's own margin; a later price change by someone else frees the first.
    const other = { ...manager, userID: OTHER };
    expect((await consignmentService.get(other, c.id)).permissions).toMatchObject({ canApproveMargin: true, ownMargin: false });
    const d = await consignmentService.approveMargin(other, c.id, "Strategic customer");
    expect(d.marginApproved).toBe(true);
    // The approval line names who approved and who booked (S8-Q2): the history shows two logins of one person.
    expect(eventsOf("margin_approved").at(-1)!.payload).toMatchObject({ summary: expect.stringMatching(/approved below the floor by Jana Nováková \(booked by Jana Nováková\): Strategic customer$/) });
  });

  it("a booking cancelled after the haulier confirmed its trip asks a manager for the cancellation charges (Test Council S8-Q3)", async () => {
    const { c, trip } = await seed({ confirmedAt: new Date("2026-10-15T09:00:00Z"), status: "CONFIRMED" }, { trip: true, sent: true });
    Object.assign(store.trips[0]!, { confirmedAt: new Date("2026-10-15T09:00:00Z"), status: "CONFIRMED" });
    const d = await consignmentService.cancel(user, c.id, "Customer called it off");
    expect(d.notices).toEqual([expect.objectContaining({ key: `cancel-charges:${trip!.id}`, code: "CANCELLED_AFTER_CONFIRM" })]);
    expect(d.needsAttention[0]).toContain("a manager records the cancellation charges on the trip");
    // One whose haulier had not confirmed asks nothing.
    const plain = await seed({}, { trip: true, sent: true });
    expect((await consignmentService.cancel(user, plain.c.id, "Customer called it off")).notices).toEqual([]);
  });

  it("names the hauliers taken off the booking, so Plan trip does not offer one first again (Test Council S8-12)", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    expect((await consignmentService.get(user, c.id)).takenOff).toEqual([]);
    // The swap's line in the history, as the trip's cancel writes it (customerId = the haulier).
    const summary = "Bravo Trans taken off trip LCZ2026000001 to swap the haulier (the haulier let us down): No truck on Monday";
    store.events.push({ id: "e-swap", at: new Date("2026-10-15T09:00:00Z"), kind: "trip_cancelled", consignmentId: c.id, tripId: trip!.id, customerId: HAULIER, byUserId: USER, byName: "Jana Nováková", payload: { changes: {}, summary } } as never);
    expect((await consignmentService.get(user, c.id)).takenOff).toEqual([{ haulierCustomerId: HAULIER, at: "2026-10-15T09:00:00.000Z", summary }]);
  });

  it("cancels the trip too, revokes the link and removes both sides' Trucking cost lines", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    store.links.push({ tripId: trip!.id, revokedAt: null } as never);
    const d = await consignmentService.cancel(manager, c.id, "Customer called");
    expect(d.status).toBe("CANCELLED");
    expect(store.trips[0]!.status).toBe("CANCELLED");
    expect(store.links[0]!.revokedAt).not.toBeNull();
    expect(outboxOf("costs").map((r) => r.payload)).toEqual([
      { sourceRef: `trucking:consignment:${c.id}`, buying: [], selling: [], differenceLabel: `${c.ref} · Price change after invoice` },
      { sourceRef: `trucking:trip:${trip!.id}`, buying: [], selling: [] },
    ]);
  });

  it("cancelling the job's last consignment without POD makes the others ready to bill", async () => {
    const done = await seed({ pickedUpAt: new Date("2026-10-14T06:00:00Z"), deliveredAt: new Date("2026-10-14T09:00:00Z"), podReceivedAt: new Date("2026-10-14T10:00:00Z"), podCheckedAt: new Date("2026-10-14T10:30:00Z"), status: "POD_RECEIVED" });
    const open = await seed();
    await consignmentService.cancel(manager, open.c.id, "Not needed");
    expect(row(done.c.id).status).toBe("READY_TO_BILL");
    expect(outboxOf("billing")).toHaveLength(1);
  });

  it("approves a margin below the floor once (manager); then the gate is open", async () => {
    const { c } = await seed({ sellCzk: 10000, estBuyCzk: 9900 });
    await expect(consignmentService.approveMargin(user, c.id, "Strategic customer")).rejects.toMatchObject({ code: "permission_denied" });
    const d = await consignmentService.approveMargin(manager, c.id, "Strategic customer");
    expect(d).toMatchObject({ belowFloor: true, marginApproved: true, marginApproval: { byName: "Jana Nováková", reason: "Strategic customer", marginCzk: 100 } });
    await expect(consignmentService.approveMargin(manager, c.id, "Again")).rejects.toMatchObject({ message: "This margin is already approved" });
    const fine = await seed({ sellCzk: 12000, estBuyCzk: 9000 });
    await expect(consignmentService.approveMargin(manager, fine.c.id, "No need")).rejects.toMatchObject({ message: "The margin is not below the floor" });
  });

  describe("Not at this price (Owl Council 4, F7)", () => {
    const HANDLER = "00000000-0000-0000-0000-0000000000b1";
    const low = (over: object = {}) => seed({ sellCzk: 10000, estBuyCzk: 9900, createdByUserId: "00000000-0000-0000-0000-0000000000a7", ...over });
    const kinds = async (id: string) => (await consignmentService.judgedInWork(manager)).judged.find((j) => j.item.id === id)!.signals.map((s) => s.kind);

    it("is a manager's, with a reason, never of their own booking; the booker and the job's Handled By are told", async () => {
      vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER, personInCharge: "Petr@x.cz" }] } as never);
      vi.mocked(companyUsers).mockResolvedValue([{ id: HANDLER, email: "petr@x.cz", displayName: "Petr", role: "user" }]);
      const { c } = await low();
      await expect(consignmentService.refuseMargin(user, c.id, "Too low")).rejects.toMatchObject({ code: "permission_denied" });
      await expect(consignmentService.refuseMargin(manager, c.id, " ")).rejects.toMatchObject({ code: "invalid_argument" });
      const own = await low({ createdByUserId: USER });
      await expect(consignmentService.refuseMargin(manager, own.c.id, "Too low")).rejects.toMatchObject({ message: OWN_MARGIN });
      const d = await consignmentService.refuseMargin(manager, c.id, "Too low");
      expect(d).toMatchObject({ belowFloor: true, marginApproved: false, marginRefused: true, marginRefusal: { reason: "Too low", marginCzk: 100 }, marginFloorCzk: 800 });
      expect(eventsOf("margin_refused").at(-1)!.payload).toMatchObject({ reason: "Too low", answer: { title: `Margin refused · ${c.ref}`, to: expect.arrayContaining(["00000000-0000-0000-0000-0000000000a7", HANDLER]) } });
      expect((eventsOf("margin_refused").at(-1)!.payload as { answer?: object }).answer).not.toHaveProperty("handlersUnread");
      await expect(consignmentService.refuseMargin(manager, c.id, "Again")).rejects.toMatchObject({ message: "This margin is already refused" });
    });

    it("is given all the same when the job's Handled By cannot be read", async () => {
      const { c } = await low();
      vi.mocked(companyUsers).mockRejectedValueOnce(new Error("auth is down"));
      vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER, personInCharge: "petr@x.cz" }] } as never);
      expect((await consignmentService.refuseMargin(manager, c.id, "Too low")).marginRefused).toBe(true);
      // Not silently: the answer says its Handled By was not told, and the Answered list shows it.
      expect((eventsOf("margin_refused").at(-1)!.payload as { answer?: object }).answer).toMatchObject({ to: ["00000000-0000-0000-0000-0000000000a7"], handlersUnread: true });
    });

    it("waits for the desk, not for a manager, until the margin is better or a note asks again", async () => {
      const { c } = await low();
      expect(await kinds(c.id)).toContain("margin_below_floor");
      await consignmentService.refuseMargin(manager, c.id, "Too low");
      expect(await kinds(c.id)).toContain("margin_refused");
      expect(await kinds(c.id)).not.toContain("margin_below_floor");
      await consignmentService.askMarginAgain(user, c.id, "Key customer");
      expect(row(c.id).marginRefusal).toMatchObject({ reason: "Too low", askedAgainAt: expect.any(String) });
      expect(await kinds(c.id)).toContain("margin_below_floor");
      // Asked already: a changed note asks nothing more, and does not make it new.
      const asked = row(c.id).marginRefusal;
      await consignmentService.askMarginAgain(user, c.id, "Key customer, please");
      expect(row(c.id).marginRefusal).toEqual(asked);
      const better = await low();
      await consignmentService.refuseMargin(manager, better.c.id, "Too low");
      row(better.c.id).estBuyCzk = 9700;
      expect(await kinds(better.c.id)).toContain("margin_below_floor");
    });

    it("can be approved after all: the refusal is gone", async () => {
      const { c } = await low();
      await consignmentService.refuseMargin(manager, c.id, "Too low");
      expect(await consignmentService.approveMargin(manager, c.id, "The customer is worth it")).toMatchObject({ marginApproved: true, marginRefused: false, marginRefusal: null });
    });
  });
});

// Test Council review 26: the page's margin missed what the Reports count - a claim accepted against the haulier, a
// cancelled truck's charges - as it was worked out from the live trip and its legs only.
describe("the page's margin counts the claims accepted and the cancelled trucks' charges", () => {
  const snapshot = (total: number) => ({ source: "MANUAL", tariffId: null, tariffVersionId: null, versionNo: null, tariffName: "", serviceLevel: "D1", currency: "CZK", total, totalCzk: total, lines: [], ratedAt: "", overrideReason: "Agreed" }) as never;

  it("a claim accepted against the trip comes off its price; a cancelled truck's charges come on both sides", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    Object.assign(store.trips[0]!, { buy: snapshot(9_000) });
    expect(await consignmentService.get(user, c.id)).toMatchObject({ sellCzk: 12_000, buyCzk: 9_000, marginCzk: 3_000 });
    // Decided before claims went to the job's claims file: taken off as accepted (lib/haulierClaims).
    const { exceptionRepository } = await import("../repositories/exception.repository");
    await exceptionRepository.insert(TX as never, { companyId: COMPANY, consignmentId: c.id, kind: "DAMAGE", decision: "CLAIM_HAULIER", amount: 1_000, currency: "CZK", claimTargetKind: "TRIP", claimTargetId: trip!.id, claimFiled: false });
    expect(await consignmentService.get(user, c.id)).toMatchObject({ sellCzk: 12_000, buyCzk: 8_000, marginCzk: 4_000 });
    await tripRepository.insert(TX, {
      companyId: COMPANY,
      ref: "LCZ2026000002",
      haulierCustomerId: HAULIER,
      haulierName: "Bravo Trans",
      plannedPickupDate: "2026-10-16",
      status: "CANCELLED",
      cancelledAt: new Date("2026-10-14T09:00:00Z"),
      charges: { kind: "CANCELLED", haulier: { amount: 2_500, currency: "CZK", amountCzk: 2_500 }, customer: { amount: 3_000, currency: "CZK", amountCzk: 3_000 }, reason: "Called off late", by: "Jana", at: "", consignmentId: c.id, consignmentRef: c.ref } as never,
    });
    expect(await consignmentService.get(user, c.id)).toMatchObject({ sellCzk: 15_000, buyCzk: 10_500, marginCzk: 4_500 });
    // The worklist says the same.
    expect((await consignmentService.list(user, {})).consignments.find((x) => x.id === c.id)).toMatchObject({ sellCzk: 15_000, buyCzk: 10_500 });
  });
});

describe("buy: real once a haulier invoice is approved", () => {
  it("shows the estimate until an approved invoice covers the trip, then its real cost and number (as the Reports count it)", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    expect(await consignmentService.get(user, c.id)).toMatchObject({ buyCzk: 9000, buyReal: false, buyInvoiceNumbers: [], marginCzk: 3000 });
    store.realCosts = [{ legId: "leg-1", consignmentId: c.id, tripId: trip!.id, realCzk: 7500.5, invoiceNumber: "TEST-PINV-001" }];
    const real = { buyCzk: 7500.5, buyReal: true, buyInvoiceNumbers: ["TEST-PINV-001"], marginCzk: 4499.5 };
    expect(await consignmentService.get(user, c.id)).toMatchObject(real);
    expect((await consignmentService.list(user, {})).consignments[0]).toMatchObject(real);
  });

  it("ignores an invoice of a trip the consignment is no longer on", async () => {
    const { c } = await seed({}, { trip: true, sent: true });
    store.realCosts = [{ legId: "leg-1", consignmentId: c.id, tripId: "old-trip", realCzk: 100, invoiceNumber: "TEST-PINV-002" }];
    expect(await consignmentService.get(user, c.id)).toMatchObject({ buyCzk: 9000, buyReal: false, buyInvoiceNumbers: [] });
  });

  it("judges a margin approval with the real cost", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    store.realCosts = [{ legId: "leg-1", consignmentId: c.id, tripId: trip!.id, realCzk: 11900, invoiceNumber: "TEST-PINV-003" }];
    const d = await consignmentService.approveMargin(manager, c.id, "Haulier charged waiting time");
    expect(d).toMatchObject({ buyCzk: 11900, belowFloor: true, marginApproved: true, marginApproval: { marginCzk: 100 } });
  });
});

describe("sanctions screening (Owl Council 3, C7)", () => {
  it("refuses to book a customer the screening found, and warns before the pick-up when one is not screened", async () => {
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce({ parties: [{ id: CUSTOMER, companyName: "Alfa", result: "match", screenedAt: new Date().toISOString() }] } as never);
    await expect(consignmentService.create(user, input())).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("its sanctions screening found a match") });
    const { c } = await seed({}, { trip: true });
    vi.mocked(customers._internalScreeningOf).mockResolvedValueOnce({ parties: [] } as never);
    const [item] = (await consignmentService.list(user, {})).consignments.filter((x) => x.id === c.id);
    expect(item!.needsAttention).toEqual(expect.arrayContaining(["Customer: not screened against the sanctions lists", "Bravo Trans: not screened against the sanctions lists"]));
  });
});

describe("update", () => {
  const fields = (over: Record<string, unknown> = {}) => ({ ...input(), price: { source: "TARIFF" as const }, version: 1, reprice: false, ...over });

  it("refuses a stale version", async () => {
    const { c } = await seed();
    await expect(consignmentService.update(user, c.id, fields({ version: 7 }))).rejects.toMatchObject({ code: "aborted" });
  });

  it("after the pick-up only notes and references may change", async () => {
    const { c } = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
    const same = { delivery: stop({ city: "Brno", postcode: "602 00" }) };
    await expect(consignmentService.update(user, c.id, fields({ ...same, load: load({ weightKg: 6000 }) }))).rejects.toMatchObject({ code: "failed_precondition" });
    const d = await consignmentService.update(user, c.id, fields({ delivery: stop({ city: "Brno", postcode: "602 00", notes: "Gate 4", reference: "PO-9" }) }));
    expect(d.delivery).toMatchObject({ notes: "Gate 4", reference: "PO-9", id: "s2" });
  });

  it("keeps an ADR class stored before the class list was checked, refusing only a new class the ADR does not have", async () => {
    const doc = { adr: true, adrUn: "0336", adrPackingGroup: "" as const, adrShippingName: "FIREWORKS", adrTunnelCode: "E", adrQuantity: "10 boxes" };
    const { c } = await seed({ pickedUpAt: new Date(), status: "PICKED_UP", load: load({ ...doc, adrClass: "1.4X" }) });
    const delivery = stop({ city: "Brno", postcode: "602 00", notes: "Gate 4" });
    const d = await consignmentService.update(user, c.id, fields({ delivery, load: load({ ...doc, adrClass: "1.4x" }) }));
    expect(d.delivery).toMatchObject({ notes: "Gate 4" });
    await expect(consignmentService.update(user, c.id, fields({ delivery, version: row(c.id).version, load: load({ ...doc, adrClass: "1.4Q" }) }))).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringContaining("The ADR class must be one of"),
    });
  });

  it("a change after the order was sent clears the haulier's confirmation and asks to send it again (Owl Council 3, R5 · S2)", async () => {
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    const { c, trip } = await seed({ confirmedAt, confirmedBy: "Bravo dispatch", status: "CONFIRMED" }, { trip: true, sent: true });
    Object.assign(store.trips[0]!, { confirmedAt, confirmedVia: "LINK", confirmedBy: "Bravo dispatch", status: "CONFIRMED" });
    const d = await consignmentService.update(user, c.id, fields({ load: load({ weightKg: 22000 }) }));
    expect(store.trips[0]).toMatchObject({ confirmedAt: null, confirmedVia: null, status: "ORDERED" });
    expect(store.trips[0]!.orderChanges).toContain("load");
    expect(row(c.id)).toMatchObject({ confirmedAt: null, status: "ORDERED" });
    expect(d.needsAttention.some((r) => r.startsWith("Changed after the transport order was sent") && r.includes("load"))).toBe(true);
    // The confirmation leaves the job's timeline, as a voided one does.
    expect(outboxOf("stamp").map((r) => r.payload)).toContainEqual({ stamp: "confirmed", at: confirmedAt.toISOString(), voided: true });
    expect(eventsOf("consignment_updated").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("to be sent again and the haulier's confirmation is cleared") });
    void trip;
  });

  describe("a quote's price kept on an edit (Test Council S12-03)", () => {
    const NUMBER = "QCZ20261010001";
    const fromQuote = { source: "QUOTE", total: 12000, totalCzk: 12000, currency: "CZK", serviceLevel: "D1", lines: [], overrideReason: null } as never;
    // The quote as Sales holds it: 4 pallets, 1,500 kg, next day, no extras. It has expired since the booking.
    const sold = (road: Record<string, unknown> = {}) => ({
      quote: {
        quoteNumber: NUMBER,
        customerId: CUSTOMER,
        status: "quoted",
        effectiveStatus: "expired",
        validUntil: "2026-10-01",
        roadMargin: { needsApproval: false },
        data: {
          road: { fromPostcode: "110 00", toPostcode: "602 00", scope: "FTL", palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6, extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: false }, ...road },
          roadPricing: { serviceLevel: "D1", serviceLabel: "+1 working day", sell: { tariffVersionId: "v1" } },
        },
      },
    });
    const small = load({ palletPlaces: 4, ldm: 2, weightKg: 1500, cbm: 6 });
    const booked = () => seed({ quoteNumber: NUMBER, sell: fromQuote, sellCzk: 12000, load: small });
    const edit = (over: Record<string, unknown> = {}) => fields({ quoteNumber: NUMBER, price: { source: "QUOTE" as const }, load: small, ...over });
    const away = 'switch the sell price to "From the tariff" and tick "Price again", or give an agreed price';

    it("refuses a bigger load, a faster level or a new extra while the quote's price is kept", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(sold() as never);
      const { c } = await booked();
      await expect(consignmentService.update(user, c.id, edit({ load: load({ palletPlaces: 18, ldm: 2, weightKg: 9000, cbm: 6 }) }))).rejects.toMatchObject({
        code: "failed_precondition",
        message: `The load is more than Quote ${NUMBER} was priced for: pallet places 18 (quoted 4), weight 9000 kg (quoted 1500 kg) - ${away}`,
      });
      await expect(consignmentService.update(user, c.id, edit({ serviceLevel: "EXP_1200" }))).rejects.toMatchObject({
        message: `Quote ${NUMBER} is priced for +1 working day: keep that level, or ${away}`,
      });
      await expect(consignmentService.update(user, c.id, edit({ load: { ...small, tailLift: true } }))).rejects.toMatchObject({ message: `Quote ${NUMBER} does not include a tail lift: ${away}` });
      // Another delivery postcode is another lane.
      await expect(consignmentService.update(user, c.id, edit({ delivery: stop({ city: "Plzeň", postcode: "301 00" }) }))).rejects.toMatchObject({
        message: expect.stringContaining(`Quote ${NUMBER} is for 110 00 → 602 00`),
      });
      // Nothing was saved, and the stored price is as it was.
      expect(row(c.id)).toMatchObject({ version: 1, sellCzk: 12000, serviceLevel: "D1" });
      expect(row(c.id).load).toMatchObject({ palletPlaces: 4, weightKg: 1500 });
    });

    it("lets through an edit inside what the quote sold, also after the quote expired, and one that does not touch it without asking Sales", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(sold() as never);
      const { c } = await booked();
      // Notes, a contact to call at the pick-up, another pick-up day: the quote is not read.
      await consignmentService.update(user, c.id, edit({ pickupDate: "2026-10-19", pickup: { ...stop(), notes: "Ramp 2", avizaceRequired: true } }));
      expect(quotes.salesQuoteGet).not.toHaveBeenCalled();
      expect(row(c.id)).toMatchObject({ pickupDate: "2026-10-19", sellCzk: 12000 });
      // A smaller load: read again, inside the quote, saved at the quote's price although the quote has expired.
      await consignmentService.update(user, c.id, edit({ version: 2, pickupDate: "2026-10-19", pickup: { ...stop(), notes: "Ramp 2", avizaceRequired: true }, load: { ...small, weightKg: 1200 } }));
      expect(quotes.salesQuoteGet).toHaveBeenCalledTimes(1);
      expect(row(c.id).load).toMatchObject({ weightKg: 1200 });
      expect(row(c.id).sell).toMatchObject({ source: "QUOTE", total: 12000 });
    });

    it("is not asked when the edit prices again, nor for a tariff or an agreed price", async () => {
      vi.mocked(quotes.salesQuoteGet).mockResolvedValue(sold() as never);
      const { c } = await booked();
      // Priced again from the tariff: the bigger load is the tariff's to price.
      const d = await consignmentService.update(user, c.id, fields({ load: load({ palletPlaces: 18, ldm: 2, weightKg: 9000, cbm: 6 }), reprice: true }));
      expect(d.sell).toMatchObject({ source: "TARIFF" });
      expect(quotes.salesQuoteGet).not.toHaveBeenCalled();
      // A tariff price that only names a quote keeps its older rule (the stored price stays).
      const { c: other } = await seed({ quoteNumber: NUMBER });
      await consignmentService.update(user, other.id, fields({ quoteNumber: NUMBER, load: load({ weightKg: 22000 }) }));
      expect(quotes.salesQuoteGet).not.toHaveBeenCalled();
    });

    it("says so when the quote is gone", async () => {
      const { APIError } = await import("encore.dev/api");
      vi.mocked(quotes.salesQuoteGet).mockRejectedValue(APIError.notFound("quote not found"));
      const { c } = await booked();
      await expect(consignmentService.update(user, c.id, edit({ load: { ...small, tailLift: true } }))).rejects.toMatchObject({
        code: "failed_precondition",
        message: `Quote ${NUMBER}, which priced this consignment, is no longer found: ${away}`,
      });
    });
  });

  describe("read back as Postgres stores it (Test Council S8-01)", () => {
    // A jsonb object comes back with its keys in Postgres' own order - shorter keys first, then by
    // their bytes - never the order the server wrote them in.
    const asStored = <T extends object>(o: T): T =>
      Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))) as T;
    const storedOrder = (id: string) => {
      const r = row(id);
      Object.assign(r, { pickup: asStored(r.pickup), delivery: asStored(r.delivery), load: asStored(r.load) });
      // The test's own premise: the keys really are in another order than the server builds them in
      expect(Object.keys(r.pickup)).not.toEqual(Object.keys({ ...stop(), id: "", kind: "", actualArrival: null, actualDeparture: null }));
    };
    const sameDelivery = { delivery: stop({ city: "Brno", postcode: "602 00" }) };
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    const sentAndConfirmed = async () => {
      // promisedTime null, as the database holds a column nobody filled
      const { c } = await seed({ confirmedAt, confirmedBy: "Bravo dispatch", status: "CONFIRMED", promisedTime: null }, { trip: true, sent: true });
      Object.assign(store.trips[0]!, { confirmedAt, confirmedVia: "LINK", confirmedBy: "Bravo dispatch", status: "CONFIRMED" });
      storedOrder(c.id);
      return c;
    };

    it("a save with nothing changed writes nothing: the haulier's confirmation stands", async () => {
      const c = await sentAndConfirmed();
      await consignmentService.update(user, c.id, fields(sameDelivery));
      expect(row(c.id)).toMatchObject({ confirmedAt, status: "CONFIRMED", version: 1 });
      expect(store.trips[0]).toMatchObject({ confirmedAt, confirmedVia: "LINK", status: "CONFIRMED" });
      expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
      expect(eventsOf("consignment_updated")).toHaveLength(0);
      expect(outboxOf("stamp")).toHaveLength(0);
    });

    it("a new delivery reference is saved and names the unloading details only - never the loading place, never 'place' (S8-07)", async () => {
      const c = await sentAndConfirmed();
      await consignmentService.update(user, c.id, fields({ delivery: stop({ city: "Brno", postcode: "602 00", reference: "PO-4711" }) }));
      expect(row(c.id).delivery).toMatchObject({ reference: "PO-4711" });
      expect(Object.keys((eventsOf("consignment_updated").at(-1)!.payload as { changes: object }).changes)).toEqual(["delivery"]);
      // The order prints the reference, so it is to be sent again - named as details, not as a new address
      expect(store.trips[0]!.orderChanges).toEqual(["unloading details"]);
    });

    it("after the pick-up the notes and references are saved, anything else is still refused", async () => {
      const { c } = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
      storedOrder(c.id);
      const d = await consignmentService.update(user, c.id, fields({ delivery: stop({ city: "Brno", postcode: "602 00", notes: "Gate 4", reference: "PO-9" }) }));
      expect(d.delivery).toMatchObject({ notes: "Gate 4", reference: "PO-9", id: "s2" });
      storedOrder(c.id);
      await expect(consignmentService.update(user, c.id, fields({ ...sameDelivery, version: 2, load: load({ weightKg: 6000 }) }))).rejects.toMatchObject({
        message: "After the pick-up only notes and references can change",
      });
    });
  });

  describe("a change after the order went out (Test Council S10-01, S8-07, S10-14)", () => {
    const confirmedAt = new Date("2026-10-15T09:00:00Z");
    const sentAndConfirmed = async (over: Partial<TruckingConsignmentRecord> = {}) => {
      const { c } = await seed({ confirmedAt, confirmedBy: "Bravo dispatch", status: "CONFIRMED", promisedTime: null, ...over }, { trip: true, sent: true });
      Object.assign(store.trips[0]!, { confirmedAt, confirmedVia: "LINK", confirmedBy: "Bravo dispatch", status: "CONFIRMED" });
      return c;
    };
    const same = { delivery: stop({ city: "Brno", postcode: "602 00" }) };

    it("the load turned to ADR: nothing is stamped Confirmed or Picked up until the order is sent again", async () => {
      const c = await sentAndConfirmed();
      const adr = load({ adr: true, adrUn: "1263", adrClass: "3", adrPackingGroup: "II", adrShippingName: "PAINT", adrTunnelCode: "D/E", adrQuantity: "22 pallets" });
      await consignmentService.update(user, c.id, fields({ ...same, load: adr }));
      expect(store.trips[0]).toMatchObject({ confirmedAt: null, orderChanges: ["load"] });
      // The desk cannot get round the re-send: its checks (ADR, cover, screening) have not run on the order as it now reads.
      await expect(consignmentService.stamp(user, c.id, "confirmed", null)).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_SEND_FIRST });
      await expect(consignmentService.stamp(manager, c.id, "pickedUp", null)).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_SEND_FIRST });
      expect(row(c.id)).toMatchObject({ confirmedAt: null, pickedUpAt: null, status: "ORDERED" });
      // Sent again: the mark is gone and the stamps are open again.
      Object.assign(store.trips[0]!, { orderChangedAt: null, orderChanges: [] });
      await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).resolves.toMatchObject({ status: "PICKED_UP" });
    });

    it("a goods value within the haulier's cover is no change of the order: the confirmation stands", async () => {
      const c = await sentAndConfirmed();
      await consignmentService.update(user, c.id, fields({ ...same, load: load({ goodsValue: 500_000 }) }));
      expect(row(c.id).load.goodsValue).toBe(500_000);
      expect(row(c.id)).toMatchObject({ confirmedAt, status: "CONFIRMED" });
      expect(store.trips[0]).toMatchObject({ confirmedAt, status: "CONFIRMED" });
      expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
      expect(outboxOf("stamp")).toHaveLength(0);
      expect(tripCoverOf).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ id: store.trips[0]!.id }), [expect.objectContaining({ load: expect.objectContaining({ goodsValue: 500_000 }) })]);
    });

    it("a goods value above the cover sends the order out again, where the cover hold stops it", async () => {
      const c = await sentAndConfirmed();
      vi.mocked(tripCoverOf).mockResolvedValueOnce({ goodsCzk: 3_000_000, limitCzk: 1_000_000, missing: 0, over: true, unknown: false, released: null });
      const d = await consignmentService.update(user, c.id, fields({ ...same, load: load({ goodsValue: 3_000_000 }) }));
      expect(store.trips[0]).toMatchObject({ confirmedAt: null, orderChanges: ["goods value above the haulier's cover"] });
      expect(d.needsAttention.some((r) => r.includes("goods value above the haulier's cover"))).toBe(true);
      await expect(consignmentService.stamp(user, c.id, "pickedUp", null)).rejects.toMatchObject({ message: ORDER_CHANGED_SEND_FIRST });
    });

    it("a new contact phone is 'unloading details', a new street 'unloading place'", async () => {
      const c = await sentAndConfirmed();
      await consignmentService.update(user, c.id, fields({ delivery: stop({ city: "Brno", postcode: "602 00", contactPhone: "+420 603 111 222" }) }));
      expect(store.trips[0]!.orderChanges).toEqual(["unloading details"]);
      await consignmentService.update(user, c.id, fields({ version: 2, delivery: stop({ city: "Brno", postcode: "602 00", contactPhone: "+420 603 111 222", street: "Nová 7" }) }));
      expect(store.trips[0]!.orderChanges).toEqual(["unloading details", "unloading place"]);
    });
  });

  it("Needs attention says before the send that no goods value means no cover check (Test Council S10-Q2)", async () => {
    const { c } = await seed({ load: load({ goodsValueNotGiven: undefined }) }, { trip: true });
    expect((await consignmentService.get(user, c.id)).needsAttention).toContain(NO_GOODS_VALUE);
    // Ticked that the customer gave none: the order goes out, the cover is not checked (Owl Council 4, K1).
    const none = await seed({}, { trip: true });
    expect((await consignmentService.get(user, none.c.id)).needsAttention).not.toContain(NO_GOODS_VALUE);
    const valued = await seed({ load: load({ goodsValue: 250_000 }) }, { trip: true });
    expect((await consignmentService.get(user, valued.c.id)).needsAttention).not.toContain(NO_GOODS_VALUE);
    // Not while it is only booked (every new booking would be on the list), nor once the order is out.
    const booked = await seed();
    expect((await consignmentService.get(user, booked.c.id)).needsAttention).not.toContain(NO_GOODS_VALUE);
    const sent = await seed({}, { trip: true, sent: true });
    expect((await consignmentService.get(user, sent.c.id)).needsAttention).not.toContain(NO_GOODS_VALUE);
  });

  it("an ADR booking made before its document fields were asked: a note is saved after the pick-up (Test Council S10-11)", async () => {
    const older = load({ adr: true, adrUn: "1203", adrClass: "3", adrPackingGroup: "II" });
    const { c } = await seed({ load: older, pickedUpAt: new Date(), status: "PICKED_UP" });
    const d = await consignmentService.update(user, c.id, fields({ load: older, delivery: stop({ city: "Brno", postcode: "602 00", notes: "Gate 4" }) }));
    expect(d.delivery.notes).toBe("Gate 4");
    // Before its order goes out the three fields are asked as ever.
    const fresh = await seed({ load: older });
    await expect(consignmentService.update(user, fresh.c.id, fields({ load: older }))).rejects.toMatchObject({ message: expect.stringContaining("proper shipping name") });
    // And typing one of them asks for all three.
    await expect(consignmentService.update(user, c.id, fields({ version: 2, load: { ...older, adrShippingName: "PETROL" } }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("a change before the order is sent asks nothing", async () => {
    const { c } = await seed({}, { trip: true });
    await consignmentService.update(user, c.id, fields({ load: load({ weightKg: 22000 }) }));
    expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
  });

  it("keeps the Express hour with the level (R5 · S2)", async () => {
    const { c } = await seed();
    await consignmentService.update(user, c.id, fields({ serviceLevel: "EXP_1000", promiseReason: "Customer asked" }));
    expect(row(c.id).promisedTime).toBe("10:00");
    await consignmentService.update(user, c.id, fields({ serviceLevel: "D2", version: 2, promiseReason: "Customer asked" }));
    expect(row(c.id).promisedTime).toBeNull();
  });

  it("the promised day waits for a day the consignee's country works, and is counted again when the country changes (K38)", async () => {
    const lane = (country: string) => ({ pickup: { country: "CZ" }, delivery: { country } });
    // Tue 15.9.2026 is an ordinary day in both; the company uploaded Thu 17.9. for Slovakia.
    vi.mocked(holidays._internalHolidaysNational).mockImplementation(async ({ country }) => ({ dates: country === "SK" ? ["2026-09-17"] : [] }));
    expect(await consignmentService.promiseFor(COMPANY, lane("CZ"), "D1", "2026-09-16", null)).toBe("2026-09-17");
    expect(await consignmentService.promiseFor(COMPANY, lane("SK"), "D1", "2026-09-16", null)).toBe("2026-09-18");
    expect(await consignmentService.promiseFromGateIn(COMPANY, lane("SK"), "D1", new Date("2026-09-16T08:00:00Z"), null)).toBe("2026-09-18");
    vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: [] });
  });

  it("keeps the first promise; a move needs its reason and asks to tell the customer until someone did (Owl Council 3, D11)", async () => {
    const { c } = await seed({ promisedDate: "2026-10-19", firstPromisedDate: "2026-10-19" });
    await expect(consignmentService.update(user, c.id, fields({ pickupDate: "2026-10-30" }))).rejects.toMatchObject({ code: "invalid_argument", message: PROMISE_REASON_NEEDED });
    const d = await consignmentService.update(user, c.id, fields({ pickupDate: "2026-10-30", promiseReason: "Goods not ready" }));
    expect(row(c.id)).toMatchObject({ firstPromisedDate: "2026-10-19" });
    expect(d.firstPromise).toEqual({ date: "2026-10-19", time: null });
    expect(d.promiseChanges).toEqual([expect.objectContaining({ from: "2026-10-19", to: row(c.id).promisedDate, reason: "Goods not ready", by: "Jana Nováková", toldAt: null })]);
    expect(d.needsAttention).toContainEqual(expect.stringMatching(/^Promised day moved from Mon 19\.10\. to .* \(Goods not ready\): tell the customer$/));
    const told = await consignmentService.promiseTold(user, c.id);
    expect(told.promiseChanges[0]).toMatchObject({ toldBy: "Jana Nováková" });
    expect(told.needsAttention.some((r) => r.includes("tell the customer"))).toBe(false);
    await expect(consignmentService.promiseTold(user, c.id)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("keeps who told the customer of a late delivery or damage, and only of what the page showed (Owl Council 4, K17)", async () => {
    const { c } = await seed({ status: "PICKED_UP", pickedUpAt: new Date("2026-10-12T08:00:00Z"), promisedDate: "2026-10-13" });
    const damage = await exceptionRepository.insert(TX as never, { companyId: COMPANY, consignmentId: c.id, kind: "DAMAGE" } as never);
    const shown = (await consignmentService.get(user, c.id)).customerToTell;
    expect(shown.map((t) => t.key)).toEqual(["late:2026-10-13", `exception:${damage.id}`]);
    const told = await consignmentService.customerTold(user, c.id, ["late:2026-10-13"]);
    expect(told.customerTold).toEqual([expect.objectContaining({ key: "late:2026-10-13", text: "Late, promised Tue 13.10.", by: "Jana Nováková" })]);
    expect(told.needsAttention).toContain("Customer not told: Damage");
    expect(store.events.at(-1)).toMatchObject({ kind: "consignment_updated", payload: { summary: "The customer was told: Late, promised Tue 13.10." } });
    // Told already, unknown, or nothing at all.
    for (const keys of [["late:2026-10-13"], [`exception:${damage.id}`, "exception:other"], []]) await expect(consignmentService.customerTold(user, c.id, keys)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  // Test Council S9-Q1 (b): the edit says who asked for the move; the customer's makes a new first promise.
  it("a move the customer asked for makes a new first promise; ours keeps the first (Test Council S9-Q1)", async () => {
    const ours = await seed({ promisedDate: "2026-10-19", firstPromisedDate: "2026-10-19" });
    await consignmentService.update(user, ours.c.id, fields({ pickupDate: "2026-10-30", promiseReason: "No truck", promiseCause: "US" }));
    expect(row(ours.c.id).firstPromisedDate).toBe("2026-10-19");
    expect(row(ours.c.id).promiseChanges![0]).toMatchObject({ cause: "US", resetsFirst: false });

    const theirs = await seed({ promisedDate: "2026-10-19", firstPromisedDate: "2026-10-19" });
    const d = await consignmentService.update(user, theirs.c.id, fields({ pickupDate: "2026-10-30", promiseReason: "Customer asked", promiseCause: "CUSTOMER" }));
    expect(row(theirs.c.id).firstPromisedDate).toBe(row(theirs.c.id).promisedDate);
    expect(d.firstPromise!.date).toBe(row(theirs.c.id).promisedDate);
    expect(d.promiseChanges[0]).toMatchObject({ cause: "CUSTOMER", resetsFirst: true, reason: "Customer asked" });
    // The new day is still to be confirmed to the customer.
    expect(d.needsAttention.some((r) => r.includes("confirm the new day to the customer"))).toBe(true);
    await expect(consignmentService.update(user, theirs.c.id, fields({ pickupDate: "2026-11-02", version: 2, promiseReason: "x y z", promiseCause: "WEATHER" }))).rejects.toMatchObject({
      code: "invalid_argument",
    });
  });

  it("an edit that does not move the promise asks no reason, and the first promise is kept from the first final one", async () => {
    const { c } = await seed({ promisedDate: "2026-10-19" });
    await consignmentService.update(user, c.id, fields({ load: load({ weightKg: 900 }) }));
    expect(row(c.id).firstPromisedDate).toBe("2026-10-19");
    expect(row(c.id).promiseChanges ?? []).toEqual([]);
  });

  it("never reprices silently; reprice prices again and owes the new sell lines", async () => {
    const { c } = await seed({ sell: { source: "TARIFF", total: 12000, totalCzk: 12000, currency: "CZK", lines: [] } as never });
    vi.mocked(rateService.rate).mockResolvedValue(rated(13000, [9000]));
    await consignmentService.update(user, c.id, fields({ delivery: stop({ name: "Beta a.s.", city: "Brno", postcode: "602 00", notes: "x" }) }));
    expect(row(c.id).sellCzk).toBe(12000);
    expect(outboxOf("costs")).toHaveLength(0);
    await consignmentService.update(user, c.id, fields({ version: 2, reprice: true }));
    expect(row(c.id).sellCzk).toBe(13000);
    expect(outboxOf("costs")).toHaveLength(1);
  });

  // Mock test run F2: a new agreed total saved without "Price again" ticked kept the old price unsaid.
  describe("an agreed price (mock test run F2)", () => {
    const agreed = (over: Partial<{ total: number; currency: "CZK" | "EUR"; reason: string }> = {}) => ({
      source: "MANUAL" as const,
      total: 14500,
      currency: "CZK" as const,
      reason: "Agreed with the customer",
      ...over,
    });
    const stored = { source: "MANUAL", total: 14500, totalCzk: 14500, currency: "CZK", lines: [], overrideReason: "Agreed with the customer" } as never;
    const costsSold = () => outboxOf("costs").map((o) => (o.payload as { selling: { amount: number; currency: string }[] }).selling.map((l) => [l.amount, l.currency]));

    it("a changed total, currency or reason is the new price: saved without Price again, and the job's selling costs follow", async () => {
      const { c } = await seed({ sell: stored, sellCzk: 14500 });
      // The same agreed price with another field changed: the price stays, nothing owed to the job's costs.
      await consignmentService.update(user, c.id, fields({ price: agreed(), pickupDate: "2026-10-19" }));
      expect(row(c.id)).toMatchObject({ pickupDate: "2026-10-19", sellCzk: 14500 });
      expect(outboxOf("costs")).toHaveLength(0);

      await consignmentService.update(user, c.id, fields({ version: 2, price: agreed({ total: 13900 }), pickupDate: "2026-10-19" }));
      expect(row(c.id).sell).toMatchObject({ source: "MANUAL", total: 13900, totalCzk: 13900, currency: "CZK" });
      expect(row(c.id).sellCzk).toBe(13900);
      expect(costsSold()).toEqual([[[13900, "CZK"]]]);
      expect(eventsOf("consignment_updated").at(-1)!.payload).toMatchObject({ summary: "Agreed price changed: 13,900 CZK (manual)" });

      await consignmentService.update(user, c.id, fields({ version: 3, price: agreed({ total: 560, currency: "EUR" }), pickupDate: "2026-10-19" }));
      expect(row(c.id).sell).toMatchObject({ total: 560, currency: "EUR", totalCzk: 14000 });
      await consignmentService.update(user, c.id, fields({ version: 4, price: agreed({ total: 560, currency: "EUR", reason: "Price agreed again by phone" }), pickupDate: "2026-10-19" }));
      expect(row(c.id).sell).toMatchObject({ overrideReason: "Price agreed again by phone" });
      expect(outboxOf("costs")).toHaveLength(3);
    });

    it("a changed agreed price alone keeps the promised day: the job is told of no new one (mock test run F2, m2)", async () => {
      // A day no promise of today's rules would give: re-running them would move it.
      const { c } = await seed({ sell: stored, sellCzk: 14500, promisedDate: "2026-10-30" });
      await consignmentService.update(user, c.id, fields({ price: agreed({ total: 13900 }) }));
      expect(row(c.id)).toMatchObject({ sellCzk: 13900, promisedDate: "2026-10-30" });
      expect(outboxOf("planned")).toHaveLength(0);
      // With the pick-up moved it is promised anew, and the job told.
      await consignmentService.update(user, c.id, fields({ version: 2, price: agreed({ total: 13500 }), pickupDate: "2026-10-19", promiseReason: "Customer asked" }));
      expect(row(c.id).promisedDate).not.toBe("2026-10-30");
    });

    it("an agreed price where the tariff priced it is taken too; it is still checked as an agreed price", async () => {
      const { c } = await seed({ sell: { source: "TARIFF", total: 12000, totalCzk: 12000, currency: "CZK", lines: [] } as never });
      await expect(consignmentService.update(user, c.id, fields({ price: agreed({ reason: "" }) }))).rejects.toMatchObject({ code: "invalid_argument" });
      await consignmentService.update(user, c.id, fields({ price: agreed({ total: 11000 }) }));
      expect(row(c.id).sell).toMatchObject({ source: "MANUAL", total: 11000 });
    });

    it("after the pick-up a changed agreed price is refused, the same one still takes notes", async () => {
      const { c } = await seed({ sell: stored, sellCzk: 14500, pickedUpAt: new Date(), status: "PICKED_UP" });
      const delivery = stop({ city: "Brno", postcode: "602 00", notes: "Gate 4" });
      await expect(consignmentService.update(user, c.id, fields({ delivery, price: agreed({ total: 13000 }) }))).rejects.toMatchObject({
        code: "failed_precondition",
        message: "After the pick-up the price cannot change",
      });
      expect((await consignmentService.update(user, c.id, fields({ delivery, price: agreed() }))).delivery.notes).toBe("Gate 4");
    });

    // Y1 / P1 kept: a lower price after the customer invoice goes out as a reprice's does, the whole
    // new selling set, and Invoicing answers it with a difference line that is a credit owed.
    it("a lower agreed price after the invoice is pushed as the new selling set, and its credit owed is noticed", async () => {
      const { c } = await seed({ sell: stored, sellCzk: 14500 });
      await consignmentService.update(user, c.id, fields({ price: agreed({ total: 14000 }) }));
      expect(costsSold()).toEqual([[[14000, "CZK"]]]);
      await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [{ sourceRef: `trucking:consignment:${c.id}:diff:1`, currency: "CZK", amount: -500 }]);
      expect((await consignmentService.get(user, c.id)).needsAttention).toContain(
        "Price change after invoice: −500 CZK on job CZ00000042 — a credit is owed: give it on a credit note of the invoice",
      );
    });
  });

  // The link was set at the send to run 30 days past the planned pick-up and only a new send moved
  // it: a pick-up moved later left the haulier with a link that ran out before the POD was due.
  it("a pick-up moved later carries the haulier's link as far, by the send's rule; one moved earlier keeps it", async () => {
    const { c, trip } = await seed({}, { trip: true, sent: true });
    const sent = { id: "l1", companyId: COMPANY, tripId: trip!.id, tokenHash: "h", revokedAt: null, createdAt: new Date(), updatedAt: new Date(), deletedAt: null };
    store.links.push({ ...sent, expiresAt: new Date("2026-11-15T22:59:59Z") } as never);
    await consignmentService.update(user, c.id, fields({ pickupDate: "2026-10-30", promiseReason: "Customer asked" }));
    expect(store.trips[0]!.plannedPickupDate).toBe("2026-10-30");
    expect(store.links[0]!).toMatchObject({ tokenHash: "h", revokedAt: null });
    expect(store.links[0]!.expiresAt.toISOString()).toBe("2026-11-29T22:59:59.000Z");
    expect(eventsOf("consignment_updated").at(-1)!.payload).toMatchObject({
      summary: expect.stringContaining("the haulier's link is valid until"),
      facts: { linkExpiresAt: "2026-11-29T22:59:59.000Z" },
    });
    // Moved back: the link is never shortened.
    await consignmentService.update(user, c.id, fields({ version: 2, pickupDate: "2026-10-20", promiseReason: "Customer asked" }));
    expect(store.trips[0]!.plannedPickupDate).toBe("2026-10-20");
    expect(store.links[0]!.expiresAt.toISOString()).toBe("2026-11-29T22:59:59.000Z");
    expect(eventsOf("consignment_updated").at(-1)!.payload).not.toHaveProperty("facts");
  });
});

// Express fixed date had no field for the agreed day: nothing was promised, so no "Delivery today"
// tile, no lateness and no Planned Delivery on the job (User Council T4, Q13).
describe("Express fixed date: the day agreed at booking is the promised date", () => {
  const agreed = { source: "MANUAL" as const, total: 14500, currency: "CZK" as const, reason: "Agreed with the customer" };
  const fixed = (over: Partial<ConsignmentCreateInput> = {}) => input({ serviceLevel: "EXP_FIXED", fixedDeliveryDate: "2026-10-21", price: agreed, ...over });
  const fields = (over: Record<string, unknown> = {}) => ({ ...fixed(), version: 1, reprice: false, ...over });
  // Stored with the agreed price the edits send, so an edit is not a new agreed price (mock test run F2).
  const seed = (over: Partial<TruckingConsignmentRecord> = {}) =>
    seedAny({ sell: { source: "MANUAL", total: 14500, totalCzk: 14500, currency: "CZK", lines: [], overrideReason: agreed.reason } as never, sellCzk: 14500, ...over });

  it("the 'by' hour of the agreed day is kept as the promised hour, so it is measured (Test Council S8-10)", async () => {
    vi.mocked(rateService.rate).mockResolvedValue(rated(14500, [9000]));
    // "by 14:00" on the agreed day: the delivery window's end, 14:00 Prague (CEST = UTC+2).
    const d = await consignmentService.create(user, fixed({ delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno", windowTo: "2026-10-21T12:00:00Z" }) }));
    expect(row(d.id)).toMatchObject({ promisedDate: "2026-10-21", promisedTime: "14:00", firstPromisedTime: "14:00" });
    // A window that ends on another day is no "by" hour of the agreed day.
    const other = await consignmentService.create(user, fixed({ delivery: stop({ name: "Beta a.s.", postcode: "602 00", city: "Brno", windowFrom: "2026-10-21T06:00:00Z", windowTo: null }) }));
    expect(row(other.id).promisedTime ?? null).toBeNull();
  });

  it("is required, a real date and not before the pick-up - refused before anything is priced or stored", async () => {
    await expect(consignmentService.create(user, fixed({ fixedDeliveryDate: null }))).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Express fixed date needs the fixed delivery date agreed with the customer",
    });
    await expect(consignmentService.create(user, fixed({ fixedDeliveryDate: "2026-02-30" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(consignmentService.create(user, fixed({ fixedDeliveryDate: "2026-10-15" }))).rejects.toMatchObject({
      message: "The fixed delivery date cannot be before the pick-up date",
    });
    expect(rateService.rate).not.toHaveBeenCalled();
    expect(shipments._internalShipmentCreateRoad).not.toHaveBeenCalled();
    expect(store.consignments).toHaveLength(0);
  });

  it("is stored as the promised date (final, also for groupage) and the job's Planned Delivery hears it at once", async () => {
    const d = await consignmentService.create(user, fixed());
    expect(d).toMatchObject({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21", promisedFinal: true });
    expect(outboxOf("planned").map((o) => o.payload)).toEqual([{ plannedDeliveryDate: "2026-10-21" }]);
    const ltl = await consignmentService.create(user, fixed({ scope: "LTL", lastMile: "OWN_RUN" }));
    expect(ltl).toMatchObject({ promisedDate: "2026-10-21", promisedFinal: true });
  });

  it("priced from the tariff too; a new Road job is made with it as its Planned Delivery", async () => {
    const r = rated(12000, [9000]);
    Object.assign(r.results[0]!, { serviceLevel: "EXP_FIXED", promisedDate: null });
    vi.mocked(rateService.rate).mockResolvedValue(r);
    const d = await consignmentService.create(user, fixed({ shipmentId: null, price: { source: "TARIFF" } }));
    expect(d.promisedDate).toBe("2026-10-21");
    expect(shipments._internalShipmentCreateRoad).toHaveBeenCalledWith(expect.objectContaining({ plannedDeliveryDate: "2026-10-21" }));
    expect(outboxOf("planned")).toHaveLength(0);
  });

  it("is ignored for the other levels, which count their own date", async () => {
    const d = await consignmentService.create(user, input({ fixedDeliveryDate: "2026-12-24", price: agreed }));
    expect(d.promisedDate).toBe("2026-10-19");
    expect(outboxOf("planned")).toHaveLength(0);
  });

  it("puts it in the Delivery today tile on its day", async () => {
    await consignmentService.create(user, fixed({ pickupDate: "2026-10-15", fixedDeliveryDate: "2026-10-15" }));
    const all = await consignmentService.list(user, {});
    expect(all.counts.deliveryToday).toBe(1);
    expect((await consignmentService.list(user, { view: "deliveryToday" })).consignments).toHaveLength(1);
  });

  it("is edited like the other fields: a new day is promised and told to the job, a missing one refused", async () => {
    const { c } = await seed({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" });
    await consignmentService.update(user, c.id, fields({ fixedDeliveryDate: "2026-10-23", promiseReason: "Customer asked" }));
    expect(row(c.id).promisedDate).toBe("2026-10-23");
    expect(outboxOf("planned").map((o) => o.payload)).toEqual([{ plannedDeliveryDate: "2026-10-23" }]);
    await expect(consignmentService.update(user, c.id, fields({ version: 2, fixedDeliveryDate: null }))).rejects.toMatchObject({ code: "invalid_argument" });
    // Another level counts its own date again, and the job, which held the fixed day, learns it with no trip yet.
    await consignmentService.update(user, c.id, fields({ version: 2, serviceLevel: "D1", fixedDeliveryDate: null, promiseReason: "Customer asked" }));
    expect(row(c.id).promisedDate).toBe("2026-10-19");
    expect(outboxOf("planned").map((o) => o.payload)).toEqual([{ plannedDeliveryDate: "2026-10-23" }, { plannedDeliveryDate: "2026-10-19" }]);
    // From one counted level to another nothing is pushed before a trip, as before.
    await consignmentService.update(user, c.id, fields({ version: 3, serviceLevel: "D2", fixedDeliveryDate: null, promiseReason: "Customer asked" }));
    expect(row(c.id).promisedDate).toBe("2026-10-20");
    expect(outboxOf("planned")).toHaveLength(2);
  });

  it("a pick-up day moved before any trip reaches the job, with the promise counted from it (TRC-2657)", async () => {
    const { c } = await seed({ promisedDate: "2026-10-19" });
    await consignmentService.update(user, c.id, fields({ pickupDate: "2026-10-20", promiseReason: "Customer asked" }));
    expect(outboxOf("planned").map((o) => o.payload)).toEqual([{ pickupDate: "2026-10-20", plannedDeliveryDate: row(c.id).promisedDate }]);
    // Another hour the same day is no news for the job.
    await consignmentService.update(user, c.id, fields({ version: 2, pickupDate: "2026-10-20", pickupTime: "09:00", promiseReason: "Customer asked" }));
    expect(outboxOf("planned")).toHaveLength(1);
  });

  it("after the pick-up it may not change, and an older one without a date still takes notes", async () => {
    const { c } = await seed({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21", pickedUpAt: new Date(), status: "PICKED_UP" });
    const delivery = stop({ city: "Brno", postcode: "602 00", notes: "Gate 4" });
    expect((await consignmentService.update(user, c.id, fields({ delivery, fixedDeliveryDate: "2026-10-21" }))).delivery.notes).toBe("Gate 4");
    await expect(consignmentService.update(user, c.id, fields({ version: 2, delivery, fixedDeliveryDate: "2026-10-23" }))).rejects.toMatchObject({
      code: "failed_precondition",
      message: "After the pick-up only notes and references can change",
    });
    const old = await seed({ serviceLevel: "EXP_FIXED", promisedDate: null, pickedUpAt: new Date(), status: "PICKED_UP" });
    const d = await consignmentService.update(user, old.c.id, fields({ delivery, fixedDeliveryDate: null }));
    expect(d.delivery.notes).toBe("Gate 4");
  });

  it("keeps the agreed day when the job's pick-up date moves in Shipments", async () => {
    const { c } = await seed({ serviceLevel: "EXP_FIXED", promisedDate: "2026-10-21" });
    await expect(shipmentChangesService.follow(user, SHIPMENT, { pickupDate: { from: "2026-10-16", to: "2026-10-19" } })).resolves.toEqual({ kept: [] });
    expect(row(c.id)).toMatchObject({ pickupDate: "2026-10-19", promisedDate: "2026-10-21" });
  });

  // An older one, booked before the agreed day was asked, has none (mock council R24, X-4).
  it("lets an older one without its day be edited, priced again and moved from Shipments, and names it under Needs attention", async () => {
    const { c } = await seed({ serviceLevel: "EXP_FIXED", promisedDate: null });
    const delivery = stop({ city: "Brno", postcode: "602 00", notes: "Gate 4" });
    expect((await consignmentService.update(user, c.id, fields({ delivery, fixedDeliveryDate: null }))).delivery.notes).toBe("Gate 4");
    expect(row(c.id).promisedDate).toBeNull();
    // Priced again from the tariff: still no day asked for.
    const r = rated(12000, [9000]);
    Object.assign(r.results[0]!, { serviceLevel: "EXP_FIXED", promisedDate: null });
    vi.mocked(rateService.rate).mockResolvedValue(r);
    await consignmentService.update(user, c.id, fields({ version: 2, delivery, fixedDeliveryDate: null, price: { source: "TARIFF" }, reprice: true }));
    expect(row(c.id).promisedDate).toBeNull();
    // The pick-up date pushed from the job is taken, not kept back for the missing day.
    await expect(shipmentChangesService.follow(user, SHIPMENT, { pickupDate: { from: "2026-10-16", to: "2026-10-19" } })).resolves.toEqual({ kept: [] });
    expect(row(c.id)).toMatchObject({ pickupDate: "2026-10-19", promisedDate: null });
    const [item] = (await consignmentService.list(user, {})).consignments;
    expect(item!.needsAttention).toContain("Express fixed date without the agreed delivery day: give it in Edit");
    // A day given is checked, and once given it is required as for any other.
    await expect(consignmentService.update(user, c.id, fields({ version: row(c.id).version, delivery, pickupDate: "2026-10-19", fixedDeliveryDate: "2026-10-16" }))).rejects.toMatchObject({
      message: "The fixed delivery date cannot be before the pick-up date",
    });
    await consignmentService.update(user, c.id, fields({ version: row(c.id).version, delivery, pickupDate: "2026-10-19", fixedDeliveryDate: "2026-10-22" }));
    expect(row(c.id).promisedDate).toBe("2026-10-22");
    expect((await consignmentService.list(user, {})).consignments[0]!.needsAttention).not.toContain("Express fixed date without the agreed delivery day: give it in Edit");
    await expect(consignmentService.update(user, c.id, fields({ version: row(c.id).version, delivery, pickupDate: "2026-10-19", fixedDeliveryDate: null }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("still asks the day of one moved to Express fixed date", async () => {
    const { c } = await seed({ serviceLevel: "D1", promisedDate: "2026-10-19" });
    await expect(consignmentService.update(user, c.id, fields({ fixedDeliveryDate: null }))).rejects.toMatchObject({
      message: "Express fixed date needs the fixed delivery date agreed with the customer",
    });
  });
});

// F6: a person moved the job's pick-up date or changed its plate in Shipments: its consignment takes
// it through Trucking's own edit, unless it holds its own value or may not change any more.
describe("a job's change in Shipments", () => {
  const moved = { pickupDate: { from: "2026-10-16", to: "2026-10-30" } };

  it("moves the consignment's pick-up date and its trip's planned pick-up, as an edit in Trucking would", async () => {
    const { c } = await seed({}, { trip: true });
    await expect(shipmentChangesService.follow(user, SHIPMENT, moved)).resolves.toEqual({ kept: [] });
    expect(row(c.id).pickupDate).toBe("2026-10-30");
    expect(store.trips[0]!.plannedPickupDate).toBe("2026-10-30");
    expect(eventsOf("consignment_updated").at(-1)).toMatchObject({ byUserId: user.userID });
    // Sent again (a retry): it holds the date already, nothing more is written.
    const version = row(c.id).version;
    await expect(shipmentChangesService.follow(user, SHIPMENT, moved)).resolves.toEqual({ kept: [] });
    expect(row(c.id).version).toBe(version);
  });

  it("moves the loading window with the day, its Prague hours kept across the clock change (Test Council S8-08)", async () => {
    // 16 Oct 08:00–12:00 Prague (CEST); a delivery window the day after.
    const { c } = await seed(
      {
        pickup: { ...stop({ windowFrom: "2026-10-16T06:00:00.000Z", windowTo: "2026-10-16T10:00:00.000Z" }), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
        delivery: { ...stop({ city: "Brno", windowFrom: "2026-10-17T06:00:00.000Z", windowTo: null }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
      },
      { trip: true },
    );
    await expect(shipmentChangesService.follow(user, SHIPMENT, moved)).resolves.toEqual({ kept: [] });
    // 30 Oct is winter time (CET): 08:00–12:00 Prague is 07:00–11:00 UTC. Before, the order said
    // "pick-up 30 Oct" on top and "16 Oct, 08:00–12:00" at the loading place.
    expect(row(c.id).pickup).toMatchObject({ windowFrom: "2026-10-30T07:00:00.000Z", windowTo: "2026-10-30T11:00:00.000Z" });
    expect(row(c.id).delivery).toMatchObject({ windowFrom: "2026-10-31T07:00:00.000Z", windowTo: null });
  });

  it("keeps a date changed in Trucking since, and one picked up already - saying why, without failing", async () => {
    const { c } = await seed({ pickupDate: "2026-10-20" });
    const picked = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
    const { kept } = await shipmentChangesService.follow(user, SHIPMENT, moved);
    expect(kept).toHaveLength(2);
    expect(kept).toEqual(
      expect.arrayContaining([`${c.ref} pick-up date: its pick-up date was changed in Trucking (2026-10-20)`, `${picked.c.ref} pick-up date: the cargo is picked up already`]),
    );
    expect(row(c.id).pickupDate).toBe("2026-10-20");
    expect(row(picked.c.id).pickupDate).toBe("2026-10-16");
  });

  it("keeps the date when Trucking's own edit refuses it (its sentence kept), and lets a conflict be tried again", async () => {
    const { c } = await seed();
    const follow = vi.spyOn(consignmentService, "followJobPickupDate").mockRejectedValueOnce(APIError.failedPrecondition("A leg of the groupage is on its way already"));
    try {
      await expect(shipmentChangesService.follow(user, SHIPMENT, moved)).resolves.toEqual({ kept: [`${c.ref} pick-up date: A leg of the groupage is on its way already`] });
      follow.mockRejectedValueOnce(APIError.aborted("The consignment was changed meanwhile"));
      await expect(shipmentChangesService.follow(user, SHIPMENT, moved)).rejects.toMatchObject({ code: "aborted" });
    } finally {
      follow.mockRestore();
    }
  });

  // The trip takes it through its own edit (tripService.update, tested with the trips).
  it("sets an FTL trip's tractor plate that still has the job's old one, as Trucking writes plates", async () => {
    const { trip } = await seed({}, { trip: true });
    const follow = vi.spyOn(tripService, "followJobPlate").mockResolvedValue();
    try {
      await expect(shipmentChangesService.follow(user, SHIPMENT, { plateNumber: { from: "", to: "4cd 5678" } })).resolves.toEqual({ kept: [] });
      expect(follow).toHaveBeenCalledWith(user, expect.objectContaining({ id: trip!.id }), "4CD5678");
    } finally {
      follow.mockRestore();
    }
  });
});

describe("the job was deleted in Shipments", () => {
  it("cancels the open consignments, keeps the picked-up ones with an event, cancels what is still owed", async () => {
    const open = await seed({}, { trip: true, sent: true });
    const picked = await seed({ pickedUpAt: new Date(), status: "PICKED_UP" });
    store.outbox.push({ shipmentId: SHIPMENT, kind: "planned", status: "pending" });
    await consignmentService.retireShipment(SHIPMENT, COMPANY);
    // What the cancellation owes (re-settled trips, cost lines) is written as the service identity, never as nobody.
    const owed = store.outbox.filter((r) => r.kind === "costs");
    expect(owed.length).toBeGreaterThan(0);
    expect(owed.every((r) => r.actingUserId === SERVICE_USER && r.actingRole === "user")).toBe(true);
    expect(row(open.c.id).status).toBe("CANCELLED");
    expect(row(picked.c.id).status).toBe("PICKED_UP");
    expect(eventsOf("shipment_deleted")).toEqual([expect.objectContaining({ consignmentId: picked.c.id })]);
    expect(store.outbox.every((r) => r.status === "cancelled")).toBe(true);
    // Idempotent: a second delivery of the message changes nothing more.
    await consignmentService.retireShipment(SHIPMENT, COMPANY);
    expect(eventsOf("consignment_cancelled")).toHaveLength(1);
    expect(eventsOf("shipment_deleted")).toHaveLength(1);
  });
});

describe("list", () => {
  it("says beside the list and on the page when the public holidays at the stops abroad could not be read, and how far ahead the ADR and Express views look (re-review of system-29)", async () => {
    const { SOON_WORKING_DAYS } = await import("../lib/managersLimits");
    const home = (await seed()).c;
    const abroad = (await seed({ promisedDate: "2026-10-19", delivery: { ...stop({ city: "Bratislava", country: "SK" }), postcode: "81101", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null } })).c;
    expect(await consignmentService.list(user, {})).toMatchObject({ stopDaysKnown: true, soonDays: SOON_WORKING_DAYS });
    expect(SOON_WORKING_DAYS).toBe(2);
    vi.mocked(holidays._internalHolidaysNational).mockImplementation(async ({ country }) => {
      if (country === "SK") throw new Error("down");
      return { dates: [] };
    });
    try {
      expect(await consignmentService.list(user, {})).toMatchObject({ stopDaysKnown: false, soonDays: 2 });
      // Paged without a view, and narrowed to one job: the same.
      expect(await consignmentService.list(user, { pageSize: 1, page: 2 })).toMatchObject({ stopDaysKnown: false });
      expect((await consignmentService.get(user, abroad.id)).stopDaysKnown).toBe(false);
      // A consignment with no stop abroad had nothing to read.
      expect((await consignmentService.get(user, home.id)).stopDaysKnown).toBe(true);
    } finally {
      vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: [] });
    }
    expect((await consignmentService.get(user, abroad.id)).stopDaysKnown).toBe(true);
  });

  it("counts and filters the worklist views", async () => {
    await seed({ pickupDate: "2026-10-15" });
    // POD missing = delivered more than 2 working days ago: Monday's delivery is missing on Thursday, Wednesday's is not yet.
    await seed({ status: "DELIVERED", pickedUpAt: new Date("2026-10-12T06:00:00Z"), deliveredAt: new Date("2026-10-12T08:00:00Z") });
    await seed({ status: "DELIVERED", pickedUpAt: new Date("2026-10-14T06:00:00Z"), deliveredAt: new Date("2026-10-14T08:00:00Z") });
    await seed({ status: "READY_TO_BILL" });
    const all = await consignmentService.list(user, {});
    expect(all.counts).toMatchObject({ pickupToday: 1, podMissing: 1, readyToBill: 1, openFtlWithoutHaulier: 1, attention: 2, avizacePending: 0, openExceptions: 0 });
    expect((await consignmentService.list(user, { view: "pickupToday" })).consignments).toHaveLength(1);
    expect((await consignmentService.list(user, { view: "podMissing" })).consignments.map((c) => c.deliveryCity)).toEqual(["Brno"]);
    expect((await consignmentService.list(user, { search: "brno" })).consignments).toHaveLength(4);
    expect((await consignmentService.list(user, { search: "nothing" })).consignments).toHaveLength(0);
  });

  it("lists a page at a time and counts every consignment still in work, never a capped list (Owl Council 3, T4)", async () => {
    await seed({ pickupDate: "2026-10-20" });
    await seed({ pickupDate: "2026-10-19" });
    await seed({ status: "READY_TO_BILL", pickupDate: "2026-10-18" });
    const first = await consignmentService.list(user, { pageSize: 2 });
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.consignments.map((x) => x.pickupDate)).toEqual(["2026-10-20", "2026-10-19"]);
    const second = await consignmentService.list(user, { pageSize: 2, page: 2 });
    expect(second.consignments.map((x) => x.status)).toEqual(["READY_TO_BILL"]);
    // Ready to bill is counted in the database; the rest over every consignment in work.
    expect(first.counts.readyToBill).toBe(1);
    expect(await consignmentService.list(user, { view: "readyToBill" })).toMatchObject({ total: 1 });
    expect(await consignmentService.list(user, { status: "READY_TO_BILL" })).toMatchObject({ total: 1 });
    // The billed history is never read to count the tiles: only what is still in work - a billed consignment
    // the desk has nothing left to do on is not (Test Council S9-05 changed this: one with a notice, a failed
    // update to the job or an open exception is, see the next test).
    expect(vi.mocked(consignmentRepository.inWork).mock.results.length).toBeGreaterThan(0);
    const inWorkRead = await vi.mocked(consignmentRepository.inWork).mock.results.at(-1)!.value;
    expect((inWorkRead as { status: string }[]).every((x) => x.status !== "READY_TO_BILL")).toBe(true);
  });

  // Test Council S9-05: Ready to bill is Trucking's last status and exactly where the money notices land. The
  // tiles, Needs attention and the Trucking tab's badge are counted over "in work" only, so these had left the desk.
  it("keeps a billed consignment in Needs attention while the desk still has something to do on it (Test Council S9-05)", async () => {
    const billed = { status: "READY_TO_BILL" as const, pickedUpAt: new Date(), deliveredAt: new Date(), podReceivedAt: new Date(), readyToBillAt: new Date() };
    const notice = { key: "credit:1", code: "HAULIER_CREDIT" as const, text: "Credit from haulier: enter its credit note", at: new Date().toISOString() };
    const credit = await seed({ ...billed, pickupDate: "2026-10-12", notices: [notice] });
    const failed = await seed({ ...billed, pickupDate: "2026-10-11" });
    store.outbox.push({ consignmentId: failed.c.id, shipmentId: failed.c.shipmentId, kind: "billing", payload: {}, companyId: COMPANY, status: "failed" });
    const withException = await seed({ ...billed, pickupDate: "2026-10-10" });
    await exceptionRepository.insert(TX as never, { companyId: COMPANY, consignmentId: withException.c.id, kind: "DAMAGE", pieces: 1 } as never);
    const done = await seed({ ...billed, pickupDate: "2026-10-09" });

    const all = await consignmentService.list(user, {});
    expect(all.counts.readyToBill).toBe(4);
    // The notice and the open exception are counted and listed; the failed update is added by the outbox (not faked here).
    expect(all.counts.attention).toBeGreaterThanOrEqual(2);
    expect(all.counts.openExceptions).toBe(1);
    const attention = await consignmentService.list(user, { view: "attention" });
    expect(attention.consignments.map((x) => x.id)).toEqual(expect.arrayContaining([credit.c.id, withException.c.id]));
    expect(attention.consignments.map((x) => x.id)).not.toContain(done.c.id);
    expect(attention.consignments.find((x) => x.id === credit.c.id)!.needsAttention.join(" ")).toContain("Credit from haulier");
    // What is read as in work: the three the desk still owes something on, never the one that is simply billed.
    const read = (await vi.mocked(consignmentRepository.inWork).mock.results.at(-1)!.value) as { id: string }[];
    expect(read.map((x) => x.id)).toEqual(expect.arrayContaining([credit.c.id, failed.c.id, withException.c.id]));
    expect(read.map((x) => x.id)).not.toContain(done.c.id);
    // A cancelled consignment whose update to the job failed for good is in work too (Review 4, B minor 7).
    const cancelled = await seed({ status: "CANCELLED", cancelledAt: new Date(), pickupDate: "2026-10-08" });
    store.outbox.push({ consignmentId: cancelled.c.id, shipmentId: cancelled.c.shipmentId, kind: "costs", payload: {}, companyId: COMPANY, status: "failed" });
    await consignmentService.list(user, {});
    expect(((await vi.mocked(consignmentRepository.inWork).mock.results.at(-1)!.value) as { id: string }[]).map((x) => x.id)).toContain(cancelled.c.id);
    // The read is told how long a pending update may wait before it counts (the outbox's own limit).
    expect(vi.mocked(consignmentRepository.inWork).mock.calls.at(-1)![2]).toBe(10);
  });

  // Test Council S9-06: Czech users type without háčky and čárky; the search in the database was a plain ILIKE.
  it("searches without regard to accents and case, word by word (Test Council S9-06)", async () => {
    const plzen = await seed({ customerName: "Železárny Hrádek a.s.", delivery: { ...stop({ city: "Plzeň" }), postcode: "30100", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null } as never });
    const cb = await seed({ customerName: "Beta", delivery: { ...stop({ city: "České Budějovice" }), postcode: "37001", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null } as never });
    const found = async (search: string) => (await consignmentService.list(user, { search })).consignments.map((x) => x.id);
    expect(await found("Plzen")).toEqual([plzen.c.id]);
    expect(await found("PLZEŇ")).toEqual([plzen.c.id]);
    expect(await found("zelezarny hradek")).toEqual([plzen.c.id]);
    expect(await found("Ceske Budejovice")).toEqual([cb.c.id]);
    // Every word has to be found: the customer of one and the city of the other match nothing.
    expect(await found("zelezarny budejovice")).toEqual([]);
    expect((await consignmentService.list(user, { search: "plzen" })).total).toBe(1);
  });

  it("builds the database search from the app's one accent-folding search, the job's digits as a second way to match (Test Council S9-06)", () => {
    const rendered = new PgDialect().sqlToQuery(searchClause("Plzen cz00000272")!);
    // Folded on both sides: the stored text by SQL, the typed words here.
    expect(rendered.sql).toContain("normalize(");
    expect(rendered.sql).not.toMatch(/ILIKE/i);
    expect(rendered.params).toEqual(expect.arrayContaining(["%plzen%", "%cz00000272%", "00000272%"]));
    // The live trips' refs and hauliers are part of the searched text.
    expect(rendered.sql).toContain("string_agg(t.ref || ' ' || t.haulier_name, ' ')");
    expect(searchClause("   ")).toBeNull();
    // % and _ typed by the user are literal.
    expect(new PgDialect().sqlToQuery(searchClause("50%_a")!).params).toContain("%50\\%\\_a%");
  });

  it("searches in the database: ref, customer, place, the trip's haulier", async () => {
    const a = await seed({ customerName: "Alfa Brno s.r.o." }, { trip: true, sent: true });
    await seed({ customerName: "Beta" });
    expect((await consignmentService.list(user, { search: "alfa" })).consignments.map((x) => x.id)).toEqual([a.c.id]);
    expect((await consignmentService.list(user, { search: "bravo trans" })).consignments.map((x) => x.id)).toEqual([a.c.id]);
    expect((await consignmentService.list(user, { search: "alfa" })).total).toBe(1);
  });

  it("finds a consignment by its job's reference whatever the letters: the copy keeps what it was given, the job's letters follow its Freight Mode", async () => {
    await seed({});
    await seed({ jobNumber: "CZROAD00000077" });
    const found = async (search: string) => (await consignmentService.list(user, { search })).consignments.map((c) => c.jobNumber);
    // The consignment that copied CZ00000042 by the job's reference now, and while it is typed.
    expect(await found("CZROAD00000042")).toEqual(["CZ00000042"]);
    expect(await found("czroad0000004")).toEqual(["CZ00000042"]);
    // And the other way: one that copied the letters by the plain reference.
    expect(await found("CZ00000077")).toEqual(["CZROAD00000077"]);
    expect(await found("CZROAD00000043")).toEqual([]);
    // Letters that are no job's (a quote's CZQ…) find nothing by the number.
    expect(await found("CZQ00000042")).toEqual([]);
  });

  it("opens exactly the booked FTL consignments the 'Open FTL without haulier' tile counts", async () => {
    const ftl = await seed({});
    await seed({ scope: "LTL" });
    await seed({}, { trip: true });
    const { consignments, counts } = await consignmentService.list(user, { view: "openFtl" });
    expect(consignments.map((c) => c.id)).toEqual([ftl.c.id]);
    expect(counts.openFtlWithoutHaulier).toBe(consignments.length);
  });

  it("counts and opens the 'Pick-up date passed' tile: the day gone and no truck ordered (mock council R23)", async () => {
    const booked = await seed({ pickupDate: "2026-10-14" });
    const planned = await seed({ pickupDate: "2026-10-13" }, { trip: true });
    // Ordered (the truck is on its way, its pick-up not stamped), today's, and a cancelled one: not in it.
    await seed({ pickupDate: "2026-10-14" }, { trip: true, sent: true });
    await seed({ pickupDate: "2026-10-15" });
    await seed({ pickupDate: "2026-10-12", status: "CANCELLED", cancelledAt: new Date("2026-10-12T08:00:00Z") });
    // Groupage the customer brings to our warehouse gets no pick-up truck: ordering one cannot clear it.
    // One we collect does.
    await seed({ scope: "LTL", selfDelivered: true, lastMile: "OWN_RUN", pickupDate: "2026-10-13" });
    const collected = await seed({ scope: "LTL", selfDelivered: false, lastMile: "OWN_RUN", pickupDate: "2026-10-13" });
    const { consignments, counts } = await consignmentService.list(user, { view: "pickupPassed" });
    expect(consignments.map((c) => c.id).sort()).toEqual([booked.c.id, planned.c.id, collected.c.id].sort());
    expect(counts.pickupPassed).toBe(3);
  });

  it("the 'Pick-up date passed' count leaves out a self-delivered groupage consignment", () => {
    const item = { id: "c1", scope: "LTL", status: "BOOKED", pickupDate: "2026-10-14", needsAttention: [] } as unknown as ConsignmentListItem;
    const flags = { podMissing: new Set<string>(), avizacePending: new Set<string>(), selfDelivered: new Set(["c1"]) };
    expect(countsOf([item], "2026-10-15", flags).pickupPassed).toBe(0);
    expect(countsOf([item], "2026-10-15", { ...flags, selfDelivered: new Set<string>() }).pickupPassed).toBe(1);
  });
  it("counts by working day (Owl Council 3, R3): Friday sees Monday, not confirmed as the Trips tab, late kept after midnight", () => {
    const row = (over: Record<string, unknown>) => ({ id: "c", scope: "FTL", status: "BOOKED", pickupDate: "2026-10-20", promisedDate: null, needsAttention: [], ...over }) as unknown as ConsignmentListItem;
    const flags = { nextWorkingDay: "2026-10-19", podMissing: new Set<string>(), avizacePending: new Set<string>(), selfDelivered: new Set<string>() };
    // Friday 16.10.: Saturday to Monday are "next working day"; Tuesday is not.
    const items = [
      row({ id: "mon", pickupDate: "2026-10-19" }),
      row({ id: "sat", pickupDate: "2026-10-17", status: "ORDERED" }),
      row({ id: "tue", pickupDate: "2026-10-20" }),
      row({ id: "ltl", scope: "LTL", status: "ORDERED", pickupDate: "2026-10-22" }),
      row({ id: "late", status: "PICKED_UP", pickupDate: "2026-10-14", promisedDate: "2026-10-15" }),
      row({ id: "due", status: "PICKED_UP", pickupDate: "2026-10-15", promisedDate: "2026-10-16" }),
      row({ id: "done", status: "DELIVERED", pickupDate: "2026-10-14", promisedDate: "2026-10-15" }),
    ];
    expect(countsOf(items, "2026-10-16", flags)).toMatchObject({ pickupNext: 2, notConfirmed: 1, late: 1, deliveryToday: 2 });
  });

  it("lists and counts only one customer's consignments for its page, and nothing for what is no customer id", async () => {
    const own = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
    const { c } = await seed({ customerId: own });
    await seed({ customerId: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02" });
    const res = await consignmentService.list(user, { customerId: own });
    expect([res.consignments.map((x) => x.id), res.total]).toEqual([[c.id], 1]);
    expect((await consignmentService.list(user, { customerId: "nobody" })).total).toBe(0);
  });

  it("gives each row its stamp times and the trip's truck and driver, so the job's Trucking tab needs no call per card", async () => {
    const { c, trip } = await seed({ status: "PICKED_UP", pickedUpAt: new Date("2026-10-15T06:00:00Z") }, { trip: true, sent: true });
    await tripRepository.update(TX as never, COMPANY, trip!.id, { tractorPlate: "1AB2345", driverName: "Petr Novák" } as never);
    const [item] = (await consignmentService.list(user, { shipmentId: SHIPMENT })).consignments.filter((x) => x.id === c.id);
    expect(item).toMatchObject({ pickedUpAt: "2026-10-15T06:00:00.000Z", deliveredAt: null, tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Novák", driverPhone: "" });
  });
});

describe("a price change after the customer invoice (decision 9, C8)", () => {
  it("records each difference line Invoicing added once: an event and a notice in Needs attention until a manager clears it", async () => {
    const { c } = await seed();
    const diff = { sourceRef: `trucking:consignment:${c.id}:diff:1`, currency: "CZK", amount: 2240 };
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [diff])).toBe(1);
    // The push retried (or the next push answering the same line): nothing more.
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [diff])).toBe(0);
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [])).toBe(0);
    expect(eventsOf("selling_difference_pushed")).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ summary: 'The customer invoice was issued already: the price change of +2,240 CZK was added to job CZ00000042 as "Price change after invoice"' }) }),
    ]);
    const d = await consignmentService.get(user, c.id);
    expect(d.needsAttention).toContain("Price change after invoice: +2,240 CZK added to job CZ00000042 as its own line — invoice it");
    expect((await consignmentService.list(user, { view: "attention" })).consignments.map((x) => x.id)).toEqual([c.id]);
    await consignmentService.clearNotice(manager, c.id, `${diff.sourceRef}|CZK`, "Invoiced on 2026100123");
    expect((await consignmentService.get(user, c.id)).needsAttention.some((r) => r.startsWith("Price change after invoice"))).toBe(false);
    // The next reprice: Invoicing answers every difference line of the set again. Only the new one is
    // noticed; the cleared one (invoiced already) never comes back.
    const second = { sourceRef: `trucking:consignment:${c.id}:diff:2`, currency: "CZK", amount: 500 };
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [diff, second])).toBe(1);
    expect((await consignmentService.get(user, c.id)).needsAttention.filter((r) => r.startsWith("Price change after invoice"))).toEqual([
      "Price change after invoice: +500 CZK added to job CZ00000042 as its own line — invoice it",
    ]);
    expect(eventsOf("selling_difference_pushed")).toHaveLength(2);
  });

  it("one notice per set and currency: a newer difference line - the price changed again, or what a credit note left owed - replaces the earlier one's, so they never add up to more than is owed", async () => {
    const { c } = await seed();
    const ref = `trucking:consignment:${c.id}`;
    const attention = async () => (await consignmentService.get(user, c.id)).needsAttention.filter((r) => r.startsWith("Price change after invoice"));
    // 1000 → 950: a credit of 50 owed; an EUR line and another set's line beside it.
    await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [
      { sourceRef: `${ref}:diff:1`, currency: "CZK", amount: -50 },
      { sourceRef: `${ref}:diff:1`, currency: "EUR", amount: 20 },
      { sourceRef: `trucking:exception:${c.id}:diff:1`, currency: "CZK", amount: 300 },
    ]);
    // 950 → 900 before the credit was given: Invoicing answers one line of −100 in place of the −50.
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [
      { sourceRef: `${ref}:diff:1`, currency: "EUR", amount: 20 },
      { sourceRef: `${ref}:diff:2`, currency: "CZK", amount: -100 },
    ])).toBe(1);
    expect(await attention()).toEqual([
      "Price change after invoice: +20 EUR added to job CZ00000042 as its own line — invoice it",
      "Price change after invoice: +300 CZK added to job CZ00000042 as its own line — invoice it",
      "Price change after invoice: −100 CZK on job CZ00000042 — a credit is owed: give it on a credit note of the invoice",
    ]);
    // A credit note gave 60 of it: the line comes down to −60, and the −40 left owed is a line of its own.
    await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [
      { sourceRef: `${ref}:diff:3`, currency: "CZK", amount: -40 },
      { sourceRef: `${ref}:diff:2`, currency: "CZK", amount: -60 },
    ]);
    expect((await attention()).filter((r) => r.includes(" CZK on job"))).toEqual([
      "Price change after invoice: −40 CZK on job CZ00000042 — a credit is owed: give it on a credit note of the invoice",
    ]);
    // Every line is recorded once all the same; a replaced notice never comes back.
    expect(eventsOf("selling_difference_pushed")).toHaveLength(5);
    expect(await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [{ sourceRef: `${ref}:diff:2`, currency: "CZK", amount: -60 }])).toBe(0);
  });

  it("a cancel after invoicing: the negative difference keeps the cancelled consignment in Needs attention", async () => {
    const { c } = await seed();
    await consignmentService.cancel(manager, c.id, "Customer cancelled");
    expect(outboxOf("costs")[0]!.payload).toMatchObject({ selling: [], differenceLabel: `${c.ref} · Price change after invoice` });
    await recordSellingDifferences({ companyId: COMPANY, consignmentId: c.id }, [{ sourceRef: `trucking:consignment:${c.id}:diff:1`, currency: "CZK", amount: -12000 }]);
    const { consignments, counts } = await consignmentService.list(user, { view: "attention" });
    // A credit owed, not a charge: the job stays Invoiced, and a credit note of the invoice gives it (Y1 / P1).
    expect(consignments.map((x) => [x.status, x.needsAttention])).toEqual([["CANCELLED", ["Price change after invoice: −12,000 CZK on job CZ00000042 — a credit is owed: give it on a credit note of the invoice"]]]);
    expect(counts.attention).toBe(1);
  });
});

// Owl Council 3, R9 · C2: a person of our team looks at every POD and says how it came back - clean,
// or with remarks, which open a delivery exception. Billing waits for the check; a user who stamps
// POD received has the POD in front of them and says it with the stamp.
describe("the POD check", () => {
  const delivered = { pickedUpAt: new Date("2026-10-14T06:00:00Z"), deliveredAt: new Date("2026-10-14T14:00:00Z"), status: "DELIVERED" as const };
  // A POD the haulier uploaded: in (stamped by the haulier) and waiting for our check.
  const haulierPod = { ...delivered, podReceivedAt: new Date("2026-10-14T15:00:00Z"), podReceivedBy: "Bravo (haulier)", podSource: "HAULIER" as const, status: "POD_RECEIVED" as const };

  it("asks how the POD came back when a user stamps POD received", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    store.documents.push({ consignmentId: c.id, kind: "POD" } as never);
    await expect(consignmentService.stamp(user, c.id, "podReceived", null)).rejects.toMatchObject({ code: "invalid_argument", message: "Say how the POD came back: clean, or with remarks" });
    const d = await consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" });
    expect(d).toMatchObject({ status: "READY_TO_BILL", podCheck: { by: "Jana Nováková", condition: "CLEAN", remarks: "" } });
    expect(eventsOf("pod_checked")).toHaveLength(1);
  });

  it("checks a haulier's POD clean: the job goes to Billing once every POD of it is checked", async () => {
    const a = await seed(haulierPod, { trip: true, sent: true });
    const b = await seed(haulierPod);
    expect((await consignmentService.get(user, a.c.id)).needsAttention).toContain("POD to check: look at it and accept it, clean or with remarks");
    await consignmentService.checkPod(user, a.c.id, { condition: "CLEAN" });
    expect(row(a.c.id).status).toBe("POD_RECEIVED");
    expect(outboxOf("billing")).toHaveLength(0);
    const d = await consignmentService.checkPod(user, b.c.id, { condition: "CLEAN" });
    expect(d.needsAttention).not.toContain("POD to check: look at it and accept it, clean or with remarks");
    expect([row(a.c.id).status, row(b.c.id).status]).toEqual(["READY_TO_BILL", "READY_TO_BILL"]);
    expect(outboxOf("billing")).toHaveLength(1);
  });

  it("with remarks opens a delivery exception of their kind, which holds Billing until it is closed", async () => {
    const { c } = await seed(haulierPod, { trip: true, sent: true });
    const d = await consignmentService.checkPod(user, c.id, { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "2 cartons crushed, noted on the CMR" });
    expect(d.podCheck).toMatchObject({ condition: "REMARKS", remarks: "2 cartons crushed, noted on the CMR" });
    expect(store.exceptions).toEqual([expect.objectContaining({ consignmentId: c.id, kind: "DAMAGE", description: "Remarks on the POD: 2 cartons crushed, noted on the CMR", cause: "UNKNOWN" })]);
    // The job is told with the check (Owl Council 3, S5): its chat and its claims file.
    expect(outboxOf("exception_notice")).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ exceptionId: store.exceptions[0]!.id, kind: "DAMAGE", consignmentRef: c.ref, note: "Remarks on the POD: 2 cartons crushed, noted on the CMR" }) }),
    ]);
    expect(row(c.id).status).toBe("POD_RECEIVED");
    expect(outboxOf("billing")).toHaveLength(0);
  });

  it("refuses a check with nothing to check, a second check, and one that says too little", async () => {
    const none = await seed(delivered, { trip: true, sent: true });
    await expect(consignmentService.checkPod(user, none.c.id, { condition: "CLEAN" })).rejects.toMatchObject({ code: "failed_precondition", message: "There is no POD to check yet: stamp POD received first" });
    const { c } = await seed(haulierPod);
    await expect(consignmentService.checkPod(user, c.id, { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "x" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(consignmentService.checkPod(user, c.id, { condition: "REMARKS", remarks: "Wet pallets" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(consignmentService.checkPod(user, c.id, {} as never)).rejects.toMatchObject({ code: "invalid_argument" });
    await consignmentService.checkPod(user, c.id, { condition: "CLEAN" });
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN" })).rejects.toMatchObject({ code: "failed_precondition", message: "The POD is already checked" });
  });

  // Test Council S6-Q1 (b): the receiver's note on the CMR is not overruled silently.
  it("asks why when our check says Clean although the haulier said its POD has remarks, and keeps it in the history", async () => {
    const { c } = await seed(haulierPod, { trip: true, sent: true });
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c2", consignmentId: c.id, kind: "POD", source: "HAULIER", haulierCondition: "REMARKS", haulierRemarks: "1 pallet wet" } as never);
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The haulier says this POD has remarks: say in a few words why you check it as clean (3 to 500 characters)",
    });
    expect(row(c.id).podCheckedAt).toBeNull();
    await consignmentService.checkPod(user, c.id, { condition: "CLEAN", reason: "The note is the driver's own, the receiver signed clean" });
    const checked = eventsOf("pod_checked").at(-1)!.payload as { summary: string; reason?: string };
    expect(checked.summary).toBe(`POD checked: clean, no remarks — although the haulier says "with remarks" (1 pallet wet): The note is the driver's own, the receiver signed clean`);
    expect(checked.reason).toBe("The note is the driver's own, the receiver signed clean");
  });

  // Review 4, minor 2: after a manager's void of the POD stamp the haulier's file, with its word, stays on record.
  it("asks why also when POD received is stamped again Clean over the haulier's file that says with remarks", async () => {
    const { c } = await seed(delivered, { trip: true, sent: true });
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c7", consignmentId: c.id, kind: "POD", source: "HAULIER", haulierCondition: "REMARKS", haulierRemarks: "1 pallet wet" } as never);
    await expect(consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The haulier says this POD has remarks: say in a few words why you check it as clean (3 to 500 characters)",
    });
    await consignmentService.stamp(user, c.id, "podReceived", null, { condition: "CLEAN", reason: "The receiver signed clean" });
    expect((eventsOf("pod_checked").at(-1)!.payload as { summary: string }).summary).toContain('although the haulier says "with remarks" (1 pallet wet): The receiver signed clean');
  });

  it("asks no reason when the haulier said clean, or when our check agrees there are remarks", async () => {
    const a = await seed(haulierPod, { trip: true, sent: true });
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c3", consignmentId: a.c.id, kind: "POD", source: "HAULIER", haulierCondition: "CLEAN", haulierRemarks: "" } as never);
    await expect(consignmentService.checkPod(user, a.c.id, { condition: "CLEAN" })).resolves.toMatchObject({ podCheck: { condition: "CLEAN" } });
    const b = await seed(haulierPod);
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c4", consignmentId: b.c.id, kind: "POD", source: "HAULIER", haulierCondition: "REMARKS", haulierRemarks: "1 pallet wet" } as never);
    await expect(consignmentService.checkPod(user, b.c.id, { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "1 pallet wet" })).resolves.toMatchObject({ podCheck: { condition: "REMARKS" } });
  });

  // Test Council S6-04: the check is of the file the person looked at.
  it("refuses a check made on a POD file that is no longer the one on record", async () => {
    const { c } = await seed(haulierPod, { trip: true, sent: true });
    store.documents.push({ id: "00000000-0000-0000-0000-00000000d0c5", consignmentId: c.id, kind: "POD", source: "HAULIER", haulierCondition: "CLEAN", haulierRemarks: "" } as never);
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN", documentId: "00000000-0000-0000-0000-00000000d0c9" })).rejects.toMatchObject({
      code: "aborted",
      message: "The POD was replaced or uploaded again since you opened it: reload, look at the file on record and check it",
    });
    expect(row(c.id).podCheckedAt).toBeNull();
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN", documentId: "00000000-0000-0000-0000-00000000d0c5" })).resolves.toMatchObject({ podCheck: { condition: "CLEAN" } });
  });

  // Test Council S6-Q5 (b), the part inside Trucking: the job stays in Billing in Shipments, so the desk is told.
  it("says in Needs attention that the job was in Billing when a manager voids its POD", async () => {
    const { c } = await seed(haulierPod, { trip: true, sent: true });
    await consignmentService.checkPod(user, c.id, { condition: "CLEAN" });
    expect(row(c.id).status).toBe("READY_TO_BILL");
    const d = await consignmentService.voidStamp(manager, c.id, "podReceived", "Another delivery's CMR");
    expect(row(c.id).notices).toEqual([expect.objectContaining({ code: "OUT_OF_BILLING", key: `out-of-billing:${c.shipmentId}` })]);
    expect(d.needsAttention.join(" | ")).toContain("went to Billing, and the POD of");
    // A POD voided before the job ever went to Billing says nothing.
    const early = await seed(haulierPod);
    await consignmentService.voidStamp(manager, early.c.id, "podReceived", "Wrong file");
    expect(row(early.c.id).notices ?? []).toEqual([]);
  });

  it("a voided POD takes its check with it: the next POD is checked again", async () => {
    const { c } = await seed(haulierPod, { trip: true, sent: true });
    await consignmentService.checkPod(user, c.id, { condition: "CLEAN" });
    const d = await consignmentService.voidStamp(manager, c.id, "podReceived", "Wrong file");
    expect(d.podCheck).toBeNull();
    expect(row(c.id)).toMatchObject({ podCheckedAt: null, podCondition: null, podRemarks: "" });
  });
});

// Mock test WHC-1096: the "Warehouse exceptions (read-only)" card shows on every consignment, so an FTL job's
// Damaged/Short exceptions at our warehouse are read too - not only an LTL one's.
describe("the warehouse exceptions on the consignment page", () => {
  it("are read for an FTL consignment, oldest first as the warehouse gives them", async () => {
    const { c } = await seed({ scope: "FTL" } as Partial<TruckingConsignmentRecord>);
    const noted = [
      { id: "x1", shipmentId: SHIPMENT, kind: "Damaged", pieces: 2, note: "TEST", status: "open", createdAt: "2026-10-14T08:00:00.000Z" },
      { id: "x2", shipmentId: SHIPMENT, kind: "Short", pieces: 1, note: "", status: "resolved", createdAt: "2026-10-14T09:00:00.000Z" },
    ];
    vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockResolvedValueOnce({ exceptions: noted } as never);
    const page = await consignmentService.get(user, c.id);
    expect(warehouse._internalWarehouseExceptionsForShipments).toHaveBeenCalledWith({ shipmentIds: [SHIPMENT] });
    expect(page.warehouseExceptions.map((w) => [w.kind, w.pieces, w.status])).toEqual([
      ["Damaged", 2, "open"],
      ["Short", 1, "resolved"],
    ]);
  });

  it("are shown as the warehouse answers them", async () => {
    const { c } = await seed({ scope: "FTL" } as Partial<TruckingConsignmentRecord>);
    vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockResolvedValueOnce({ exceptions: [] } as never);
    expect((await consignmentService.get(user, c.id)).warehouseExceptions).toEqual([]);
  });

  it("are none when the warehouse cannot be read", async () => {
    const { c } = await seed({ scope: "FTL" } as Partial<TruckingConsignmentRecord>);
    vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockRejectedValueOnce(new Error("down"));
    expect((await consignmentService.get(user, c.id)).warehouseExceptions).toEqual([]);
  });
});

// Council Outlay 16, step 2: Trucking → Managers counts its tiles with the list's own view rule.
describe("what Trucking → Managers reads", () => {
  const item = (over: Partial<ConsignmentListItem>) => ({ id: "k", status: "BOOKED", pickupDate: "2026-11-20", adr: false, serviceLevel: "D1", ...over }) as ConsignmentListItem;
  const flags = { soon: "2026-11-24" } as Parameters<typeof inView>[3];
  const day = "2026-11-20";

  it("ADR and Express: not picked up, with a pick-up at most two working days ahead", () => {
    for (const [view, mark] of [["adrSoon", { adr: true }], ["expressSoon", { serviceLevel: "EXP_1000" }]] as const) {
      expect(inView(item(mark), view, day, flags)).toBe(true);
      expect(inView(item({ ...mark, pickupDate: "2026-11-24", status: "CONFIRMED" }), view, day, flags)).toBe(true);
      expect(inView(item({ ...mark, pickupDate: "2026-11-25" }), view, day, flags)).toBe(false);
      expect(inView(item({ ...mark, status: "PICKED_UP" }), view, day, flags)).toBe(false);
      expect(inView(item({}), view, day, flags)).toBe(false);
    }
  });

  it("on the road and at our warehouse, by status", () => {
    const on = (view: "onRoad" | "atWarehouse") => (["CONFIRMED", "PICKED_UP", "AT_HUB", "ON_LINEHAUL", "OUT_FOR_DELIVERY", "DELIVERED"] as const).filter((status) => inView(item({ status }), view, day, flags));
    expect(on("onRoad")).toEqual(["PICKED_UP", "ON_LINEHAUL", "OUT_FOR_DELIVERY"]);
    expect(on("atWarehouse")).toEqual(["AT_HUB"]);
  });

  it("the same consignments and reasons as the list", async () => {
    await consignmentService.create(manager, input());
    const listed = (await consignmentService.list(manager, {})).consignments;
    const { judged } = await consignmentService.judgedInWork(manager);
    expect(judged.map((j) => j.item)).toEqual(listed);
    expect(judged.map((j) => j.signals.map((s) => s.text))).toEqual(listed.map((i) => i.needsAttention));
  });
});
