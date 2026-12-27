import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Avizace records and delivery exceptions run for real against the in-memory repositories
// (truckingFakes); the rate engine, the settings and the other services are stand-ins.
// The consignment's endpoint is called too (the page the exception dialogs open from): api() hands back its handler.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
const signedIn = vi.hoisted(() => ({ as: null as { userID: string; companyID: string; role: string } | null }));
vi.mock("~encore/auth", () => ({ getAuthData: () => signedIn.as }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  customers: { customerGet: vi.fn(), _internalHaulierList: vi.fn(async () => ({ hauliers: [] })) },
  shipments: { _internalShipmentBasics: vi.fn(), _internalShipmentCreateRoad: vi.fn() },
  quotes: { salesQuoteGet: vi.fn() },
  holidays: { _internalHolidaysNational: vi.fn(async () => ({ dates: [] })) },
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
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn(async () => []), bindingOn: vi.fn(async () => []), findVersion: vi.fn(), find: vi.fn() } }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: { findMany: vi.fn(async () => []) } }));
vi.mock("../repositories/haulierInvoice.repository", () => ({ haulierInvoiceRepository: { targetUses: vi.fn(async () => []), lockHaulier: vi.fn(async () => undefined) } }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn() }, eurRate: vi.fn() }));
vi.mock("../services/settings.service", async () => ({ settingsService: { get: vi.fn(async () => (await import("./truckingFakes")).settings()) } }));
vi.mock("../services/truckingOutbox.service", () => ({
  deliverDue: vi.fn(async () => ({ sent: 0, retry: 0, failed: 0 })),
  addUnsentReasons: vi.fn(async (_companyId: string, items: unknown[]) => items),
}));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: { upload: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), download: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));

import { truckingConsignmentGet } from "../controllers/truckingConsignment.controller";
import { avizaceService } from "../services/avizace.service";
import { deliverDue } from "../services/truckingOutbox.service";
import { exceptionService } from "../services/exception.service";
import { consignmentService } from "../services/consignment.service";
import { tariffRepository } from "../repositories/tariff.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import type { ExceptionInput } from "../lib/avizaceRules";
import { COMPANY, CUSTOMER, HAULIER, SHIPMENT, eventsOf, load, manager, outboxOf, resetStore, stop, store, tripRepository, user, TX } from "./truckingFakes";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

/** A consignment on an FTL trip with the transport order sent (or as `over` says). */
async function seed(over: Partial<TruckingConsignmentRecord> = {}) {
  const trip = await tripRepository.insert(TX, {
    companyId: COMPANY,
    ref: "LCZ2026000001",
    haulierCustomerId: HAULIER,
    haulierName: "Bravo Trans",
    plannedPickupDate: "2026-10-16",
    status: "ORDERED",
    orderSentAt: new Date("2026-10-14T08:00:00Z"),
    buy: { source: "MANUAL", tariffId: null, tariffVersionId: null, versionNo: null, tariffName: "", serviceLevel: "D1", currency: "CZK", total: 9000, totalCzk: 9000, lines: [], ratedAt: "", overrideReason: "Agreed" },
    buyCzk: 9000,
  });
  const c = await consignmentRepository.insert(TX as never, {
    companyId: COMPANY,
    ref: `TCZ2026${String(store.consignments.length + 1).padStart(6, "0")}`,
    shipmentId: SHIPMENT,
    jobNumber: "CZ00000042",
    customerId: CUSTOMER,
    customerName: "Alfa",
    serviceLevel: "D1",
    status: "PICKED_UP",
    pickupDate: "2026-10-14",
    pickup: { ...stop(), postcode: "11000", id: "s1", kind: "PICKUP", actualArrival: null, actualDeparture: null },
    delivery: { ...stop({ city: "Brno" }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null },
    load: load(),
    sellCzk: 12000,
    sell: { source: "TARIFF", tariffId: "t", tariffVersionId: "v-sell", versionNo: 1, tariffName: "Standard", serviceLevel: "D1", currency: "CZK", total: 12000, totalCzk: 12000, lines: [], ratedAt: "", overrideReason: null },
    tripId: trip.id,
    pickedUpAt: new Date("2026-10-14T08:00:00Z"),
    ...over,
  });
  return { c, trip };
}

const exception = (over: Partial<ExceptionInput> = {}): ExceptionInput => ({
  kind: "DAMAGE",
  failedReason: null,
  cause: "HAULIER",
  description: "Two pallets crushed",
  pieces: 2,
  waitingMinutes: null,
  amount: 1500,
  currency: "CZK",
  legId: null,
  ...over,
});

const decide = (decision: string, over: Record<string, unknown> = {}) => ({ decision: decision as never, cause: null, amount: null, currency: null, reason: "Agreed by phone", ...over });

/** Whom a claim from the haulier on the exception would be against, as the consignment's page says it to the Decide dialog. */
const claimOnPage = async (actor: typeof user, consignmentId: string, exceptionId: string) =>
  (await consignmentService.get(actor, consignmentId)).exceptions.find((x) => x.id === exceptionId)!.claimAgainst;

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
});

afterEach(() => vi.useRealTimers());

// What the New exception and Decide dialogs asked with requests of their own comes with the consignment the screen
// loads: whom each pending exception's claim would go against, and whom "Haulier did not come" can name.
describe("the consignment's page carries what the exception dialogs ask (GET /trucking/consignments/:id)", () => {
  const get = truckingConsignmentGet as unknown as (req: { id: string }) => Promise<{ consignment: Awaited<ReturnType<typeof consignmentService.get>> }>;

  it("each exception waiting for its decision names whom a claim would be against; the page names the haulier a no-show can name", async () => {
    signedIn.as = user;
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    const damage = await exceptionService.create(user, c.id, exception());
    const waited = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 45, amount: 450 }));
    await exceptionService.decide(manager, waited.id, decide("ABSORB"));
    const { consignment } = await get({ id: c.id });
    expect(consignment.exceptions.find((x) => x.id === damage.id)!.claimAgainst).toEqual({ target: { haulierName: "Bravo Trans", ref: "Trip LCZ2026000001", currency: "CZK" }, refusal: null });
    // Decided: nothing is asked of it any more.
    expect(consignment.exceptions.find((x) => x.id === waited.id)!.claimAgainst).toBeNull();
    expect(consignment.noShowChoice).toEqual({ refusal: null, trips: [{ tripId: trip.id, ref: "LCZ2026000001", haulierName: "Bravo Trans", day: "2026-10-16", live: true, cancelledAt: null }] });
  });

  it("says why when nobody can be named or claimed from: loaded already, and no trip to claim against", async () => {
    signedIn.as = user;
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    store.consignments.find((x) => x.id === c.id)!.tripId = null;
    const { consignment } = await get({ id: c.id });
    expect(consignment.exceptions.find((x) => x.id === e.id)!.claimAgainst).toEqual({ target: null, refusal: "Nothing to claim against: the consignment has no trip or partner delivery" });
    expect(consignment.noShowChoice).toMatchObject({ trips: [], refusal: expect.any(String) });
  });
});

describe("avizace", () => {
  it("prepares the text and records who was told; the consignment shows it", async () => {
    const { c } = await seed({ delivery: { ...stop({ city: "Brno", avizaceRequired: true }), postcode: "60200", id: "s2", kind: "DELIVERY", actualArrival: null, actualDeparture: null } });
    const t = await avizaceService.template(user, c.id);
    expect(t.cs).toContain(c.ref);
    expect((await consignmentService.get(user, c.id)).avizaceNeeded).toBe(true);
    const d = await avizaceService.record(user, c.id, { channel: "PHONE", contact: "Eva Nováková", agreedFrom: null, agreedTo: null, note: "" });
    expect(store.outbox.filter((o) => o.kind === "delivery_advice")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ text: "By phone" }) })]);
    expect(d).toMatchObject({ avizaceNeeded: true, avizaceDone: true, avizace: { channel: "PHONE", contact: "Eva Nováková", by: "Jana Nováková" } });
    expect(eventsOf("avizace_recorded")).toHaveLength(1);
    // The job is told at once, not by the next run of the outbox (SHP-1516).
    expect(deliverDue).toHaveBeenCalledWith(c.id);
  });

  it("gives the job's timeline and the history the agreed window in Prague time", async () => {
    const { c } = await seed();
    await avizaceService.record(user, c.id, { channel: "PHONE", contact: "Eva Nováková", agreedFrom: "2026-10-16T06:00:00Z", agreedTo: "2026-10-16T08:00:00Z", note: "" });
    expect(outboxOf("delivery_advice")).toEqual([expect.objectContaining({ payload: { at: "2026-10-15T10:00:00.000Z", text: "By phone, window 16 Oct 2026, 08:00–10:00" } })]);
    expect(eventsOf("avizace_recorded")[0]!.payload).toMatchObject({ summary: "Delivery notice given by phone to Eva Nováková, window 16 Oct 2026, 08:00–10:00" });
  });

  it("the history and the job's timeline say how it was given in words, not the channel's code (T9)", async () => {
    const { c } = await seed();
    await avizaceService.record(user, c.id, { channel: "EMAIL", contact: "eva@beta.cz", agreedFrom: null, agreedTo: null, note: "" });
    expect(eventsOf("avizace_recorded")[0]!.payload).toMatchObject({ summary: "Delivery notice given by e-mail to eva@beta.cz" });
    expect(outboxOf("delivery_advice")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ text: "By e-mail" }) })]);
    await avizaceService.record(user, c.id, { channel: "OTHER", contact: "Eva Nováková", agreedFrom: null, agreedTo: null, note: "" });
    expect(eventsOf("avizace_recorded")[1]!.payload).toMatchObject({ summary: "Delivery notice given by another way to Eva Nováková" });
  });

  it("a window agreed with the consignee after the order went out sends the order again before the pick-up (Test Council S8-04)", async () => {
    const confirmedAt = new Date("2026-10-14T09:00:00Z");
    const { c } = await seed({ status: "CONFIRMED", pickedUpAt: null, confirmedAt, confirmedBy: "Bravo dispatch" });
    Object.assign(store.trips[0]!, { confirmedAt, confirmedVia: "LINK", status: "CONFIRMED" });
    const d = await avizaceService.record(user, c.id, { channel: "PHONE", contact: "Eva Nováková", agreedFrom: "2026-10-16T08:00:00Z", agreedTo: "2026-10-16T10:00:00Z", note: "" });
    expect(store.trips[0]).toMatchObject({ confirmedAt: null, status: "ORDERED", orderChanges: ["unloading window"] });
    expect(d.status).toBe("ORDERED");
    expect(d.needsAttention.some((r) => r.startsWith("Changed after the transport order was sent (unloading window)"))).toBe(true);
    expect(outboxOf("stamp").map((r) => r.payload)).toContainEqual({ stamp: "confirmed", at: confirmedAt.toISOString(), voided: true });
    // The same window recorded again (a second call to the consignee) changes nothing more.
    Object.assign(store.trips[0]!, { orderChangedAt: null, orderChanges: [] });
    await avizaceService.record(user, c.id, { channel: "SMS", contact: "Eva Nováková", agreedFrom: "2026-10-16T08:00:00Z", agreedTo: "2026-10-16T10:00:00Z", note: "" });
    expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
  });

  it("after the pick-up the order cannot go out again: Needs attention says to tell the driver (Test Council S8-04)", async () => {
    const { c } = await seed();
    const d = await avizaceService.record(user, c.id, { channel: "PHONE", contact: "Eva Nováková", agreedFrom: "2026-10-16T08:00:00Z", agreedTo: "2026-10-16T10:00:00Z", note: "" });
    expect(store.trips[0]!.orderChangedAt ?? null).toBeNull();
    expect(d.needsAttention).toContain("Unloading window agreed after the pick-up is not on the haulier's order: tell the driver");
    // A notice without a window says nothing of the order.
    const plain = await seed();
    const p = await avizaceService.record(user, plain.c.id, { channel: "PHONE", contact: "Eva Nováková", agreedFrom: null, agreedTo: null, note: "" });
    expect(p.needsAttention.join(" ")).not.toContain("tell the driver");
  });

  it("an FTL trip warns while its delivery needs an avizace not recorded", async () => {
    const { c } = await seed({ load: load({ b2c: true }), status: "ORDERED", pickedUpAt: null });
    const { tripService } = await import("../services/trip.service");
    const [listed] = (await tripService.list(user, {})).trips;
    expect(listed!.warnings).toEqual([`${c.ref}: delivery notice needed and not recorded yet`]);
    await avizaceService.record(user, c.id, { channel: "SMS", contact: "+420 777", agreedFrom: null, agreedTo: null, note: "" });
    expect((await tripService.list(user, {})).trips[0]!.warnings).toEqual([]);
  });
});

describe("what next after a failed delivery (Owl Council 4, step 8)", () => {
  const failed = (id: string) => exceptionService.create(user, id, exception({ kind: "FAILED_DELIVERY", failedReason: "ABSENT", pieces: null, amount: null }));
  const promised = { promisedDate: "2026-10-14", firstPromisedDate: "2026-10-14" };
  const row = () => store.consignments[0]!;

  it("redeliver on a later day: the promise moves, the first is kept, the job learns the day and the history says it", async () => {
    const { c } = await seed(promised);
    const e = await failed(c.id);
    const saved = await exceptionService.setNextStep(user, e.id, { step: "REDELIVER", day: "2026-10-19", note: "", cause: "US" });
    expect(saved.nextStep).toEqual({ step: "REDELIVER", day: "2026-10-19", note: "", at: "2026-10-15T10:00:00.000Z", by: "Jana Nováková" });
    expect(row()).toMatchObject({ promisedDate: "2026-10-19", firstPromisedDate: "2026-10-14", promiseChanges: [expect.objectContaining({ to: "2026-10-19", cause: "US", toldAt: null })] });
    expect(outboxOf("planned").at(-1)!.payload).toEqual({ plannedDeliveryDate: "2026-10-19" });
    expect(eventsOf("exception_next_step")[0]!.payload).toMatchObject({ summary: expect.stringContaining("what next: redelivery on Mon 19.10.") });
  });

  it("a day within the promise, an estimate, and the two notes leave the promise alone", async () => {
    const { c } = await seed({ promisedDate: "2026-10-20", firstPromisedDate: "2026-10-20" });
    const e = await failed(c.id);
    await exceptionService.setNextStep(user, e.id, { step: "REDELIVER", day: "2026-10-16" });
    Object.assign(row(), { scope: "LTL", promisedFinal: false, promisedDate: "2026-10-14" });
    await exceptionService.setNextStep(user, e.id, { step: "REDELIVER", day: "2026-10-19" });
    const stored = await exceptionService.setNextStep(user, e.id, { step: "STORE", day: "2026-10-19", note: "Gate 2" });
    expect(stored.nextStep).toMatchObject({ step: "STORE", day: null, note: "Gate 2" });
    expect([row().promisedDate, row().promiseChanges ?? [], eventsOf("exception_next_step").length]).toEqual(["2026-10-14", [], 3]);
    // LTL goods going back are noted only.
    await exceptionService.setNextStep(user, e.id, { step: "RETURN", note: "Refused for good" });
    expect(row().returned ?? null).toBeNull();
  });

  it("back to the sender turns a full truck round with it; undone, the next step is asked again", async () => {
    const { c } = await seed(promised);
    const e = await failed(c.id);
    const back = await exceptionService.setNextStep(user, e.id, { step: "RETURN", note: "Refused for good" });
    expect(back.nextStep).toMatchObject({ step: "RETURN", note: "Refused for good" });
    expect(row().returned).toMatchObject({ reason: "Refused for good" });
    await expect(exceptionService.setNextStep(user, e.id, { step: "STORE" })).rejects.toMatchObject({ code: "failed_precondition" });
    await consignmentService.undoReturn(manager, c.id, "The consignee takes it after all");
    expect(store.exceptions[0]!.nextStep).toBeNull();
    await expect(exceptionService.setNextStep(user, e.id, { step: "STORE" })).resolves.toBeTruthy();
  });

  it("is refused without its day or reason, for another kind, and once delivered or closed", async () => {
    const { c } = await seed(promised);
    const e = await failed(c.id);
    for (const bad of [{}, { step: "SELL" }, { step: "REDELIVER" }, { step: "REDELIVER", day: "2026-10-14" }, { step: "REDELIVER", day: "2026-02-31" }, { step: "RETURN" }, { step: "STORE", note: "x".repeat(501) }, { step: "STORE", cause: "ME" }]) {
      await expect(exceptionService.setNextStep(user, e.id, bad)).rejects.toMatchObject({ code: "invalid_argument" });
    }
    const damage = await exceptionService.create(user, c.id, exception());
    await expect(exceptionService.setNextStep(user, damage.id, { step: "STORE" })).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(exceptionService.setNextStep({ ...user, companyID: "other" }, e.id, { step: "STORE" })).rejects.toMatchObject({ code: "not_found" });
    row().deliveredAt = new Date("2026-10-15T09:00:00Z");
    await expect(exceptionService.setNextStep(user, e.id, { step: "STORE" })).rejects.toMatchObject({ code: "failed_precondition" });
    Object.assign(row(), { deliveredAt: null });
    store.exceptions[0]!.closedAt = new Date();
    await expect(exceptionService.setNextStep(user, e.id, { step: "STORE" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(eventsOf("exception_next_step")).toHaveLength(0);
  });
});

describe("exceptions", () => {
  it("is recorded pending, decided once by a manager, closed; the consignment counts it open until then", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    expect(e).toMatchObject({ kind: "DAMAGE", decision: "PENDING", amount: 1500, createdBy: "Jana Nováková", closedAt: null });
    expect((await consignmentService.list(user, { view: "openExceptions" })).consignments.map((x) => x.openExceptions)).toEqual([1]);
    await expect(exceptionService.close(user, e.id, "")).rejects.toMatchObject({ message: "Decide the exception before closing it" });
    await expect(exceptionService.decide(user, e.id, decide("CLAIM_HAULIER"))).rejects.toMatchObject({ code: "permission_denied" });
    const decided = await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER"));
    expect(decided).toMatchObject({ decision: "CLAIM_HAULIER", decidedBy: "Jana Nováková" });
    await expect(exceptionService.decide(manager, e.id, decide("ABSORB"))).rejects.toMatchObject({ message: "The exception is already decided" });
    const closed = await exceptionService.close(user, e.id, "Claim sent");
    expect(closed.closedAt).not.toBeNull();
    expect((await consignmentService.get(user, c.id)).exceptions).toEqual([expect.objectContaining({ id: e.id, closedAt: closed.closedAt })]);
    expect(eventsOf("exception_created").length + eventsOf("exception_decided").length + eventsOf("exception_closed").length).toBe(3);
  });

  it("tells the job of it with the same change: its chat, and a damage its claims file (Owl Council 3, S5)", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ pieces: 2, description: "Two cartons crushed" }));
    expect(outboxOf("exception_notice")).toEqual([
      expect.objectContaining({
        consignmentId: c.id,
        shipmentId: SHIPMENT,
        actingUserId: user.userID,
        payload: { exceptionId: e.id, kind: "DAMAGE", failedReason: null, label: "Damage", consignmentRef: c.ref, pieces: 2, note: "Two cartons crushed" },
      }),
    ]);
    expect(e.jobClaim).toBeNull();
  });

  it("'Haulier did not come' names the trip and haulier, is the haulier's, and only before the pick-up (Owl Council 3, M4 · H10)", async () => {
    const { c } = await seed({ status: "ORDERED", pickedUpAt: null });
    const e = await exceptionService.create(user, c.id, exception({ kind: "NO_SHOW", cause: "CUSTOMER", pieces: null, description: "Nobody came by 12:00" }));
    expect(e).toMatchObject({ kind: "NO_SHOW", cause: "HAULIER", tripId: store.trips[0]!.id, haulierCustomerId: HAULIER });
    expect(eventsOf("exception_created").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("Haulier did not come (Bravo Trans, LCZ2026000001)") });
    const picked = await seed();
    await expect(exceptionService.create(user, picked.c.id, exception({ kind: "NO_SHOW", pieces: null }))).rejects.toMatchObject({ code: "failed_precondition", message: "The goods are picked up: the haulier came" });
  });

  // Test Council S9-01: haulier A does not come, the dispatcher swaps to haulier B, a manager claims for the no-show.
  const HAULIER_B = "00000000-0000-0000-0000-0000000000b7";
  const swapToB = async (c: TruckingConsignmentRecord, tripA: { id: string }) => {
    store.trips.find((t) => t.id === tripA.id)!.cancelledAt = new Date("2026-10-15T09:00:00Z");
    const tripB = await tripRepository.insert(TX, {
      companyId: COMPANY,
      ref: "LCZ2026000002",
      haulierCustomerId: HAULIER_B,
      haulierName: "Charlie Sped",
      plannedPickupDate: "2026-10-16",
      status: "ORDERED",
      orderSentAt: new Date("2026-10-15T09:30:00Z"),
      buy: { source: "MANUAL", tariffId: null, tariffVersionId: null, versionNo: null, tariffName: "", serviceLevel: "D1", currency: "CZK", total: 9000, totalCzk: 9000, lines: [], ratedAt: "", overrideReason: "Rescue truck" },
      buyCzk: 9000,
    });
    store.consignments.find((x) => x.id === c.id)!.tripId = tripB.id;
    return tripB;
  };
  const noShow = () => exception({ kind: "NO_SHOW", pieces: null, amount: null, description: "Nobody came by 12:00" });

  // Test Council S9-04: when a truck does not come, getting another one first is the natural order. A no-show recorded
  // after the swap landed on the replacement haulier's scorecard - or was refused with "send the transport order first".
  const takenOff = (tripA: { id: string }) => Object.assign(store.trips.find((t) => t.id === tripA.id)!, { cancelledAt: new Date("2026-10-15T09:00:00Z"), cancelCause: "HAULIER", status: "CANCELLED" });

  it("a no-show recorded after the swap names the haulier that was taken off, not its replacement (Test Council S9-04)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    Object.assign(store.trips[0]!, { cancelledConsignmentId: c.id });
    takenOff(trip!);
    // Right after the swap the consignment has no trip: it was "No haulier was ordered to come: send the transport order first".
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { tripId: null, status: "BOOKED" });
    expect((await consignmentService.get(user, c.id)).noShowChoice).toEqual({
      refusal: null,
      trips: [{ tripId: trip!.id, ref: "LCZ2026000001", haulierName: "Bravo Trans", day: "2026-10-16", live: false, cancelledAt: "2026-10-15T09:00:00.000Z" }],
    });
    const e = await exceptionService.create(user, c.id, noShow());
    expect(e).toMatchObject({ kind: "NO_SHOW", tripId: trip!.id, haulierCustomerId: HAULIER });
    expect(eventsOf("exception_created").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("Haulier did not come (Bravo Trans, LCZ2026000001)") });
    // One per truck (S9-08): the same no-show is not recorded twice.
    await expect(exceptionService.create(user, c.id, noShow())).rejects.toMatchObject({ code: "failed_precondition", message: "The haulier that did not come is already recorded for this consignment" });
  });

  it("with the replacement's order out too, the dispatcher says which of the two did not come; neither is guessed (Test Council S9-04)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    Object.assign(store.trips[0]!, { cancelledConsignmentId: c.id });
    takenOff(trip!);
    const tripB = await swapToB(c, trip!);
    const choice = (await consignmentService.get(user, c.id)).noShowChoice;
    expect(choice.trips.map((t) => [t.haulierName, t.live])).toEqual([
      ["Charlie Sped", true],
      ["Bravo Trans", false],
    ]);
    await expect(exceptionService.create(user, c.id, noShow())).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Say which haulier did not come: Charlie Sped (LCZ2026000002) or Bravo Trans (LCZ2026000001, taken off)",
    });
    const e = await exceptionService.create(user, c.id, { ...noShow(), tripId: trip!.id });
    expect(e).toMatchObject({ tripId: trip!.id, haulierCustomerId: HAULIER });
    // A is recorded: now only B can still be named, and is taken without asking.
    const second = await exceptionService.create(user, c.id, noShow());
    expect(second).toMatchObject({ tripId: tripB.id, haulierCustomerId: HAULIER_B });
    await expect(exceptionService.create(user, c.id, { ...noShow(), tripId: trip!.id })).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("once the replacement has loaded, the haulier taken off before can still be recorded; the one that loaded cannot (Test Council S9-04)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    Object.assign(store.trips[0]!, { cancelledConsignmentId: c.id });
    takenOff(trip!);
    await swapToB(c, trip!);
    Object.assign(store.consignments.find((x) => x.id === c.id)!, { pickedUpAt: new Date("2026-10-16T08:00:00Z"), status: "PICKED_UP" });
    const e = await exceptionService.create(user, c.id, noShow());
    expect(e).toMatchObject({ tripId: trip!.id, haulierCustomerId: HAULIER });
  });

  it("nobody ordered: says so, and no longer sends the dispatcher to send the next haulier's order first (Test Council S9-04)", async () => {
    const { c } = await seed({ status: "PLANNED", pickedUpAt: null });
    Object.assign(store.trips[0]!, { orderSentAt: null, status: "DRAFT" });
    await expect(exceptionService.create(user, c.id, noShow())).rejects.toMatchObject({
      code: "failed_precondition",
      message: "No haulier was ordered to come for this consignment: a no-show needs a transport order that was sent",
    });
  });

  it("a claim for a no-show never goes against the replacement haulier: after the swap it is refused, and nothing is filed or held (S9-01)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    const e = await exceptionService.create(user, c.id, noShow());
    const tripB = await swapToB(c, trip!);
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 2500, currency: "CZK" }))).rejects.toMatchObject({
      code: "failed_precondition",
      message:
        "Bravo Trans did not come and its trip LCZ2026000001 is cancelled: it sends no invoice a claim could be taken off. Raise the claim against Bravo Trans by hand in the job's Claims tab (Claim on costs), and choose another decision here",
    });
    expect(store.exceptions[0]).toMatchObject({ decision: "PENDING", claimTargetId: null, claimHaulierCustomerId: null });
    expect(outboxOf("claim")).toEqual([]);
    // Nothing stands against the replacement's trip: its invoice is matched at its full price.
    const { exceptionRepository } = await import("../repositories/exception.repository");
    expect(await exceptionRepository.claimsFor(COMPANY, [tripB.id, trip!.id])).toEqual([]);
    // The dialog is told the same before the manager saves.
    expect(await claimOnPage(manager, c.id, e.id)).toEqual({ target: null, refusal: expect.stringContaining("Bravo Trans did not come and its trip LCZ2026000001 is cancelled") });
    // The exception can still be decided another way and closed.
    expect(await exceptionService.decide(manager, e.id, decide("ABSORB", { amount: 2000, currency: "CZK" }))).toMatchObject({ decision: "ABSORB" });
  });

  it("the same between the swap and the new plan: refused with the haulier's name, not 'nothing to claim against' (S9-01)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    const e = await exceptionService.create(user, c.id, noShow());
    store.trips.find((t) => t.id === trip!.id)!.cancelledAt = new Date("2026-10-15T09:00:00Z");
    store.consignments.find((x) => x.id === c.id)!.tripId = null;
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 2500, currency: "CZK" }))).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("Raise the claim against Bravo Trans by hand"),
    });
  });

  it("a no-show whose haulier keeps the trip (it came the next day) is claimed against that trip and haulier, and the dialog names them (S9-01)", async () => {
    const { c, trip } = await seed({ status: "ORDERED", pickedUpAt: null });
    const e = await exceptionService.create(user, c.id, noShow());
    expect(await claimOnPage(user, c.id, e.id)).toEqual({ target: { haulierName: "Bravo Trans", ref: "Trip LCZ2026000001", currency: "CZK" }, refusal: null });
    await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 2500, currency: "CZK" }));
    expect(store.exceptions[0]).toMatchObject({ claimTargetKind: "TRIP", claimTargetId: trip!.id, claimHaulierCustomerId: HAULIER });
    expect(outboxOf("claim")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ haulierCustomerId: HAULIER, supplier: "Bravo Trans" }) })]);
  });

  it("an LTL pick-up run that did not come is claimed against the pick-up run, never the delivery run's haulier (S9-01)", async () => {
    const { c, trip: pickupRun } = await seed({ status: "ORDERED", pickedUpAt: null, scope: "LTL", tripId: null });
    const deliveryRun = await tripRepository.insert(TX, {
      companyId: COMPANY,
      ref: "LCZ2026000009",
      kind: "DELIVERY_RUN",
      haulierCustomerId: HAULIER_B,
      haulierName: "Charlie Sped",
      plannedPickupDate: "2026-10-17",
      status: "ORDERED",
      orderSentAt: new Date("2026-10-15T09:30:00Z"),
      buy: { source: "MANUAL", tariffId: null, tariffVersionId: null, versionNo: null, tariffName: "", serviceLevel: "D1", currency: "CZK", total: 4000, totalCzk: 4000, lines: [], ratedAt: "", overrideReason: "Agreed" },
      buyCzk: 4000,
    });
    store.ltlLegs.push(
      { id: "00000000-0000-0000-0000-00000000aa01", companyId: COMPANY, consignmentId: c.id, kind: "PICKUP", seq: 1, tripId: pickupRun!.id, status: "PLANNED", haulierCustomerId: null, buy: null, deletedAt: null } as never,
      { id: "00000000-0000-0000-0000-00000000aa02", companyId: COMPANY, consignmentId: c.id, kind: "DELIVERY", seq: 3, tripId: deliveryRun.id, status: "PLANNED", haulierCustomerId: null, buy: null, deletedAt: null } as never,
    );
    const e = await exceptionService.create(user, c.id, noShow());
    expect(e).toMatchObject({ tripId: pickupRun!.id, haulierCustomerId: HAULIER });
    expect(await claimOnPage(manager, c.id, e.id)).toEqual({ target: { haulierName: "Bravo Trans", ref: "Trip LCZ2026000001", currency: "CZK" }, refusal: null });
    await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 800, currency: "CZK" }));
    expect(store.exceptions[0]).toMatchObject({ claimTargetKind: "TRIP", claimTargetId: pickupRun!.id, claimHaulierCustomerId: HAULIER });
  });

  it("any other exception is claimed against the consignment's trip as before, and the dialog names its haulier (S9-01)", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    expect(await claimOnPage(manager, c.id, e.id)).toEqual({ target: { haulierName: "Bravo Trans", ref: "Trip LCZ2026000001", currency: "CZK" }, refusal: null });
    store.consignments.find((x) => x.id === c.id)!.tripId = null;
    expect(await claimOnPage(manager, c.id, e.id)).toEqual({ target: null, refusal: "Nothing to claim against: the consignment has no trip or partner delivery" });
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 100 }))).rejects.toMatchObject({ code: "failed_precondition", message: "Nothing to claim against: the consignment has no trip or partner delivery" });
  });

  it("anyone may absorb nothing; absorbing an amount is a manager's", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ amount: null }));
    await expect(exceptionService.decide(user, e.id, decide("ABSORB", { amount: 100 }))).rejects.toMatchObject({ code: "permission_denied" });
    expect(await exceptionService.decide(user, e.id, decide("ABSORB"))).toMatchObject({ decision: "ABSORB" });
  });

  it("a claim records the trip it is against (for the haulier invoice match)", async () => {
    const { c, trip } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 1200 }));
    expect(store.exceptions[0]).toMatchObject({ claimTargetKind: "TRIP", claimTargetId: trip!.id, claimHaulierCustomerId: HAULIER, amount: 1200 });
    const { exceptionRepository } = await import("../repositories/exception.repository");
    expect(await exceptionRepository.claimsFor(COMPANY, [trip!.id])).toEqual([expect.objectContaining({ targetKind: "TRIP", amount: 1200, currency: "CZK", filed: true })]);
    expect(outboxOf("costs")).toEqual([]);
  });

  it("files a claim in the job's claims file, sent with the decision (Owl Council 3, D15)", async () => {
    const { c, trip } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 1200 }));
    expect(store.exceptions[0]).toMatchObject({ claimFiled: true });
    expect(outboxOf("claim")).toEqual([
      expect.objectContaining({
        shipmentId: c.shipmentId,
        payload: {
          truckingExceptionId: e.id,
          haulierCustomerId: HAULIER,
          supplier: trip!.haulierName,
          reason: expect.stringContaining(`(${c.ref}, Trip ${trip!.ref})`),
          amount: 1200,
          currency: "CZK",
        },
      }),
    ]);
    // Absorbing or charging the customer files nothing.
    const other = await exceptionService.create(user, c.id, exception());
    await exceptionService.decide(manager, other.id, decide("ABSORB", { amount: 0 }));
    expect(outboxOf("claim")).toHaveLength(1);
  });

  it("a claim must be in the currency of the haulier's price; a trip without a price has nothing to claim against (C15)", async () => {
    const { c, trip } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 80, currency: "EUR" }))).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Trip LCZ2026000001 is priced in CZK: give the claim in CZK",
    });
    store.trips.find((t) => t.id === trip!.id)!.buy = null;
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER"))).rejects.toMatchObject({ message: "Trip LCZ2026000001 has no price to claim against" });
    expect(store.exceptions[0]).toMatchObject({ decision: "PENDING" });
  });

  it("a claim decided after the haulier's invoice was approved asks for a credit: an event and a notice in Needs attention (C15)", async () => {
    const { c, trip } = await seed();
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([{ targetKind: "TRIP", targetId: trip!.id, invoiceId: "inv-1", invoiceNumber: "FV2026-118", status: "APPROVED" }] as never);
    const e = await exceptionService.create(user, c.id, exception());
    await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 1200 }));
    expect(eventsOf("haulier_credit_needed")).toEqual([expect.objectContaining({ payload: expect.objectContaining({ summary: expect.stringContaining("ask the haulier for a credit note") }) })]);
    const d = await consignmentService.get(user, c.id);
    expect(d.notices).toEqual([expect.objectContaining({ key: `claim:${e.id}`, code: "HAULIER_CREDIT" })]);
    expect(d.needsAttention).toContain(
      "Credit from haulier: claim of 1200 CZK on Trip LCZ2026000001 decided after invoice FV2026-118 was approved — once the haulier accepts it, enter its credit note",
    );
    // A manager clears it once the credit note is in.
    await expect(consignmentService.clearNotice(user, c.id, `claim:${e.id}`, "Credit note received")).rejects.toMatchObject({ code: "permission_denied" });
    const cleared = await consignmentService.clearNotice(manager, c.id, `claim:${e.id}`, "Credit note DOB-7 received");
    expect(cleared.notices).toEqual([]);
    expect(cleared.needsAttention.some((r) => r.startsWith("Credit from haulier"))).toBe(false);
    expect(eventsOf("notice_cleared")).toHaveLength(1);
  });

  it("charging the customer adds a selling line to the job: trucking:exception:<id>", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 45, amount: 450 }));
    await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER"));
    const [row] = outboxOf("costs");
    expect(row!.payload).toEqual({
      sourceRef: `trucking:exception:${e.id}`,
      buying: [],
      // Waiting under its own charge code (Owl Council 3, F8).
      selling: [expect.objectContaining({ chargeCode: "waiting_time", description: `${c.ref} · Waiting time 45 min`, amount: 450, currency: "CZK" })],
      differenceLabel: `${c.ref} · Waiting time 45 min · Price change after invoice`,
    });
    expect(store.internalCharges).toEqual([]);
  });

  it("a manager pays the haulier extra for waiting: it is added to the trip's price, the job's buying row and what its invoice is matched against (R8)", async () => {
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
    const { c, trip } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 95, amount: 600 }));
    await expect(exceptionService.decide(user, e.id, decide("ABSORB", { haulierExtra: 400 }))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { haulierExtra: 400 }))).rejects.toMatchObject({ message: "A claim against the haulier and paying it extra do not go together" });
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([{ targetKind: "TRIP", targetId: trip.id, invoiceId: "i", invoiceNumber: "FV-1", status: "APPROVED" }]);
    await expect(exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 400 }))).rejects.toMatchObject({ message: expect.stringContaining("approved haulier invoice FV-1") });
    const decided = await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 400 }));
    expect(decided.haulierExtra).toEqual({ amount: 400, currency: "CZK" });
    expect(store.trips[0]!.extras).toEqual([expect.objectContaining({ exceptionId: e.id, code: "WAITING_TIME", label: "Waiting time 95 min", amount: 400, currency: "CZK" })]);
    const buying = outboxOf("costs").find((r) => (r.payload as { sourceRef: string }).sourceRef === `trucking:trip:${trip.id}`)!.payload as { buying: { chargeCode: string; description: string; amount: number }[] };
    expect(buying.buying).toEqual([expect.objectContaining({ chargeCode: "waiting_time", description: "LCZ2026000001 · Waiting time 95 min", amount: 400 })]);
    expect(eventsOf("exception_decided").at(-1)!.payload).toMatchObject({ summary: expect.stringContaining("the haulier is paid 400 CZK extra on LCZ2026000001") });
  });

  it("absorbing above 2,000 CZK waits for another manager: nothing is booked until then (Owl Council 4, K21)", async () => {
    const boss = { ...manager, userID: "00000000-0000-0000-0000-0000000000ff" };
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    const first = await exceptionService.decide(manager, e.id, decide("ABSORB", { amount: 2001, currency: "CZK" }));
    expect(first).toMatchObject({ decision: "PENDING", proposal: { byUserId: manager.userID, text: expect.stringContaining("2001 CZK"), reason: "Agreed by phone" } });
    expect(eventsOf("exception_decided")).toHaveLength(0);
    expect(eventsOf("exception_proposed")).toHaveLength(1);
    const at = first.proposal!.at;
    await expect(exceptionService.confirm(user, e.id, at)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(exceptionService.confirm(manager, e.id, at)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("another manager confirms it") });
    await expect(exceptionService.close(manager, e.id, "")).rejects.toMatchObject({ code: "failed_precondition" });
    // Only what was read is confirmed.
    await expect(exceptionService.confirm(boss, e.id, "2020-01-01T00:00:00.000Z")).rejects.toMatchObject({ code: "aborted" });
    const done = await exceptionService.confirm(boss, e.id, at);
    expect(done).toMatchObject({ decision: "ABSORB", amount: 2001, proposal: null, decidedBy: expect.stringContaining("confirmed by") });
    expect(eventsOf("exception_decided")).toHaveLength(1);
    await expect(exceptionService.confirm(boss, e.id, at)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("2,000 CZK and less is one manager's, and so is any amount of a superadmin's", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    expect(await exceptionService.decide(manager, e.id, decide("ABSORB", { amount: 2000, currency: "CZK" }))).toMatchObject({ decision: "ABSORB", proposal: null });
    const big = await exceptionService.create(user, c.id, exception());
    expect(await exceptionService.decide({ ...manager, role: "superadmin" }, big.id, decide("ABSORB", { amount: 9000, currency: "CZK" }))).toMatchObject({ decision: "ABSORB", proposal: null });
  });

  it("raising the haulier's extra above 2,000 CZK waits too; sending the amount as it is takes that back (Owl Council 4, K21)", async () => {
    const boss = { ...manager, userID: "00000000-0000-0000-0000-0000000000ff" };
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 95, amount: 600 }));
    await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 500 }));
    const raised = await exceptionService.changeHaulierExtra(manager, e.id, { amount: 3000, reason: "Agreed with the haulier" });
    expect(raised).toMatchObject({ haulierExtra: { amount: 500 }, proposal: { text: expect.stringContaining("500 to 3000 CZK") } });
    expect(store.trips[0]!.extras).toEqual([expect.objectContaining({ amount: 500 })]);
    expect((await exceptionService.changeHaulierExtra(manager, e.id, { amount: 500, reason: "Typed wrong" })).proposal).toBeNull();
    const again = await exceptionService.changeHaulierExtra(manager, e.id, { amount: 3000, reason: "Agreed after all" });
    const done = await exceptionService.confirm(boss, e.id, again.proposal!.at);
    expect(done).toMatchObject({ haulierExtra: { amount: 3000 }, proposal: null });
    expect(store.trips[0]!.extras).toEqual([expect.objectContaining({ amount: 3000 })]);
  });

  // Test Council S11-06: 10,000 typed for 1,000 could not be corrected or removed.
  it("a manager puts the haulier's extra right or takes it back, with a reason, while the trip's invoice is not approved", async () => {
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
    const { c, trip } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 95, amount: 600 }));
    await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 2_000 }));
    await expect(exceptionService.changeHaulierExtra(user, e.id, { amount: 200, reason: "Typed a zero too many" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(exceptionService.changeHaulierExtra(manager, e.id, { amount: 200, reason: "" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(exceptionService.changeHaulierExtra(manager, e.id, { amount: 2_000, reason: "The same" })).rejects.toMatchObject({ code: "failed_precondition" });
    store.outbox = [];
    const changed = await exceptionService.changeHaulierExtra(manager, e.id, { amount: 200, reason: "Typed a zero too many" });
    expect(changed.haulierExtra).toEqual({ amount: 200, currency: "CZK" });
    expect(store.trips[0]!.extras).toEqual([expect.objectContaining({ exceptionId: e.id, amount: 200 })]);
    const buying = outboxOf("costs").find((r) => (r.payload as { sourceRef: string }).sourceRef === `trucking:trip:${trip.id}`)!.payload as { buying: { chargeCode: string; amount: number }[] };
    expect(buying.buying).toEqual([expect.objectContaining({ chargeCode: "waiting_time", amount: 200 })]);
    expect(eventsOf("exception_decided").at(-1)!.payload).toMatchObject({ reason: "Typed a zero too many", summary: expect.stringContaining("changed from 2000 to 200 CZK") });

    // Once the trip is on an approved haulier invoice the money is settled by a credit note.
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([{ targetKind: "TRIP", targetId: trip.id, invoiceId: "i", invoiceNumber: "FV-1", status: "APPROVED" }]);
    await expect(exceptionService.changeHaulierExtra(manager, e.id, { amount: 100, reason: "Again" })).rejects.toMatchObject({ message: expect.stringContaining("approved haulier invoice FV-1") });

    const none = await exceptionService.changeHaulierExtra(manager, e.id, { amount: null, reason: "The haulier waived it" });
    expect(none.haulierExtra).toBeNull();
    expect(store.trips[0]!.extras).toEqual([]);
    await expect(exceptionService.changeHaulierExtra(manager, e.id, { amount: 100, reason: "Back again" })).rejects.toMatchObject({ message: "No haulier extra is paid on this exception" });
  });

  // Test Council S11-05: two extras decided in the same moment each wrote "the old list + mine", and one was lost.
  it("writes an extra on the trip as it was read: one decided on a trip changed meanwhile is a conflict, never a lost extra", async () => {
    vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 95, amount: 600 }));
    const { tripRepository } = await import("../repositories/trip.repository");
    const update = vi.mocked(tripRepository.update);
    await exceptionService.decide(manager, e.id, decide("ABSORB", { haulierExtra: 400 }));
    expect(update.mock.calls.at(-1)![4]).toMatchObject({ live: true, version: expect.any(Number) });
  });

  it("pays the haulier extra only for waiting, a redelivery, a failed delivery or other", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    await expect(exceptionService.decide(manager, e.id, decide("ABSORB", { haulierExtra: 100 }))).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("for a job of another department it adds to the internal charge instead (CZK only)", async () => {
    const { c } = await seed({ internal: true, department: "Ocean Department", deliveredAt: new Date("2026-10-15T08:00:00Z") });
    const eur = await exceptionService.create(user, c.id, exception({ kind: "REDELIVERY", pieces: null, amount: 40, currency: "EUR" }));
    await expect(exceptionService.decide(manager, eur.id, decide("CHARGE_CUSTOMER"))).rejects.toMatchObject({ message: "The job is billed internally: give the amount in CZK" });
    const e = await exceptionService.create(user, c.id, exception({ kind: "REDELIVERY", pieces: null, amount: 900 }));
    await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER"));
    expect(store.internalCharges).toEqual([expect.objectContaining({ kind: "EXCEPTION", month: "2026-10", amount: 900, department: "Ocean Department", exceptionId: e.id })]);
    const [line] = outboxOf("costs");
    expect(line!.payload).toMatchObject({ sourceRef: `trucking:internal:${c.id}`, selling: [], buying: [expect.objectContaining({ amount: 900, vendor: "Trucking (internal)" })] });
  });

  it("an open exception keeps the job from Billing; closing the last one makes it ready to bill", async () => {
    const { c } = await seed({ deliveredAt: new Date("2026-10-15T08:00:00Z"), status: "DELIVERED" });
    const e = await exceptionService.create(user, c.id, exception());
    const d = await consignmentService.stamp(manager, c.id, "podReceived", null, { condition: "CLEAN", reason: "Paper CMR kept in the office" });
    expect(d.status).toBe("POD_RECEIVED");
    expect(outboxOf("billing")).toEqual([]);
    await exceptionService.decide(manager, e.id, decide("ABSORB"));
    vi.clearAllMocks();
    await exceptionService.close(user, e.id, "");
    expect(store.consignments[0]!.status).toBe("READY_TO_BILL");
    expect(outboxOf("billing")).toHaveLength(1);
    // The job is locked before the close is written, as every transaction that settles its Billing.
    const { exceptionRepository } = await import("../repositories/exception.repository");
    expect(vi.mocked(consignmentRepository.forShipmentLocked).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(exceptionRepository.update).mock.invocationCallOrder[0]!);
  });

  it("closing the last exception settles Billing when the POD was stamped while it waited for the job: the locked row decides, not the copy read before (Test Council review 26)", async () => {
    const { c } = await seed({ deliveredAt: new Date("2026-10-15T08:00:00Z"), status: "DELIVERED" });
    const e = await exceptionService.create(user, c.id, exception());
    await exceptionService.decide(manager, e.id, decide("ABSORB"));
    // The POD stamp, checked Clean, commits while the close waits for the job: it found this exception open and left Billing to it.
    const lock = vi.mocked(consignmentRepository.forShipmentLocked);
    const real = lock.getMockImplementation()!;
    lock.mockImplementationOnce(async (...args) => {
      const at = new Date("2026-10-15T09:59:00Z");
      Object.assign(store.consignments.find((x) => x.id === c.id)!, { podReceivedAt: at, podReceivedBy: "Jana Nováková", podSource: "USER", podCheckedAt: at, podCondition: "CLEAN", status: "POD_RECEIVED" });
      return real(...args);
    });
    await exceptionService.close(user, e.id, "");
    expect(store.consignments.find((x) => x.id === c.id)!.status).toBe("READY_TO_BILL");
    expect(outboxOf("billing")).toHaveLength(1);
  });

  // Test Council review 26, B2: what the haulier's invoice is matched against changed after the trip went onto an invoice.
  describe("read again under the haulier's invoice lock", () => {
    const approvedNow = (tripId: string) => [{ targetKind: "TRIP" as const, targetId: tripId, invoiceId: "i", invoiceNumber: "FV-7", status: "APPROVED" as const }];
    const waiting = { kind: "WAITING_TIME" as const, pieces: null, waitingMinutes: 95, amount: 600 };

    it("an extra is not added to a trip whose haulier invoice was approved after the check", async () => {
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
      const { c, trip } = await seed();
      const e = await exceptionService.create(user, c.id, exception(waiting));
      // Free when the decision reads it; approved by the time it holds the haulier's invoice lock.
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([]).mockResolvedValueOnce(approvedNow(trip.id));
      await expect(exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 400 }))).rejects.toMatchObject({
        code: "failed_precondition",
        message: "LCZ2026000001 is on approved haulier invoice FV-7: the extra can no longer be added to it",
      });
      expect(store.exceptions[0]).toMatchObject({ decision: "PENDING" });
      expect(store.trips[0]!.extras ?? []).toEqual([]);
      // The haulier's invoice lock first (services/lockOrder.ts, step 0), then the job.
      expect(vi.mocked(haulierInvoiceRepository.lockHaulier).mock.calls.at(-1)).toEqual([expect.anything(), COMPANY, HAULIER]);
      expect(vi.mocked(haulierInvoiceRepository.lockHaulier).mock.invocationCallOrder.at(-1)!).toBeLessThan(vi.mocked(consignmentRepository.forShipmentLocked).mock.invocationCallOrder.at(-1)!);
    });

    it("a claim decided as the trip's invoice was approved asks for the haulier's credit note", async () => {
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
      const { c, trip } = await seed();
      const e = await exceptionService.create(user, c.id, exception());
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce(approvedNow(trip.id));
      await exceptionService.decide(manager, e.id, decide("CLAIM_HAULIER", { amount: 1200 }));
      expect(eventsOf("haulier_credit_needed")).toHaveLength(1);
      expect(vi.mocked(haulierInvoiceRepository.targetUses).mock.calls.at(-1)![3]).toBeDefined();
    });

    it("the haulier's extra is not changed on a trip whose invoice was approved after the check", async () => {
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValue([]);
      const { c, trip } = await seed();
      const e = await exceptionService.create(user, c.id, exception(waiting));
      await exceptionService.decide(manager, e.id, decide("CHARGE_CUSTOMER", { haulierExtra: 2_000 }));
      vi.mocked(haulierInvoiceRepository.targetUses).mockResolvedValueOnce([]).mockResolvedValueOnce(approvedNow(trip.id));
      await expect(exceptionService.changeHaulierExtra(manager, e.id, { amount: 200, reason: "Typed a zero too many" })).rejects.toMatchObject({
        code: "failed_precondition",
        message: expect.stringContaining("is on approved haulier invoice FV-7: the extra can no longer change"),
      });
      expect(store.trips[0]!.extras).toEqual([expect.objectContaining({ exceptionId: e.id, amount: 2_000 })]);
      expect(store.exceptions[0]!.haulierExtra).toBe(2_000);
    });
  });

  it("a failed delivery is refused once the delivery is stamped", async () => {
    const { c } = await seed({ deliveredAt: new Date("2026-10-15T08:00:00Z"), status: "DELIVERED" });
    await expect(exceptionService.create(user, c.id, exception({ kind: "FAILED_DELIVERY", failedReason: "ABSENT", pieces: null }))).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("waiting time without an amount is priced from the sell tariff's WAITING_TIME surcharge after the free time", async () => {
    const { c } = await seed();
    vi.mocked(tariffRepository.findVersion).mockResolvedValue({
      id: "v-sell",
      tariffId: "t",
      input: { surcharges: [{ code: "WAITING_TIME", calc: "PER_HOUR", value: 600, min: null, onBasePlusSurcharges: false }], rounding: { moneyStep: 1, weightStepKg: 1 } },
    } as never);
    vi.mocked(tariffRepository.find).mockResolvedValue({ id: "t", currency: "CZK" } as never);
    // FTL free time 120 min: 165 min waited → 3 started quarters at 600 / h.
    const e = await exceptionService.create(user, c.id, exception({ kind: "WAITING_TIME", pieces: null, waitingMinutes: 165, amount: null }));
    expect(e).toMatchObject({ amount: 450, currency: "CZK", waitingMinutes: 165 });
    expect(tariffRepository.findVersion).toHaveBeenCalledWith(COMPANY, "v-sell");
  });

  it("keeps photos as consignment documents; lists with the consignment's ref", async () => {
    const { c } = await seed();
    const e = await exceptionService.create(user, c.id, exception());
    const withPhoto = await exceptionService.addPhoto(user, e.id, { fileName: "crushed.png", fileBase64: PNG });
    expect(withPhoto.photos).toEqual([{ id: store.documents[0]!.id, fileName: "crushed.png" }]);
    expect(store.documents[0]).toMatchObject({ kind: "OTHER", consignmentId: c.id });
    await expect(exceptionService.addPhoto(user, e.id, { fileName: "x.txt", fileBase64: Buffer.from("hello").toString("base64") })).rejects.toMatchObject({ code: "invalid_argument" });
    const list = await exceptionService.list(user, { open: true });
    expect(list).toEqual([expect.objectContaining({ id: e.id, consignmentRef: c.ref, customerName: "Alfa", jobNumber: "CZ00000042" })]);
    expect(await exceptionService.list(user, { open: false })).toEqual([]);
  });
});
