import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The LTL flow (consignments with legs, planning board, runs and line hauls, partner deliveries,
// the warehouse's gate, transport order, manifest and labels) runs for real against the
// in-memory repositories (truckingFakes); the rate engine, the hauliers, the settings and the
// PDF builders are stand-ins.
// No portal users unless a test says so: the order carries the link (Owl Council 3, D27).
vi.mock("../repositories/portal.repository", () => ({ portalRepository: { usersOf: vi.fn(async () => []) } }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: {
    customerGet: vi.fn(),
    customerSiteList: vi.fn(),
    contactList: vi.fn(async () => ({ data: [] })),
    _internalHaulierList: vi.fn(),
    // Every customer screened and clear unless a test says otherwise: an LTL order reads them at the send (mock-test run system-28).
    _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({ parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })) })),
  },
  invoicing: { invoiceProfileGet: vi.fn(async () => ({ profile: null })) },
  sales: { prefGet: vi.fn(async () => ({ value: null })) },
  shipments: { _internalShipmentBasics: vi.fn(), _internalShipmentCreateRoad: vi.fn() },
  quotes: {},
  holidays: { _internalHolidaysNational: vi.fn(async () => ({ dates: [] as string[] })) },
  // No switch method: no company has a warehouse switch, and LTL is booked and planned for every company.
  warehouse: {
    // What our warehouse noted on the job (none unless a test says).
    _internalWarehouseExceptionsForShipments: vi.fn(async () => ({ exceptions: [] as unknown[] })),
  },
}));
vi.mock("../db/db", async () => (await import("./truckingFakes")).dbModule);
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
vi.mock("../repositories/exception.repository", async () => ({ exceptionRepository: (await import("./truckingFakes")).exceptionRepository }));
vi.mock("../repositories/internal.repository", async () => ({ internalRepository: (await import("./truckingFakes")).internalRepository }));
vi.mock("../repositories/haulier.repository", async () => {
  const { storedHaulier } = await import("./truckingFakes");
  return { haulierRepository: { findMany: vi.fn(async () => []), find: vi.fn(async () => storedHaulier()) } };
});
const invoices = vi.hoisted(() => ({ lockHaulier: vi.fn(async () => undefined), targetUses: vi.fn(async (): Promise<{ invoiceNumber: string }[]> => []) }));
vi.mock("../repositories/haulierInvoice.repository", () => ({ haulierInvoiceRepository: invoices }));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn(async () => []), bindingOn: vi.fn(async () => []) } }));
vi.mock("../services/haulier.service", async (orig) => ({ ...(await orig<object>()), haulierService: { get: vi.fn() } }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", () => ({ settingsService: { get: vi.fn(), vehicleCodes: vi.fn(async () => ["van", "solo_72", "tautliner_136"]) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../../../lib/email", () => ({ emailConfigured: vi.fn(() => false), sendMail: vi.fn(async () => ({ sent: false, error: "E-mail sending is disabled", providerId: "" })) }));
vi.mock("../lib/ltlTransportOrderPdf", () => ({ buildLtlTransportOrderPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));
vi.mock("../lib/manifestPdf", () => ({ buildManifestPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));
vi.mock("../lib/labelsPdf", () => ({ buildLabelsPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));

import { customers, holidays, shipments, warehouse } from "~encore/clients";
import { addDays } from "../../../lib/businessDate";
import { ltlService } from "../services/ltl.service";
import { ltlDocumentService } from "../services/ltlDocument.service";
import { consignmentService, newLegs } from "../services/consignment.service";
import { tripService } from "../services/trip.service";
import { transportOrderService } from "../services/transportOrder.service";
import { haulierService } from "../services/haulier.service";
import { rateService } from "../services/rate.service";
import { settingsService } from "../services/settings.service";
import { haulierRepository } from "../repositories/haulier.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { legRepository } from "../repositories/leg.repository";
import { customerDelivery } from "../lib/customerDelivery";
import { ORDER_ON_HOLD_HAULIER } from "../lib/consignmentRules";
import { buildLtlTransportOrderPdf } from "../lib/ltlTransportOrderPdf";
import { buildManifestPdf } from "../lib/manifestPdf";
import { buildLabelsPdf } from "../lib/labelsPdf";
import type { HaulierDetail, HubAddress, LastMile, LoadInput, PricedSide, RateRequest, RateResponse, TruckingSettings } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingLegRecord } from "../schemas/truckingConsignment.schema";
import type { GateStampedEvent } from "../lib/warehouseLink";
import { COMPANY, CUSTOMER, HAULIER, HAULIER2, SERVICE_USER, SHIPMENT, TX, eventsOf, load, manager, outboxOf, resetStore, settings, stop, store, storedHaulier, user } from "./truckingFakes";

const SHIPMENT2 = "00000000-0000-0000-0000-0000000000d2";
const DEPOT = "00000000-0000-0000-0000-0000000000e1";
const HUB: HubAddress = { name: "Sklad Brandýs", street: "Skladová 1", postcode: "25001", city: "Brandýs nad Labem", country: "CZ" };

const withHub = (hub: HubAddress = HUB): TruckingSettings => ({ ...settings(), hub });

const haulier = (id: string, name: string, over: Partial<HaulierDetail> = {}): HaulierDetail =>
  ({ customerId: id, companyName: name, ico: "1", dic: "CZ1", city: "Brno", profile: { adrCapable: false, paymentDays: 30 }, status: "ok", issues: [], ...over }) as HaulierDetail;

const side = (owner: string, total: number, basis: "TRIP" | "KG" = "KG"): PricedSide => ({
  tariffId: `t-${owner}`,
  tariffName: `Tariff ${owner.slice(-2)}`,
  tariffVersionId: `v-${owner}`,
  versionNo: 1,
  ownerCustomerId: owner,
  ownerName: owner === HAULIER ? "Bravo" : "Gama",
  currency: "CZK",
  zoneCode: "Z1",
  zoneLabel: "Zone 1",
  bandLabel: "b",
  chargeable: { basis, quantity: 1, explanation: "" },
  lines: [{ code: "FREIGHT", label: "Freight", qty: 1, unit: "x", unitPrice: total, amount: total }],
  total,
  totalCzk: total,
  fx: null,
  preferred: false,
});

/** The rate engine: sell 2000; each haulier's buy is 1 CZK per kg rated (Bravo) / 2 CZK (Gama); TRIP basis for LINEHAUL. */
const rate = async (_companyId: string, r: RateRequest): Promise<RateResponse> =>
  ({
    request: r,
    ratedAt: "2026-10-15T10:00:00.000Z",
    results: [
      {
        serviceLevel: "D1",
        label: "+1 day",
        promisedDate: "2026-10-16",
        promisedTime: null,
        promiseNote: "",
        sell: { ...side(CUSTOMER, 2000), chargeable: { basis: "KG", quantity: 500, explanation: "" } },
        buy:
          r.scope === "LINEHAUL"
            ? [side(HAULIER, 7000, "TRIP")]
            : [side(HAULIER, r.weightKg), side(HAULIER2, r.weightKg * 2)],
        excluded: [],
        internal: null,
        marginCzk: null,
        marginPercent: null,
        belowFloor: false,
      },
    ],
  }) as unknown as RateResponse;

let refNo = 0;
/** An LTL consignment with its legs (as a create writes them). */
async function ltl(over: Partial<TruckingConsignmentRecord> & { shipment?: string; weightKg?: number; lastMileOf?: LastMile; loadOver?: Partial<LoadInput> } = {}) {
  refNo += 1;
  const { shipment, weightKg, lastMileOf, loadOver, ...rest } = over;
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `TCZ2026${String(refNo).padStart(6, "0")}`,
    shipmentId: shipment ?? SHIPMENT,
    jobNumber: shipment === SHIPMENT2 ? "CZ00000043" : "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    scope: "LTL",
    lastMile: lastMileOf ?? "OWN_RUN",
    serviceLevel: "D1",
    status: "BOOKED",
    pickupDate: "2026-10-15",
    pickup: { ...stop({ name: "Alfa" }), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ name: "Beta", city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load({ pieces: 2, palletPlaces: 2, ldm: 0.8, weightKg: weightKg ?? 500, cbm: 2, ...loadOver }),
    chargeableKg: weightKg ?? 500,
    sellCzk: 2000,
    estBuyCzk: 600,
    promisedDate: "2026-10-16",
    ...rest,
  });
  await legRepository.insertMany(
    TX as never,
    newLegs(COMPANY, c, { selfDelivered: c.selfDelivered, lastMile: c.lastMile ?? "OWN_RUN", partnerHaulierCustomerId: c.partnerHaulierCustomerId }, HUB),
  );
  return c;
}

const legOf = (consignmentId: string, kind: string) => store.ltlLegs.find((l) => l.consignmentId === consignmentId && l.kind === kind && !l.deletedAt)!;
const cOf = (id: string) => store.consignments.find((c) => c.id === id)!;
const manual = (total: number) => ({ source: "MANUAL" as const, total, currency: "CZK" as const, reason: "spot deal" });

async function pickupRun(legs: TruckingLegRecord[], price: Parameters<typeof ltlService.createTrip>[1]["price"] = manual(3000)) {
  return ltlService.createTrip(user, { kind: "PICKUP_RUN", date: "2026-10-15", haulierCustomerId: HAULIER, vehicleTypeCode: "van", legIds: legs.map((l) => l.id), price });
}

const costRows = () => outboxOf("costs").map((r) => r.payload as { sourceRef: string; buying: { description: string; amount: number }[] });
const lastCostsOf = (sourceRef: string) => costRows().filter((p) => p.sourceRef === sourceRef).at(-1);

beforeEach(() => {
  resetStore();
  refNo = 0;
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T08:00:00Z"));
  vi.mocked(settingsService.get).mockResolvedValue(withHub());
  vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockResolvedValue({ exceptions: [] } as never);
  vi.mocked(rateService.rate).mockImplementation(rate);
  vi.mocked(haulierService.get).mockImplementation(async (_c, id) => (id === HAULIER ? haulier(HAULIER, "Bravo") : haulier(HAULIER2, "Gama")));
  vi.mocked(haulierRepository.findMany).mockResolvedValue([]);
  invoices.targetUses.mockResolvedValue([]);
  vi.mocked(customers.customerGet).mockResolvedValue({ customer: { companyName: "Alfa s.r.o.", registeredAddress: "", country: "CZ" } } as never);
  vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: SHIPMENT, jobNumber: "CZ00000042", customerId: CUSTOMER }] } as never);
});

afterEach(() => vi.useRealTimers());

describe("LTL consignment and its legs", () => {
  it("books an LTL leg for a company that never had a warehouse switch: priced from the customer's LTL sell list, with a pick-up and a delivery leg via our warehouse", async () => {
    const c = await consignmentService.create(user, {
      shipmentId: SHIPMENT,
      customerId: CUSTOMER,
      quoteNumber: null,
      serviceLevel: "D1",
      pickupDate: "2026-10-15",
      pickupTime: null,
      pickup: stop({ name: "Alfa" }),
      delivery: stop({ name: "Beta", postcode: "602 00", city: "Brno" }),
      load: load({ weightKg: 500 }),
      price: { source: "TARIFF" },
      scope: "LTL",
      lastMile: "PARTNER",
      partnerHaulierCustomerId: HAULIER2,
    });
    expect(vi.mocked(rateService.rate).mock.calls[0]![1].scope).toBe("LTL");
    expect(c).toMatchObject({ scope: "LTL", lastMile: "PARTNER", partnerHaulierCustomerId: HAULIER2, status: "BOOKED", promisedFinal: false, gateInAt: null });
    expect(c.legs.map((l) => [l.kind, l.seq, l.status, l.fromText, l.toText, l.haulierCustomerId])).toEqual([
      ["PICKUP", 1, "OPEN", "Alfa, 110 00 Praha", "Sklad Brandýs, 250 01 Brandýs nad Labem", null],
      ["DELIVERY", 3, "OPEN", "Sklad Brandýs, 250 01 Brandýs nad Labem", "Beta, 602 00 Brno", HAULIER2],
    ]);
  });

  it("an order with no job gets a Road / Domestic job of load type Consolidation (our warehouse consolidates it)", async () => {
    vi.mocked(shipments._internalShipmentCreateRoad).mockResolvedValue({ shipmentId: SHIPMENT, jobNumber: "CZ00000099", handledByUnread: false });
    await consignmentService.create(user, {
      shipmentId: null,
      customerId: CUSTOMER,
      quoteNumber: null,
      serviceLevel: "D1",
      pickupDate: "2026-10-15",
      pickupTime: null,
      pickup: stop({ name: "Alfa" }),
      delivery: stop({ name: "Beta", postcode: "602 00", city: "Brno" }),
      load: load({ weightKg: 500 }),
      price: { source: "TARIFF" },
      scope: "LTL",
      lastMile: "OWN_RUN",
      partnerHaulierCustomerId: null,
    });
    expect(shipments._internalShipmentCreateRoad).toHaveBeenCalledWith(expect.objectContaining({ loadType: "Consolidation" }));
  });

  it("brought by the customer: only the delivery leg; FTL ↔ LTL cannot change later", async () => {
    const c = await consignmentService.create(user, {
      shipmentId: SHIPMENT,
      customerId: CUSTOMER,
      quoteNumber: null,
      serviceLevel: "D1",
      pickupDate: "2026-10-15",
      pickupTime: null,
      pickup: stop(),
      delivery: stop({ postcode: "602 00", city: "Brno" }),
      load: load(),
      price: { source: "TARIFF" },
      scope: "LTL",
      selfDelivered: true,
    });
    expect(c.legs.map((l) => l.kind)).toEqual(["DELIVERY"]);
    await expect(
      consignmentService.update(user, c.id, {
        quoteNumber: null,
        serviceLevel: "D1",
        pickupDate: c.pickupDate,
        pickupTime: null,
        load: c.load,
        pickup: stop(),
        delivery: stop({ postcode: "602 00", city: "Brno" }),
        price: { source: "TARIFF" },
        scope: "FTL",
        version: c.version,
        reprice: false,
      }),
    ).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("brought by the customer: our warehouse expects the goods from the booking on, and hears of every change (TRC-2905)", async () => {
    const booking = {
      quoteNumber: null,
      serviceLevel: "D1" as const,
      pickupDate: "2026-10-15",
      pickupTime: "09:30",
      pickup: stop(),
      delivery: stop({ postcode: "602 00", city: "Brno" }),
      load: load(),
      price: { source: "TARIFF" as const },
      scope: "LTL" as const,
      selfDelivered: true,
      lastMile: "OWN_RUN" as const,
    };
    const c = await consignmentService.create(user, { ...booking, shipmentId: SHIPMENT, customerId: CUSTOMER });
    const { pieces, weightKg, cbm } = c.load;
    expect(outboxOf("expect_arrival").map((r) => r.payload)).toEqual([
      { shipmentId: SHIPMENT, tripRef: c.ref, tripKind: "CUSTOMER_DELIVERY", tripId: c.id, haulierName: c.customerName, plate: "", driver: "", driverPhone: "", expectedAt: "2026-10-15T07:30:00.000Z", pieces, weightKg, cbm },
    ]);
    const edit = (over: object) => consignmentService.update(user, c.id, { ...booking, version: cOf(c.id).version, reprice: false, promiseReason: "Customer asked", ...over });
    // A note changes nothing for the warehouse; another day (no hour given: 14:00) does.
    await edit({ pickup: stop({ notes: "Ring the bell" }) });
    expect(outboxOf("expect_arrival")).toHaveLength(1);
    await edit({ pickupDate: "2026-10-16", pickupTime: null });
    expect(outboxOf("expect_arrival").at(-1)!.payload).toMatchObject({ tripRef: c.ref, expectedAt: "2026-10-16T12:00:00.000Z" });
    // Collected after all: no longer expected from the customer - and expected again when it is brought.
    await edit({ pickupDate: "2026-10-16", pickupTime: null, selfDelivered: false });
    expect(outboxOf("cancel_expected").map((r) => r.payload)).toEqual([{ shipmentId: SHIPMENT, tripRef: c.ref }]);
    await edit({ pickupDate: "2026-10-16", pickupTime: null });
    expect(outboxOf("expect_arrival")).toHaveLength(3);
    // Cancelled: withdrawn.
    await consignmentService.cancel(user, c.id, "Customer called it off");
    expect(outboxOf("cancel_expected")).toHaveLength(2);
  });

  it("collected by a pick-up run: the booking announces nothing (the trip does); after the gate-in no edit does either", async () => {
    const collected = await ltl();
    await consignmentService.cancel(user, collected.id, "Not needed");
    expect(outboxOf("cancel_expected")).toEqual([]);
    const at = new Date("2026-10-15T07:00:00.000Z");
    expect(customerDelivery({ ...cOf(collected.id), cancelledAt: null, selfDelivered: true })).not.toBeNull();
    expect(customerDelivery({ ...cOf(collected.id), cancelledAt: null, selfDelivered: true, gateInAt: at })).toBeNull();
    expect(customerDelivery({ ...cOf(collected.id), cancelledAt: null, selfDelivered: true, scope: "FTL" })).toBeNull();
  });

  it("draws the legs again when the last mile changes while every leg is open; refuses once a leg is planned", async () => {
    const c = await ltl();
    const fields = { quoteNumber: null, serviceLevel: "D1" as const, pickupDate: c.pickupDate, pickupTime: null, pickup: stop({ name: "Alfa" }), delivery: stop({ name: "Beta", city: "Brno", postcode: "60200" }), load: c.load, price: { source: "TARIFF" as const }, reprice: false };
    const brought = await consignmentService.update(user, c.id, { ...fields, scope: "LTL", selfDelivered: true, lastMile: "OWN_RUN", version: c.version });
    expect(brought.legs.map((l) => l.kind)).toEqual(["DELIVERY"]);
    await ltlService.createTrip(user, { kind: "DELIVERY_RUN", date: "2026-10-16", haulierCustomerId: HAULIER, vehicleTypeCode: "van", legIds: [brought.legs[0]!.id], price: manual(1000) });
    const now = await consignmentService.get(user, c.id);
    await expect(consignmentService.update(user, c.id, { ...fields, scope: "LTL", selfDelivered: false, lastMile: "OWN_RUN", version: now.version })).rejects.toThrow(/take its legs off/);
  });
});

describe("planning board", () => {
  // TC-0090: the board is shown without our warehouse's address; only a new trip waits for it.
  it("shows the open legs without our warehouse's address, and refuses only a new trip", async () => {
    const a = await ltl({ pickupDate: "2026-10-14" });
    vi.mocked(settingsService.get).mockResolvedValue(withHub({ name: "", street: "", postcode: "", city: "", country: "CZ" }));
    const board = await ltlService.board(user, "2026-10-15", "PICKUP_RUN");
    expect(board.unplanned.map((l) => l.consignmentRef)).toEqual([a.ref]);
    await expect(pickupRun([legOf(a.id, "PICKUP")])).rejects.toThrow("Set the warehouse address in Trucking settings");
  });

  it("shows the open legs of the kind with deadlines and the day's trips with fill and stops; a partner's delivery is not on our runs", async () => {
    const a = await ltl({ pickupDate: "2026-10-14" });
    const b = await ltl({ pickupDate: "2026-10-16", lastMileOf: "PARTNER" });
    const pickups = await ltlService.board(user, "2026-10-15", "PICKUP_RUN");
    expect(pickups.unplanned.map((l) => [l.consignmentRef, l.deadline])).toEqual([
      [a.ref, "overdue"],
      [b.ref, "tomorrow"],
    ]);
    const deliveries = await ltlService.board(user, "2026-10-16", "DELIVERY_RUN");
    expect(deliveries.unplanned.map((l) => l.consignmentRef)).toEqual([a.ref]);
    await pickupRun([legOf(a.id, "PICKUP")]);
    const after = await ltlService.board(user, "2026-10-15", "PICKUP_RUN");
    expect(after.unplanned.map((l) => l.consignmentRef)).toEqual([b.ref]);
    expect(after.trips).toHaveLength(1);
    expect(after.trips[0]).toMatchObject({ kind: "PICKUP_RUN", haulierName: "Bravo", buyTotal: 3000, transportOrderSent: false });
    expect(after.trips[0]!.fill).toEqual({ ldm: 0.8, kg: 500, palletPlaces: 2, ldmPercent: 26.7, kgPercent: 41.7, palletPlacesPercent: 33.3 });
    expect(after.trips[0]!.stops.map((s) => s.consignmentRef)).toEqual([a.ref]);
  });
});

describe("pick-up runs: legs, cost split and costs per job", () => {
  it("splits an agreed price over the legs by chargeable weight and pushes one buying line per job", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 1000 });
    const c = await ltl({ weightKg: 1500, shipment: SHIPMENT2 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP"), legOf(c.id, "PICKUP")], manual(1000));
    expect(trip).toMatchObject({ kind: "PICKUP_RUN", status: "DRAFT", stopOrder: [legOf(a.id, "PICKUP").id, legOf(b.id, "PICKUP").id, legOf(c.id, "PICKUP").id] });
    expect(trip.legs.map((l) => l.costShareCzk)).toEqual([166.67, 333.33, 500]);
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT}`)!.buying).toEqual([
      expect.objectContaining({ description: `${trip.ref} pick-up run share (2 of 3 consignments)`, amount: 500, currency: "CZK", vendor: "Bravo" }),
    ]);
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT2}`)!.buying[0]!.amount).toBe(500);
    // Only the pick-up is planned: the delivery leg is still open.
    expect(cOf(a.id).status).toBe("BOOKED");
    const detail = await consignmentService.get(user, a.id);
    expect(detail).toMatchObject({ buyCzk: 166.67, tripRef: trip.ref, haulierName: "Bravo" });
  });

  it("uses the haulier's cost-split basis (LDM)", async () => {
    vi.mocked(haulierRepository.findMany).mockResolvedValue([
      { profile: { customerId: HAULIER, costSplitBasis: "ldm", adrCapable: true, vehicleTypes: [], blocked: false, blockedAt: null }, lanes: [] } as never,
    ]);
    const a = await ltl({ weightKg: 2000, loadOver: { ldm: 1 } });
    const b = await ltl({ weightKg: 100, loadOver: { ldm: 3 } });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], manual(1000));
    expect(trip.legs.map((l) => l.costShareCzk)).toEqual([250, 750]);
  });

  it("is PLANNED once every leg is planned", async () => {
    const a = await ltl();
    await pickupRun([legOf(a.id, "PICKUP")]);
    await ltlService.createTrip(user, { kind: "DELIVERY_RUN", date: "2026-10-16", haulierCustomerId: HAULIER2, vehicleTypeCode: "van", legIds: [legOf(a.id, "DELIVERY").id], price: manual(800) });
    expect(cOf(a.id).status).toBe("PLANNED");
    expect((await consignmentService.get(user, a.id)).buyCzk).toBe(3800);
    // The delivery run's invoice is approved: that leg's real share replaces its estimate, the pick-up stays an estimate.
    const delivery = legOf(a.id, "DELIVERY");
    store.realCosts = [{ legId: delivery.id, consignmentId: a.id, tripId: delivery.tripId, realCzk: 700, invoiceNumber: "TEST-PINV-007" }];
    expect(await consignmentService.get(user, a.id)).toMatchObject({ buyCzk: 3700, buyReal: false, buyInvoiceNumbers: ["TEST-PINV-007"] });
  });

  it("refuses legs of another kind, legs already planned, a blocked haulier and a missing hub", async () => {
    const a = await ltl();
    await expect(pickupRun([legOf(a.id, "DELIVERY")])).rejects.toThrow(/delivery leg cannot go on a pick-up run/);
    await pickupRun([legOf(a.id, "PICKUP")]);
    await expect(pickupRun([legOf(a.id, "PICKUP")])).rejects.toThrow(/already planned/);
    vi.mocked(haulierService.get).mockResolvedValueOnce(haulier(HAULIER, "Bravo", { status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked: claims" }] }));
    await expect(pickupRun([])).rejects.toThrow("Bravo cannot be put on a trip: Blocked: claims");
    vi.mocked(settingsService.get).mockResolvedValue(withHub({ name: "", street: "", postcode: "", city: "", country: "CZ" }));
    await expect(pickupRun([])).rejects.toThrow("Set the warehouse address in Trucking settings");
  });

  it("puts no more goods on a blocked haulier's run; taking off stays (Council Outlay 16, D25)", async () => {
    const [a, b] = [await ltl(), await ltl({ shipment: SHIPMENT2 })];
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(1000));
    vi.mocked(haulierService.get).mockResolvedValue(haulier(HAULIER, "Bravo", { status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked: claims" }] }));
    await expect(ltlService.assignLegs(user, trip.id, { add: [legOf(b.id, "PICKUP").id], remove: [], stopOrder: null, version: trip.version })).rejects.toThrow("Bravo cannot be put on a trip: Blocked: claims");
    expect((await ltlService.assignLegs(user, trip.id, { add: [], remove: [legOf(a.id, "PICKUP").id], stopOrder: null, version: trip.version })).legs).toEqual([]);
  });

  it("adds and removes legs with the version read; a removed job's lines are removed and the price split again", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 500, shipment: SHIPMENT2 });
    const c = await ltl({ weightKg: 1000 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], manual(1000));
    await expect(ltlService.assignLegs(user, trip.id, { add: [], remove: [], stopOrder: null, version: trip.version - 1 })).rejects.toMatchObject({ code: "aborted" });
    const next = await ltlService.assignLegs(user, trip.id, { add: [legOf(c.id, "PICKUP").id], remove: [legOf(b.id, "PICKUP").id], stopOrder: null, version: trip.version });
    expect(next.legs.map((l) => [l.consignmentRef, l.costShareCzk])).toEqual([
      [a.ref, 333.33],
      [c.ref, 666.67],
    ]);
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT2}`)).toEqual({ sourceRef: `trucking:trip:${trip.id}:job:${SHIPMENT2}`, buying: [], selling: [] });
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT}`)!.buying[0]).toMatchObject({ amount: 1000, description: `${trip.ref} pick-up run share (2 of 2 consignments)` });
    expect(legOf(b.id, "PICKUP")).toMatchObject({ tripId: null, status: "OPEN", costShareCzk: null });
    // Taken off, it waits for a trip again and says so.
    expect(cOf(b.id).status).toBe("BOOKED");
    const reordered = await ltlService.assignLegs(user, trip.id, { add: [], remove: [], stopOrder: [legOf(c.id, "PICKUP").id, legOf(a.id, "PICKUP").id], version: next.version });
    expect(reordered.legs.map((l) => l.consignmentRef)).toEqual([c.ref, a.ref]);
    expect(eventsOf("legs_planned").map((e) => (e.payload as { summary: string }).summary)).toContain(`Pick-up taken off ${trip.ref} (Bravo)`);
  });

  it("prices from the tariff: a TRIP-band tariff once for the trip, otherwise each leg and summed; follows the legs", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 700 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], { source: "TARIFF" });
    expect(trip.buy).toMatchObject({ source: "TARIFF", total: 1200, tariffName: "Tariff a1 (per consignment)" });
    expect(trip.buy!.lines.map((l) => l.label)).toEqual([`${a.ref}: Freight`, `${b.ref}: Freight`]);
    const req = vi.mocked(rateService.rate).mock.calls.at(-1)![1];
    expect(req).toMatchObject({ scope: "LTL", fromPostcode: "11000", toPostcode: "25001", weightKg: 700 });
    const fewer = await ltlService.assignLegs(user, trip.id, { add: [], remove: [legOf(b.id, "PICKUP").id], stopOrder: null, version: trip.version });
    expect(fewer.buy!.total).toBe(500);
    expect(fewer.legs[0]!.costShareCzk).toBe(500);

    const lh = await ltl({ lastMileOf: "PARTNER" });
    vi.mocked(customers.customerSiteList).mockResolvedValue({ data: [{ id: DEPOT, kind: "delivery", label: "depot", postcode: "70200", city: "Ostrava", country: "CZ" }] } as never);
    await ltlService.legPartner(user, legOf(lh.id, "DELIVERY").id, { haulierCustomerId: HAULIER2, depotSiteId: DEPOT, price: manual(400) });
    const line = await ltlService.createTrip(user, { kind: "LINEHAUL", date: "2026-10-16", haulierCustomerId: HAULIER, vehicleTypeCode: "tautliner_136", legIds: [legOf(lh.id, "LINEHAUL").id], price: { source: "TARIFF" } });
    expect(line.buy).toMatchObject({ total: 7000, tariffName: "Tariff a1" });
    expect(vi.mocked(rateService.rate).mock.calls.at(-1)![1]).toMatchObject({ scope: "LINEHAUL", fromPostcode: "25001", toPostcode: "70200" });
  });

  it("re-prices with an agreed price and splits it again", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 1500 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], manual(1000));
    const repriced = await ltlService.reprice(user, trip.id, manual(2000));
    expect(repriced.legs.map((l) => l.costShareCzk)).toEqual([500, 1500]);
    expect(eventsOf("trip_repriced")).toHaveLength(1);
    expect(store.trips.find((t) => t.id === trip.id)!.buyRepricedAt ?? null).toBeNull();
  });

  it("locks the price once the transport order is sent: a manager with a reason (flagged), never once on a haulier invoice (decision 7)", async () => {
    const a = await ltl({ weightKg: 500 });
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(1000));
    store.trips.find((t) => t.id === trip.id)!.orderSentAt = new Date("2026-10-15T07:00:00Z");
    await expect(ltlService.reprice(user, trip.id, manual(2000))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(ltlService.reprice(manager, trip.id, { source: "TARIFF" })).rejects.toMatchObject({ code: "invalid_argument" });
    await ltlService.reprice(manager, trip.id, manual(1200), "waiting time agreed");
    expect(store.trips.find((t) => t.id === trip.id)).toMatchObject({ buy: expect.objectContaining({ total: 1200 }), buyRepricedAt: expect.any(Date), buyRepricedBy: "Jana Nováková" });
    expect(eventsOf("trip_repriced").at(-1)!.payload).toMatchObject({
      reason: "waiting time agreed",
      facts: { afterOrder: true, priceBefore: { total: 1000, currency: "CZK" }, priceAfter: { total: 1200, currency: "CZK" } },
    });
    invoices.targetUses.mockResolvedValue([{ invoiceNumber: "FV-12" }]);
    await expect(ltlService.reprice(manager, trip.id, manual(1500), "more")).rejects.toMatchObject({
      code: "failed_precondition",
      message: `Trip ${trip.ref} is on haulier invoice FV-12: its price can no longer change`,
    });
  });

  it("after the transport order is sent, legs on or off keep the agreed tariff price", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 700 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], { source: "TARIFF" });
    const row = store.trips.find((t) => t.id === trip.id)!;
    row.orderSentAt = new Date("2026-10-15T07:00:00Z");
    const fewer = await ltlService.assignLegs(user, trip.id, { add: [], remove: [legOf(b.id, "PICKUP").id], stopOrder: null, version: row.version });
    expect(fewer.buy!.total).toBe(1200);
    expect(eventsOf("trip_legs_changed").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("the agreed price 1200 CZK stays") });
  });

  it("warns (never blocks) about ADR on a haulier without ADR and an overloaded van", async () => {
    const a = await ltl({ weightKg: 1500, loadOver: { adr: true, adrUn: "1263", adrClass: "3" } });
    const trip = await pickupRun([legOf(a.id, "PICKUP")]);
    expect(trip.warnings).toEqual(["Over capacity: 1,500 of 1,200 kg", `${a.ref} is ADR goods and Bravo is not ADR-capable`]);
  });

  it("shows the fill and the warnings in the trips list too", async () => {
    const a = await ltl({ weightKg: 1500, loadOver: { adr: true, adrUn: "1263", adrClass: "3" } });
    const trip = await pickupRun([legOf(a.id, "PICKUP")]);
    const [item] = (await tripService.list(user, {})).trips.filter((t) => t.id === trip.id);
    expect(item).toMatchObject({ kind: "PICKUP_RUN", fill: trip.fill, warnings: trip.warnings });
  });

  it("counts the company's days off when it says a promise can't be kept (mock test run system-30)", async () => {
    const a = await ltl({ weightKg: 500 });
    const trip = await pickupRun([legOf(a.id, "PICKUP")]);
    const warnings = async () => (await tripService.list(user, {})).trips.find((t) => t.id === trip.id)!.warnings;
    expect(await warnings()).toEqual([]);
    // The company closed for the two weeks after the pick-up.
    const closed = Array.from({ length: 14 }, (_, i) => addDays(trip.plannedPickupDate, i + 1));
    vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: closed });
    expect(await warnings()).toEqual([expect.stringMatching(/is promised for .*, before this trip can get it there/)]);
    // Unread, only the weekends and the statutory holidays are known: the list still opens.
    vi.mocked(holidays._internalHolidaysNational).mockRejectedValueOnce(new Error("down"));
    expect(await warnings()).toEqual([]);
    vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: [] });
  });
});

describe("transport order, our warehouse and the trip's stamps", () => {
  it("sends the run's order (one PDF with every stop, no haulier link), orders the consignments and announces the trip to the warehouse per job", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 300, shipment: SHIPMENT2 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], manual(600));
    const sent = await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    expect(sent.recordedOnly).toBe(true);
    expect(sent.trip.status).toBe("ORDERED");
    expect(store.links).toHaveLength(0);
    // No link on an LTL trip, so none is given to copy either.
    expect(sent.haulierLink).toBeNull();
    const doc = vi.mocked(buildLtlTransportOrderPdf).mock.calls[0]![0];
    expect(doc.stops.map((s) => [s.kind, s.consignmentRef])).toEqual([
      ["PICKUP", a.ref],
      ["PICKUP", b.ref],
    ]);
    expect(cOf(a.id).status).toBe("ORDERED");
    expect(outboxOf("expect_arrival").map((r) => r.payload)).toEqual([
      expect.objectContaining({ shipmentId: SHIPMENT, tripRef: trip.ref, tripKind: "PICKUP_RUN", tripId: trip.id, haulierName: "Bravo", weightKg: 500, pieces: 2, expectedAt: "2026-10-15T12:00:00.000Z" }),
      expect.objectContaining({ shipmentId: SHIPMENT2, weightKg: 300 }),
    ]);
    // A new plate is announced again; a job taken off the trip is withdrawn.
    const t = await tripService.get(user, trip.id);
    await tripService.update(user, trip.id, { vehicleTypeCode: "van", tractorPlate: "1ab 2345", trailerPlate: "", driverName: "Petr", driverPhone: "+420 601 111 222", version: t.version });
    expect(outboxOf("expect_arrival").at(-1)!.payload).toMatchObject({ plate: "1AB2345", driver: "Petr", expectedAt: "2026-10-15T12:00:00.000Z" });
    // The hour our warehouse expects it (TRC-2951): entered, kept by a save that does not name it, and back to the usual one.
    const vehicle = { vehicleTypeCode: "van", tractorPlate: "1AB 2345", trailerPlate: "", driverName: "Petr", driverPhone: "+420 601 111 222" };
    const version = async () => (await tripService.get(user, trip.id)).version;
    expect(t.warehouseTime).toBe("14:00");
    expect(await tripService.update(user, trip.id, { ...vehicle, warehouseTime: "10:30", version: await version() })).toMatchObject({ warehouseTime: "10:30" });
    expect(outboxOf("expect_arrival").at(-1)!.payload).toMatchObject({ expectedAt: "2026-10-15T08:30:00.000Z" });
    expect(await tripService.update(user, trip.id, { ...vehicle, driverName: "Pavel", version: await version() })).toMatchObject({ warehouseTime: "10:30" });
    await expect(tripService.update(user, trip.id, { ...vehicle, warehouseTime: "25:00", version: await version() })).rejects.toThrow("like 10:00");
    expect(await tripService.update(user, trip.id, { ...vehicle, warehouseTime: null, version: await version() })).toMatchObject({ warehouseTime: "14:00" });
    const t2 = await tripService.get(user, trip.id);
    await ltlService.assignLegs(user, trip.id, { add: [], remove: [legOf(b.id, "PICKUP").id], stopOrder: null, version: t2.version });
    expect(outboxOf("cancel_expected").map((r) => r.payload)).toEqual([{ shipmentId: SHIPMENT2, tripRef: trip.ref }]);
  });

  it("refuses the order while a consignment's margin (its share of the trip) is below the floor", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(3000));
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).rejects.toThrow(`${a.ref}: The margin is below the floor`);
    await consignmentService.approveMargin(manager, a.id, "new customer, worth it");
    const file = await transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" });
    expect(file.fileName).toBe(`${trip.ref}.pdf`);
  });

  it("refuses the order of a run carrying a customer its screening found since the booking, as on FTL (mock-test run system-28)", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    const hit = (async ({ customerIds }: { customerIds: string[] }) => ({
      parties: customerIds.map((id) => ({ id, companyName: "", result: id === CUSTOMER ? "match" : "clear", screenedAt: new Date().toISOString() })),
    })) as never;
    vi.mocked(customers._internalScreeningOf).mockImplementation(hit);
    try {
      await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({
        code: "failed_precondition",
        message: expect.stringMatching(new RegExp(`^${a.ref}: .*its sanctions screening found a match`)),
      });
      await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).rejects.toMatchObject({ code: "failed_precondition" });
      expect(store.trips.find((t) => t.id === trip.id)!.orderSentAt ?? null).toBeNull();
    } finally {
      vi.mocked(customers._internalScreeningOf).mockReset();
      vi.mocked(customers._internalScreeningOf).mockImplementation((async ({ customerIds }: { customerIds: string[] }) => ({
        parties: customerIds.map((id) => ({ id, companyName: "", result: "clear", screenedAt: new Date().toISOString() })),
      })) as never);
    }
  });

  it("cancels a trip until the truck leaves: legs back to planning, lines removed, the warehouse told", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    const cancelled = await tripService.cancel(user, trip.id, "haulier has no truck", "HAULIER");
    expect(cancelled.cancellation).toMatchObject({ reason: "haulier has no truck", cause: "HAULIER" });
    expect(cancelled.status).toBe("CANCELLED");
    expect(legOf(a.id, "PICKUP")).toMatchObject({ tripId: null, status: "OPEN" });
    expect(cOf(a.id).status).toBe("BOOKED");
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT}`)!.buying).toEqual([]);
    expect(outboxOf("cancel_expected").map((r) => r.payload)).toEqual([{ shipmentId: SHIPMENT, tripRef: trip.ref }]);
    // The leg no longer names the trip: the consignment's own history says who took it off.
    expect(eventsOf("legs_planned").at(-1)).toMatchObject({ consignmentId: a.id, tripId: trip.id, byUserId: user.userID, payload: { summary: `Pick-up taken off ${trip.ref} (Bravo)` } });
  });

  it("stamps departure then arrival; a pick-up run's arrival stamps the pick-ups and the legs can no longer change", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await expect(ltlService.tripStamp(user, trip.id, "departed", null)).rejects.toThrow("Send the transport order first");
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    await expect(ltlService.tripStamp(user, trip.id, "arrived", null)).rejects.toThrow("Stamp the departure first");
    const gone = await ltlService.tripStamp(user, trip.id, "departed", null);
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toThrow("The trip is already on its way");
    expect(gone.status).toBe("IN_TRANSIT");
    await expect(ltlService.tripStamp(user, trip.id, "departed", null)).rejects.toMatchObject({ code: "already_exists" });
    await expect(ltlService.assignLegs(user, trip.id, { add: [], remove: [legOf(a.id, "PICKUP").id], stopOrder: null, version: gone.version })).rejects.toThrow(/truck has left/);
    await expect(tripService.cancel(manager, trip.id, "too late now", "OURS")).rejects.toThrow(/truck has left/);
    const back = await ltlService.tripStamp(user, trip.id, "arrived", null);
    expect(back.status).toBe("DONE");
    expect(cOf(a.id)).toMatchObject({ status: "PICKED_UP", pickedUpBy: "Jana Nováková" });
    // The pick-up the arrival stamped is the run's stamp, not one of its own: the audit line counts the run's once.
    expect(eventsOf("stamp_set").find((e) => e.consignmentId === a.id)).toMatchObject({ tripId: trip.id, payload: { facts: { kind: "pickedUp", source: "USER", byRun: true } } });
  });

  it("goods a pick-up run left at the shipper come off it and wait for another (Owl Council 4, K5)", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 500, shipment: SHIPMENT2 });
    const leg = legOf(b.id, "PICKUP");
    const trip = await pickupRun([legOf(a.id, "PICKUP"), leg], manual(1000));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    await expect(ltlService.notLoaded(user, trip.id, leg.id, "Not ready")).rejects.toThrow("has not left yet");
    await ltlService.tripStamp(user, trip.id, "departed", null);
    await ltlService.tripStamp(user, trip.id, "arrived", null);
    expect(cOf(b.id)).toMatchObject({ status: "PICKED_UP" });
    await expect(ltlService.notLoaded(user, trip.id, leg.id, "x")).rejects.toThrow();
    const after = await ltlService.notLoaded(user, trip.id, leg.id, "Not ready at the ramp");
    expect(after.legs.map((l) => [l.consignmentRef, l.costShareCzk])).toEqual([[a.ref, 1000]]);
    expect(legOf(b.id, "PICKUP")).toMatchObject({ tripId: null, status: "OPEN", costShareCzk: null });
    expect(cOf(b.id)).toMatchObject({ status: "BOOKED", pickedUpAt: null, pickedUpBy: null });
    expect(cOf(a.id)).toMatchObject({ status: "PICKED_UP" });
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT2}`)).toMatchObject({ buying: [] });
    expect(eventsOf("stamp_voided").at(-1)).toMatchObject({ consignmentId: b.id, payload: { reason: "Not ready at the ramp", facts: { kind: "pickedUp" } } });
    await expect(ltlService.notLoaded(user, trip.id, leg.id, "Again")).rejects.toThrow("not on this run");
  });

  it("goods somebody stamped picked up are not marked Not loaded before a manager voids that stamp", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    await consignmentService.stamp(user, a.id, "pickedUp", null);
    vi.setSystemTime(Date.now() + 60_000);
    await ltlService.tripStamp(user, trip.id, "departed", null);
    await ltlService.tripStamp(user, trip.id, "arrived", null);
    await expect(ltlService.notLoaded(user, trip.id, legOf(a.id, "PICKUP").id, "Left behind")).rejects.toThrow("a manager voids that stamp first");
  });

  it("a blocked haulier's run that it confirmed goes out again and prints; one it never confirmed does not (Council Outlay 16, D25 (c))", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    vi.mocked(haulierService.get).mockImplementation(async () => haulier(HAULIER, "Bravo", { status: "blocked", issues: [{ code: "blocked", severity: "block", message: "Blocked: claims" }] }));
    const again = () => transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    await expect(again()).rejects.toThrow("Bravo cannot be used: Blocked: claims");
    store.trips.find((t) => t.id === trip.id)!.confirmedAt = new Date();
    await expect(again()).resolves.toMatchObject({ recordedOnly: true });
    await expect(transportOrderService.pdf(user, trip.id, { pickupPin: null, language: "en" })).resolves.toMatchObject({ contentType: "application/pdf" });
  });

  it("a run a blocked haulier had not confirmed leaves only on a manager's stamp, which the audit line counts (Council Outlay 16, D25 (c))", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      await expect(ltlService.tripStamp(user, trip.id, "departed", null)).rejects.toMatchObject({
        code: "failed_precondition",
        message: "Bravo is blocked and had not confirmed the order: only a manager stamps Departed now",
      });
      await expect(ltlService.tripStampChecked(user, trip.id, "departed", null, { by: "Bravo driver" })).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_ON_HOLD_HAULIER });
      expect(eventsOf("trip_stamp_set")).toHaveLength(0);
      expect((await ltlService.tripStamp(manager, trip.id, "departed", null)).status).toBe("IN_TRANSIT");
      expect(eventsOf("trip_stamp_set").at(-1)).toMatchObject({ tripId: trip.id, payload: { facts: { source: "USER", blockedOverride: true } } });
      // The block alone needs no reason: none given, none kept.
      expect(eventsOf("trip_stamp_set").at(-1)!.payload).not.toHaveProperty("reason");
      // Once it left, the run is running work: anyone stamps its arrival, and it is no override.
      expect((await ltlService.tripStamp(user, trip.id, "arrived", null)).status).toBe("DONE");
      expect(eventsOf("trip_stamp_set").at(-1)).toMatchObject({ payload: { facts: { source: "USER" } } });
      expect((eventsOf("trip_stamp_set").at(-1)!.payload as { facts: object }).facts).not.toHaveProperty("blockedOverride");
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a run whose haulier's papers ended since the send leaves on a manager's stamp with the reason, kept for the audit line (Owl Council 4, F5)", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ insuranceValidTo: "2026-10-14" }));
    try {
      await expect(ltlService.tripStamp(user, trip.id, "departed", null, "New policy seen")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/insurance expired .*only a manager stamps Departed now, with the reason/) });
      await expect(ltlService.tripStamp(manager, trip.id, "departed", null)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("with the reason") });
      expect(eventsOf("trip_stamp_set")).toHaveLength(0);
      expect((await ltlService.tripStamp(manager, trip.id, "departed", null, " New policy seen, the copy comes today ")).status).toBe("IN_TRANSIT");
      expect(eventsOf("trip_stamp_set").at(-1)).toMatchObject({
        tripId: trip.id,
        payload: { reason: "New policy seen, the copy comes today", summary: expect.stringContaining("(New policy seen, the copy comes today)"), facts: { papersOverride: ["insurance_expired"] } },
      });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a blocked haulier whose papers ended besides: the reason the page asks of the manager is kept with the block's override, run and FTL alike (re-review of system-29)", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true, insuranceValidTo: "2026-10-14" }));
    try {
      await consignmentService.stamp(manager, a.id, "pickedUp", null, undefined, " Goods already loaded ");
      expect(eventsOf("consignment_updated").at(-1)).toMatchObject({
        consignmentId: a.id,
        payload: { reason: "Goods already loaded", summary: expect.stringContaining("is blocked and had not confirmed the order (Goods already loaded)"), facts: { blockedOverride: true } },
      });
      expect((await ltlService.tripStamp(manager, trip.id, "departed", null, " New policy seen, the copy comes today ")).status).toBe("IN_TRANSIT");
      expect(eventsOf("trip_stamp_set").at(-1)).toMatchObject({
        tripId: trip.id,
        payload: { reason: "New policy seen, the copy comes today", summary: expect.stringContaining("is blocked and had not confirmed the order (New policy seen, the copy comes today)"), facts: { blockedOverride: true } },
      });
      // The block's override, not the papers': these are not asked besides.
      expect((eventsOf("trip_stamp_set").at(-1)!.payload as { facts: object }).facts).not.toHaveProperty("papersOverride");
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a confirmed run of a blocked haulier leaves on anyone's stamp: the block stops new work only", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    store.trips.find((t) => t.id === trip.id)!.confirmedAt = new Date();
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      expect((await ltlService.tripStamp(user, trip.id, "departed", null)).status).toBe("IN_TRANSIT");
      expect((eventsOf("trip_stamp_set").at(-1)!.payload as { facts: object }).facts).not.toHaveProperty("blockedOverride");
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("refuses a run's stamp dated before its bookings: the first for a departure, every one an arrival picks up (Council Outlay 16, D32)", async () => {
    const [first, last] = [await ltl(), await ltl()];
    const trip = await pickupRun([legOf(first.id, "PICKUP"), legOf(last.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    cOf(first.id).createdAt = ago(5);
    cOf(last.id).createdAt = ago(2);
    const before = (ref: string) => `The stamp time cannot be before ${ref} was booked`;
    await expect(ltlService.tripStamp(user, trip.id, "departed", ago(6).toISOString())).rejects.toThrow(before(first.ref));
    expect((await ltlService.tripStamp(user, trip.id, "departed", ago(4).toISOString())).status).toBe("IN_TRANSIT");
    await expect(ltlService.tripStamp(user, trip.id, "arrived", ago(3).toISOString())).rejects.toThrow(before(last.ref));
    expect(cOf(last.id).pickedUpAt ?? null).toBeNull();
    // Asked again of the rows under the lock: a booking that came onto the run after the first check.
    vi.mocked(consignmentRepository.findMany).mockResolvedValueOnce([cOf(first.id)]);
    await expect(ltlService.tripStamp(user, trip.id, "arrived", ago(3).toISOString())).rejects.toThrow(before(last.ref));
    expect(cOf(first.id).pickedUpAt ?? null).toBeNull();
    expect((await ltlService.tripStamp(user, trip.id, "arrived", ago(1).toISOString())).status).toBe("DONE");
  });

  it("goods of a run a blocked haulier had not confirmed are stamped Picked up by a manager only, counted on the audit line, as on an FTL order (D25 (c))", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ blocked: true }));
    try {
      await expect(consignmentService.stamp(user, a.id, "pickedUp", null)).rejects.toMatchObject({ code: "failed_precondition", message: "Bravo is blocked and had not confirmed the order: only a manager stamps Picked up now" });
      expect(cOf(a.id).pickedUpAt).toBeNull();
      await consignmentService.stamp(manager, a.id, "pickedUp", null);
      expect(cOf(a.id).pickedUpAt).not.toBeNull();
      expect(eventsOf("consignment_updated").at(-1)).toMatchObject({ consignmentId: a.id, tripId: trip.id, payload: { facts: { blockedOverride: true } } });
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("goods of a run whose haulier's papers ended are stamped Picked up by a manager with the reason; a confirmed run's by anyone", async () => {
    const [a, b] = [await ltl(), await ltl({ shipment: SHIPMENT2 })];
    const run = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    const confirmed = await pickupRun([legOf(b.id, "PICKUP")], manual(600));
    for (const t of [run, confirmed]) await transportOrderService.send(user, t.id, { pickupPin: null, language: "en", to: [], note: "" });
    store.trips.find((t) => t.id === confirmed.id)!.confirmedAt = new Date();
    vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier({ insuranceValidTo: "2026-10-14" }));
    try {
      await expect(consignmentService.stamp(user, a.id, "pickedUp", null, undefined, "Seen the new policy")).rejects.toMatchObject({ message: expect.stringMatching(/insurance expired .*only a manager stamps Picked up now, with the reason/) });
      await expect(consignmentService.stamp(manager, a.id, "pickedUp", null)).rejects.toMatchObject({ message: expect.stringContaining("with the reason") });
      await consignmentService.stamp(manager, a.id, "pickedUp", null, undefined, "Seen the new policy");
      expect(eventsOf("consignment_updated").at(-1)).toMatchObject({ consignmentId: a.id, tripId: run.id, payload: { reason: "Seen the new policy", facts: { papersOverride: ["insurance_expired"] } } });
      await consignmentService.stamp(user, b.id, "pickedUp", null);
      expect(cOf(b.id).pickedUpAt).not.toBeNull();
    } finally {
      vi.mocked(haulierRepository.find).mockResolvedValue(storedHaulier());
    }
  });

  it("a delivery run (or line haul) leaves only once every consignment on it passed our gate-in", async () => {
    const a = await ltl({ selfDelivered: true });
    const run = await ltlService.createTrip(user, { kind: "DELIVERY_RUN", date: "2026-10-16", haulierCustomerId: HAULIER, vehicleTypeCode: "van", legIds: [legOf(a.id, "DELIVERY").id], price: manual(600) });
    await transportOrderService.send(user, run.id, { pickupPin: null, language: "en", to: [], note: "" });
    await expect(ltlService.tripStamp(user, run.id, "departed", null)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(`gate-in of ${a.ref}`) });
    expect(legOf(a.id, "DELIVERY").status).toBe("PLANNED");
    await ltlService.handleGateStamped({ companyId: COMPANY, shipmentId: SHIPMENT, positionId: "p", wczRef: "", kind: "gateIn", stampKind: "gateIn", at: "2026-10-15T07:00:00.000Z", userId: "" });
    const gone = await ltlService.tripStamp(user, run.id, "departed", null);
    expect(gone.status).toBe("IN_TRANSIT");
  });
});

describe("the warehouse's gate", () => {
  const gate = (kind: GateStampedEvent["kind"], at: string, stampKind: string = kind): GateStampedEvent => ({
    companyId: COMPANY,
    shipmentId: SHIPMENT,
    positionId: "pos-1",
    wczRef: "WCZ2026000011",
    kind,
    stampKind,
    at,
    userId: "00000000-0000-0000-0000-000000000002",
  });

  it("gate-in: AT_HUB, the pick-up done and the promised date final from the gate-in (after the cut-off: next working day); once only", async () => {
    const a = await ltl({ promisedDate: "2026-10-16" });
    await pickupRun([legOf(a.id, "PICKUP")]);
    // 15 Oct 2026 13:00 Prague: after the 12:00 cut-off → counts from Fri 16 → D1 = Mon 19 Oct
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    expect(cOf(a.id)).toMatchObject({ status: "AT_HUB", promisedDate: "2026-10-19", promisedFinal: true });
    expect(cOf(a.id).gateInAt!.toISOString()).toBe("2026-10-15T11:00:00.000Z");
    expect(legOf(a.id, "PICKUP").status).toBe("DONE");
    expect(outboxOf("planned").at(-1)!.payload).toEqual({ plannedDeliveryDate: "2026-10-19" });
    // The history writes the promised day as the screens do (T9).
    expect(eventsOf("gate_in").at(-1)!.payload).toMatchObject({ summary: "Gate-in at our warehouse: 15 Oct 2026 13:00 (WCZ2026000011); promised 19 Oct 2026" });
    const events = eventsOf("gate_in").length;
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    expect(eventsOf("gate_in")).toHaveLength(events);
    const detail = await consignmentService.get(user, a.id);
    expect(detail).toMatchObject({ gateInAt: "2026-10-15T11:00:00.000Z", promisedFinal: true });
  });

  it("the promised day moves after the gate-in with its reason, and the customer is to be told (Owl Council 4, K4)", async () => {
    const a = await ltl({ promisedDate: "2026-10-16" });
    const move = (date: string, reason = "Line haul full") => consignmentService.movePromise(user, a.id, { date, reason, cause: "US" });
    const far = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await expect(move(far)).rejects.toThrow("once LTL goods have their gate-in");
    await pickupRun([legOf(a.id, "PICKUP")]);
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    const first = cOf(a.id).promisedDate;
    await expect(move("2020-01-01")).rejects.toThrow("in the past");
    await expect(move("not a day")).rejects.toThrow("must be a date");
    await expect(move(far, "x")).rejects.toThrow();
    const moved = await move(far);
    expect(moved.promisedDate).toBe(far);
    expect(moved.firstPromise).toMatchObject({ date: first });
    expect(moved.promiseChanges.at(-1)).toMatchObject({ from: first, to: far, cause: "US", toldAt: null });
    expect(moved.needsAttention.join()).toContain("tell the customer");
    expect(outboxOf("planned").at(-1)!.payload).toEqual({ plannedDeliveryDate: far });
    // A long reason is kept at 500 characters in the history, as in the change it stores.
    const later = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    await move(later, `Line haul full ${"x".repeat(600)}`);
    const { reason, summary } = eventsOf("consignment_updated").at(-1)!.payload as { reason: string; summary: string };
    expect(reason).toHaveLength(500);
    expect(summary).toContain(`: ${reason}`);
    expect(summary.length).toBeLessThan(600);
  });

  it("a gate-in that arrives after its void stays taken back; a new stamp after the void counts", async () => {
    const a = await ltl({ promisedDate: "2026-10-16" });
    await pickupRun([legOf(a.id, "PICKUP")]);
    // The void (made at 11:30) is handled first; the gate-in (stamped 11:00) comes again after it.
    await ltlService.handleGateStamped({ ...gate("voided", "2026-10-15T11:30:00.000Z"), stampKind: "gateIn" });
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    expect(cOf(a.id).gateInAt).toBeNull();
    expect(cOf(a.id).status).not.toBe("AT_HUB");
    // Stamped again at 12:00, after the void: applied.
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T12:00:00.000Z"));
    expect(cOf(a.id).gateInAt!.toISOString()).toBe("2026-10-15T12:00:00.000Z");
  });

  it("gate-in without a stamping user: the promised date still goes to the job, as the service identity", async () => {
    const a = await ltl({ promisedDate: "2026-10-16" });
    await pickupRun([legOf(a.id, "PICKUP")]);
    await ltlService.handleGateStamped({ ...gate("gateIn", "2026-10-15T11:00:00.000Z"), userId: "" });
    expect(outboxOf("planned").at(-1)).toMatchObject({ payload: { plannedDeliveryDate: "2026-10-19" }, actingUserId: SERVICE_USER, actingRole: "user" });
  });

  it("gate-in of goods for Slovakia: the final day is one the consignee's country works (K38)", async () => {
    vi.mocked(holidays._internalHolidaysNational).mockImplementation(async ({ country }) => ({ dates: country === "SK" ? ["2026-10-19"] : [] }));
    const a = await ltl({ promisedDate: "2026-10-16" });
    Object.assign(cOf(a.id), { delivery: { ...cOf(a.id).delivery, country: "SK" } });
    await pickupRun([legOf(a.id, "PICKUP")]);
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    expect(cOf(a.id)).toMatchObject({ promisedDate: "2026-10-20", promisedFinal: true });
    vi.mocked(holidays._internalHolidaysNational).mockResolvedValue({ dates: [] });
  });

  it("gate event: the holidays read names the company itself (a pub/sub message carries no login)", async () => {
    const a = await ltl({ promisedDate: "2026-10-16" });
    await pickupRun([legOf(a.id, "PICKUP")]);
    vi.mocked(holidays._internalHolidaysNational).mockClear();
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T11:00:00.000Z"));
    expect(holidays._internalHolidaysNational).toHaveBeenCalled();
    for (const call of vi.mocked(holidays._internalHolidaysNational).mock.calls) {
      expect(call[1]).toMatchObject({ authData: { companyID: COMPANY } });
    }
  });

  it("a gate-out that arrives before its gate-in waits for it (retried), then applies; an old one no longer waits", async () => {
    const own = await ltl();
    const soon = new Date(Date.now() + 60_000).toISOString();
    // Out of order, as after an outage: refused for a retry, and not recorded as seen.
    await expect(ltlService.handleGateStamped(gate("gateOut", soon))).rejects.toThrow("before its gate-in");
    expect(cOf(own.id).status).not.toBe("OUT_FOR_DELIVERY");
    await ltlService.handleGateStamped(gate("gateIn", new Date(Date.now() - 60_000).toISOString()));
    expect(cOf(own.id).status).toBe("AT_HUB");
    // The retry now goes through.
    await ltlService.handleGateStamped(gate("gateOut", soon));
    expect(cOf(own.id).status).toBe("OUT_FOR_DELIVERY");

    // A gate-out older than the wait with no gate-in at all is taken as it is (nothing to apply).
    const late = await ltl();
    await expect(
      ltlService.handleGateStamped({ ...gate("gateOut", new Date(Date.now() - 7 * 3600_000).toISOString()), positionId: "pos-2" }),
    ).resolves.toBeUndefined();
    expect(cOf(late.id).status).not.toBe("OUT_FOR_DELIVERY");
  });

  it("gate-out: OUT_FOR_DELIVERY (or ON_LINEHAUL when a line haul follows); voided stamps are taken back", async () => {
    const own = await ltl();
    const partner = await ltl({ lastMileOf: "PARTNER" });
    vi.mocked(customers.customerSiteList).mockResolvedValue({ data: [{ id: DEPOT, kind: "both", label: "depot", postcode: "70200", city: "Ostrava", country: "CZ" }] } as never);
    await ltlService.legPartner(user, legOf(partner.id, "DELIVERY").id, { haulierCustomerId: HAULIER2, depotSiteId: DEPOT, price: manual(400) });
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T09:00:00.000Z"));
    await ltlService.handleGateStamped(gate("gateOut", "2026-10-16T05:00:00.000Z"));
    expect(cOf(own.id).status).toBe("OUT_FOR_DELIVERY");
    expect(cOf(partner.id).status).toBe("ON_LINEHAUL");
    await ltlService.handleGateStamped(gate("voided", "2026-10-16T06:00:00.000Z", "gateOut"));
    expect(cOf(own.id)).toMatchObject({ status: "AT_HUB", gateOutAt: null });
    await ltlService.handleGateStamped(gate("voided", "2026-10-16T06:10:00.000Z", "gateIn"));
    expect(cOf(own.id)).toMatchObject({ gateInAt: null, promisedFinal: false, status: "BOOKED" });
    expect(legOf(own.id, "PICKUP").status).toBe("OPEN");
    expect(eventsOf("gate_voided").length).toBe(4);
  });

  it("ignores a gate event of a job without LTL consignments, or without a job", async () => {
    await ltlService.handleGateStamped({ ...gate("gateIn", "2026-10-15T09:00:00.000Z"), shipmentId: null });
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T09:00:00.000Z"));
    expect(store.events).toHaveLength(0);
  });

  it("a delivery is stamped only after the gate-in and once the goods left our warehouse; it finishes the delivery leg", async () => {
    const a = await ltl({ selfDelivered: true });
    await expect(consignmentService.stamp(user, a.id, "delivered", null)).rejects.toThrow(/no gate-in/);
    await expect(consignmentService.stamp(user, a.id, "pickedUp", null)).rejects.toThrow(/customer brings/);
    await ltlService.handleGateStamped(gate("gateIn", "2026-10-15T07:00:00.000Z"));
    expect(cOf(a.id).status).toBe("AT_HUB");
    // Still in our warehouse: not delivered (his decision).
    await expect(consignmentService.stamp(user, a.id, "delivered", null)).rejects.toThrow("The goods have not left our warehouse yet: stamp the delivery run's departure first");
    await ltlService.handleGateStamped(gate("gateOut", "2026-10-15T09:00:00.000Z"));
    const done = await consignmentService.stamp(user, a.id, "delivered", null);
    expect(done.status).toBe("DELIVERED");
    expect(legOf(a.id, "DELIVERY").status).toBe("DONE");
  });
});

describe("a partner's delivery", () => {
  it("is priced from the partner's BUY tariff (LTL) from its depot, adds the line haul and pushes its own lines", async () => {
    const a = await ltl({ lastMileOf: "PARTNER", weightKg: 400 });
    vi.mocked(customers.customerSiteList).mockResolvedValue({
      data: [
        { id: DEPOT, kind: "delivery", label: "depot", postcode: "70200", city: "Ostrava", country: "CZ" },
        { id: "00000000-0000-0000-0000-0000000000e2", kind: "loading", label: "yard", postcode: "70200", city: "Ostrava", country: "CZ" },
      ],
    } as never);
    const c = await ltlService.legPartner(user, legOf(a.id, "DELIVERY").id, { haulierCustomerId: HAULIER2, depotSiteId: DEPOT, price: { source: "TARIFF" } });
    expect(vi.mocked(rateService.rate).mock.calls.at(-1)![1]).toMatchObject({ scope: "LTL", fromPostcode: "70200", toPostcode: "60200" });
    expect(c.legs.map((l) => [l.kind, l.status])).toEqual([
      ["PICKUP", "OPEN"],
      ["LINEHAUL", "OPEN"],
      ["DELIVERY", "PLANNED"],
    ]);
    const delivery = c.legs.find((l) => l.kind === "DELIVERY")!;
    expect(delivery).toMatchObject({ haulierCustomerId: HAULIER2, depotSiteId: DEPOT, fromText: "Gama depot, 702 00 Ostrava" });
    expect(delivery.buy).toMatchObject({ source: "TARIFF", total: 800 });
    expect(lastCostsOf(`trucking:leg:${delivery.id}`)!.buying[0]).toMatchObject({ amount: 800, description: `${a.ref} partner delivery · Freight` });
    // Back to collecting at our warehouse (a manager: the partner already has it): the line haul goes.
    const again = await ltlService.legPartner(manager, delivery.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(500) });
    expect(again.legs.map((l) => l.kind)).toEqual(["PICKUP", "DELIVERY"]);
    await expect(
      ltlService.legPartner(manager, delivery.id, { haulierCustomerId: HAULIER2, depotSiteId: "00000000-0000-0000-0000-0000000000e2", price: manual(500) }),
    ).rejects.toThrow(/must be a delivery site of Gama/);
  });

  it("once given to the partner its price is a manager's, with a reason, flagged; never once on a haulier invoice (decision 7)", async () => {
    const a = await ltl({ lastMileOf: "PARTNER" });
    const leg = legOf(a.id, "DELIVERY");
    await ltlService.legPartner(user, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(500) });
    await expect(ltlService.legPartner(user, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(900) })).rejects.toMatchObject({
      code: "permission_denied",
      message: `The order for ${a.ref} partner delivery went out to the haulier: only a manager can change its price, with a reason`,
    });
    await ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(900), reason: "fuel surcharge agreed" });
    const row = store.ltlLegs.find((l) => l.id === leg.id)!;
    expect(row.buy).toMatchObject({ total: 900 });
    expect(row.buyRepricedAt).toBeInstanceOf(Date);
    expect(eventsOf("partner_delivery_set").at(-1)!.payload).toMatchObject({
      reason: "fuel surcharge agreed",
      facts: { legId: leg.id, afterOrder: true, priceBefore: { total: 500, currency: "CZK" }, priceAfter: { total: 900, currency: "CZK" } },
    });
    invoices.targetUses.mockResolvedValue([{ invoiceNumber: "FV-77" }]);
    await expect(ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(950), reason: "again" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: `${a.ref} partner delivery is on haulier invoice FV-77: its price can no longer change`,
    });
  });

  it("once given, a manager re-prices it from the tariff with the reason sent beside the price (T8a)", async () => {
    const a = await ltl({ lastMileOf: "PARTNER" });
    const leg = legOf(a.id, "DELIVERY");
    await ltlService.legPartner(user, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(500) });
    // A tariff price carries no reason of its own: without the request's reason it is refused.
    await expect(ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: { source: "TARIFF" } })).rejects.toMatchObject({ code: "invalid_argument" });
    await ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: { source: "TARIFF" }, reason: "the tariff price was agreed after all" });
    expect(store.ltlLegs.find((l) => l.id === leg.id)!.buy).toMatchObject({ source: "TARIFF" });
    expect(eventsOf("partner_delivery_set").at(-1)!.payload).toMatchObject({ reason: "the tariff price was agreed after all", facts: { afterOrder: true } });
    // An agreed price keeps its own "why not the tariff"; the change's reason is the one sent beside it.
    await ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(700), reason: "waiting time agreed" });
    expect(eventsOf("partner_delivery_set").at(-1)!.payload).toMatchObject({ reason: "waiting time agreed" });
    expect(store.ltlLegs.find((l) => l.id === leg.id)!.buy).toMatchObject({ source: "MANUAL", total: 700, overrideReason: "spot deal" });
  });

  it("after the delivery only its price may change, by a manager (same partner and depot)", async () => {
    const a = await ltl({ lastMileOf: "PARTNER" });
    const leg = legOf(a.id, "DELIVERY");
    await ltlService.legPartner(user, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(500) });
    store.ltlLegs.find((l) => l.id === leg.id)!.status = "DONE";
    await expect(ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER, depotSiteId: null, price: manual(600), reason: "wrong partner" })).rejects.toMatchObject({
      code: "failed_precondition",
    });
    await ltlService.legPartner(manager, leg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(600), reason: "waiting time" });
    expect(store.ltlLegs.find((l) => l.id === leg.id)).toMatchObject({ status: "DONE", buy: expect.objectContaining({ total: 600 }) });
  });

  it("only for a delivery leg of a partner last mile", async () => {
    const own = await ltl();
    await expect(ltlService.legPartner(user, legOf(own.id, "DELIVERY").id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(1) })).rejects.toThrow(/not delivered by a partner/);
    await expect(ltlService.legPartner(user, legOf(own.id, "PICKUP").id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(1) })).rejects.toThrow(/Only the delivery leg/);
  });
});

describe("cancelling an LTL consignment", () => {
  it("takes its legs off their trips (split again over the others) and removes its partner's delivery lines", async () => {
    const a = await ltl({ weightKg: 500, lastMileOf: "PARTNER" });
    const b = await ltl({ weightKg: 500 });
    const trip = await pickupRun([legOf(a.id, "PICKUP"), legOf(b.id, "PICKUP")], manual(1000));
    const partnerLeg = legOf(a.id, "DELIVERY");
    await ltlService.legPartner(user, partnerLeg.id, { haulierCustomerId: HAULIER2, depotSiteId: null, price: manual(300) });
    await consignmentService.cancel(manager, a.id, "customer cancelled");
    expect(cOf(a.id).status).toBe("CANCELLED");
    expect(store.ltlLegs.filter((l) => l.consignmentId === a.id).every((l) => l.deletedAt)).toBe(true);
    expect(legOf(b.id, "PICKUP").costShareCzk).toBe(1000);
    expect(lastCostsOf(`trucking:leg:${partnerLeg.id}`)!.buying).toEqual([]);
    expect(lastCostsOf(`trucking:trip:${trip.id}:job:${SHIPMENT}`)!.buying[0]).toMatchObject({ amount: 1000, description: `${trip.ref} pick-up run share (1 of 1 consignment)` });
  });

  it("is refused once the goods are at our warehouse", async () => {
    const a = await ltl({ selfDelivered: true });
    await ltlService.handleGateStamped({ companyId: COMPANY, shipmentId: SHIPMENT, positionId: "p", wczRef: "", kind: "gateIn", stampKind: "gateIn", at: "2026-10-15T07:00:00.000Z", userId: "" });
    await expect(consignmentService.cancel(manager, a.id, "too late")).rejects.toThrow(/at our warehouse/);
  });
});

// services/lockOrder.ts: "work out the new status from the rows the lock returns, not from a copy read before the
// transaction". Each case lands the other change while the transaction waits for its first lock - the moment two of
// them meet in the database - and the transaction decides from what the lock returns (Test Council review 26, B1).
describe("decided from the rows the lock returns, not the copy read before (Test Council review 26)", () => {
  /** Runs `change` as the other transaction's commit, the next time `lockInOrder` is waited for. */
  const whileLocking = (change: () => void) => {
    const lock = vi.mocked(consignmentRepository.lockInOrder);
    const real = lock.getMockImplementation()!;
    lock.mockImplementationOnce(async (...args) => {
      change();
      return real(...args);
    });
  };

  it("an LTL run's order is not sent as its consignments read before the lock: one changed meanwhile turns the send back", async () => {
    const a = await ltl({ weightKg: 500 });
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    // An edit commits while the order is checked and printed: the goods turn ADR, which a run may not carry (D28).
    whileLocking(() => Object.assign(cOf(a.id), { load: { ...cOf(a.id).load, adr: true, adrUn: "1203", adrClass: "3" }, version: cOf(a.id).version + 1 }));
    await expect(transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" })).rejects.toMatchObject({
      code: "aborted",
      message: "A consignment on the trip was changed by someone else. Reload and try again.",
    });
    expect(store.trips.find((t) => t.id === trip.id)).toMatchObject({ orderSentAt: null });
    expect(cOf(a.id).status).not.toBe("ORDERED");
    expect(eventsOf("transport_order_sent")).toEqual([]);
    expect(outboxOf("expect_arrival")).toEqual([]);
  });

  it("a consignment the customer brought and our warehouse gated in while the cancel waited for the job is not cancelled", async () => {
    const a = await ltl({ selfDelivered: true });
    whileLocking(() => Object.assign(cOf(a.id), { gateInAt: new Date("2026-10-15T07:55:00Z") }));
    await expect(consignmentService.cancel(manager, a.id, "customer cancelled")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The goods are at our warehouse: the consignment can no longer be cancelled",
    });
    expect(cOf(a.id).cancelledAt).toBeNull();
    expect(store.ltlLegs.filter((l) => l.consignmentId === a.id).some((l) => l.deletedAt)).toBe(false);
    expect(eventsOf("consignment_cancelled")).toEqual([]);
  });

  it("a delivery run whose gate-in our warehouse voided while the departure waited for the trip does not leave", async () => {
    const a = await ltl({ selfDelivered: true });
    const run = await ltlService.createTrip(user, { kind: "DELIVERY_RUN", date: "2026-10-16", haulierCustomerId: HAULIER, vehicleTypeCode: "van", legIds: [legOf(a.id, "DELIVERY").id], price: manual(600) });
    await transportOrderService.send(user, run.id, { pickupPin: null, language: "en", to: [], note: "" });
    await ltlService.handleGateStamped({ companyId: COMPANY, shipmentId: SHIPMENT, positionId: "p", wczRef: "", kind: "gateIn", stampKind: "gateIn", at: "2026-10-15T07:00:00.000Z", userId: "" });
    whileLocking(() => Object.assign(cOf(a.id), { gateInAt: null }));
    await expect(ltlService.tripStamp(user, run.id, "departed", null)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(`gate-in of ${a.ref}`) });
    expect(store.trips.find((t) => t.id === run.id)).toMatchObject({ departedAt: null, status: "ORDERED" });
  });

  it("Record confirmation… of a run that left while it waited keeps it in transit: no leg comes onto a truck that left", async () => {
    const a = await ltl();
    const trip = await pickupRun([legOf(a.id, "PICKUP")], manual(600));
    await transportOrderService.send(user, trip.id, { pickupPin: null, language: "en", to: [], note: "" });
    // The departure lands between the confirmation's read of the trip and its write.
    vi.mocked(consignmentRepository.findByTrip).mockImplementationOnce(async () => {
      Object.assign(store.trips.find((t) => t.id === trip.id)!, { departedAt: new Date("2026-10-15T07:59:00Z"), departedBy: "Jana Nováková", status: "IN_TRANSIT" });
      return null;
    });
    const t = await transportOrderService.confirm(user, trip.id, "by phone");
    expect(t.status).toBe("IN_TRANSIT");
    expect(store.trips.find((x) => x.id === trip.id)).toMatchObject({ status: "IN_TRANSIT", confirmedVia: "USER" });
    const b = await ltl();
    await expect(ltlService.assignLegs(user, trip.id, { add: [legOf(b.id, "PICKUP").id], remove: [], stopOrder: null, version: t.version })).rejects.toThrow(/truck has left/);
  });
});

describe("manifest and labels", () => {
  it("prints the run's manifest from its legs in stop order", async () => {
    const a = await ltl({ weightKg: 500 });
    const b = await ltl({ weightKg: 700 });
    const trip = await pickupRun([legOf(b.id, "PICKUP"), legOf(a.id, "PICKUP")]);
    const file = await ltlDocumentService.manifest(user, trip.id, "en");
    expect(file).toMatchObject({ fileName: `${trip.ref}-manifest.pdf`, contentType: "application/pdf" });
    const doc = vi.mocked(buildManifestPdf).mock.calls[0]![0];
    expect(doc.rows.map((r) => r.consignmentRef)).toEqual([b.ref, a.ref]);
    expect(doc).toMatchObject({ tripKindLabel: "Pick-up run", totals: { weightKg: 1200 } });
    expect(doc.to?.name).toBe("Sklad Brandýs");
    expect(eventsOf("manifest_printed")).toHaveLength(1);
  });

  it("prints a label per piece with the service level", async () => {
    const a = await ltl();
    const file = await ltlDocumentService.labels(user, [a.id], true);
    expect(file.fileName).toBe(`${a.ref}-labels.pdf`);
    const labels = vi.mocked(buildLabelsPdf).mock.calls[0]![0];
    expect(labels.map((l) => `${l.pieceNo}/${l.pieceCount}`)).toEqual(["1/2", "2/2"]);
    expect(labels[0]).toMatchObject({ serviceLabel: "+1 working day", toPostcode: "602 00" });
    await expect(ltlDocumentService.labels(user, [], false)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

// Owl Council 3, R9 · C2: damage or a shortage our warehouse noted on the job is no clean delivery.
describe("the POD check of an LTL consignment", () => {
  const hubNoted = (kind: string, status = "open") =>
    vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockResolvedValue({ exceptions: [{ id: "x", shipmentId: SHIPMENT, kind, pieces: 1, note: "", status, createdAt: "" }] } as never);
  const podIn = async () => {
    const c = await ltl();
    Object.assign(cOf(c.id), { pickedUpAt: new Date("2026-10-15T06:00:00Z"), deliveredAt: new Date("2026-10-15T07:00:00Z"), podReceivedAt: new Date("2026-10-15T07:30:00Z"), podSource: "HAULIER", status: "POD_RECEIVED" });
    return c;
  };

  it("is not clean while our warehouse has damaged or missing pieces of the job open; with remarks it goes", async () => {
    const c = await podIn();
    hubNoted("Damaged");
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "Our warehouse noted damaged or missing pieces on this job: check the POD with remarks",
    });
    const d = await consignmentService.checkPod(user, c.id, { condition: "REMARKS", remarkKind: "DAMAGE", remarks: "As noted at our warehouse" });
    expect(d.podCheck).toMatchObject({ condition: "REMARKS" });
  });

  // Test Council S6-11: it used to pass as "nothing noted" when the warehouse could not be read.
  it("refuses a clean check while our warehouse cannot be read; with remarks it still goes", async () => {
    const c = await podIn();
    vi.mocked(warehouse._internalWarehouseExceptionsForShipments).mockRejectedValue(new Error("down"));
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN" })).rejects.toMatchObject({
      code: "unavailable",
      message: "Our warehouse could not be asked about damaged or missing pieces of this job just now: try again in a moment, or check the POD with remarks",
    });
    expect(cOf(c.id).podCheckedAt ?? null).toBeNull();
    const d = await consignmentService.checkPod(user, c.id, { condition: "REMARKS", remarkKind: "OTHER", remarks: "Checked while the warehouse was offline" });
    expect(d.podCheck).toMatchObject({ condition: "REMARKS" });
  });

  it("is clean once what our warehouse noted is resolved, or when it noted only extra pieces", async () => {
    const c = await podIn();
    hubNoted("Short", "resolved");
    await expect(consignmentService.checkPod(user, c.id, { condition: "CLEAN" })).resolves.toMatchObject({ podCheck: { condition: "CLEAN" } });
    const o = await podIn();
    hubNoted("Over");
    await expect(consignmentService.checkPod(user, o.id, { condition: "CLEAN" })).resolves.toMatchObject({ podCheck: { condition: "CLEAN" } });
  });
});
