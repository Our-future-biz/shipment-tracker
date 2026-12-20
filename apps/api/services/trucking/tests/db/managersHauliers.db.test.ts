import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db, inTx } from "../../db/db";
import { haulierInvoiceRepository } from "../../repositories/haulierInvoice.repository";
import { haulierOpenWorkRepository } from "../../repositories/haulierOpenWork.repository";
import { laneDemandRepository } from "../../repositories/laneDemand.repository";
import { rateGapRepository } from "../../repositories/rateGap.repository";
import { tariffRepository } from "../../repositories/tariff.repository";
import { vatRunRepository } from "../../repositories/vatRun.repository";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingTariffTable, truckingTariffVersionTable } from "../../schemas/truckingTariff.schema";
import type { RateGapInput } from "../../lib/rateGaps";

// What only the database proves of Trucking → Managers → Hauliers and prices (Council Outlay 16, step 6). Runs only under
// `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersHauliers.db.test.ts).

let seq = 930_000;
const SENT = new Date("2026-12-10T08:00:00Z");
const stop = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

const trip = async (companyId: string, haulierCustomerId: string, over: Partial<NewTruckingTripRecord> = {}) =>
  (await db.insert(truckingTripTable).values({ companyId, ref: `LCZ2094${String(++seq).padStart(6, "0")}`, haulierCustomerId, haulierName: "Bravo", plannedPickupDate: "2026-12-14", ...over }).returning())[0]!;
const consignment = async (companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) =>
  (
    await db
      .insert(truckingConsignmentTable)
      .values({
        companyId, ref: `TCZ2094${String(++seq).padStart(6, "0")}`, shipmentId: randomUUID(), customerId: randomUUID(), customerName: "Alfa", pickupDate: "2026-12-14", pickup: stop("PICKUP"), delivery: stop("DELIVERY"),
        load: { pieces: 1 } as NewTruckingConsignmentRecord["load"], ...over,
      })
      .returning()
  )[0]!;
const leg = (companyId: string, consignmentId: string, over: Partial<typeof truckingLegTable.$inferInsert>) => db.insert(truckingLegTable).values({ companyId, consignmentId, kind: "DELIVERY", status: "PLANNED", ...over });

describe("what a haulier has open", () => {
  it("lists its trips and partner deliveries by day, and none done, cancelled or another company's", async () => {
    const [company, haulier] = [randomUUID(), randomUUID()];
    const later = await trip(company, haulier, { plannedPickupDate: "2026-12-20", status: "CONFIRMED", confirmedAt: SENT });
    await trip(company, haulier, { status: "DONE" });
    await trip(company, randomUUID());
    await trip(randomUUID(), haulier);
    const partner = await consignment(company, { scope: "LTL", promisedDate: "2026-12-18" });
    await leg(company, partner.id, { haulierCustomerId: haulier });
    const done = await consignment(company, { scope: "LTL" });
    await leg(company, done.id, { haulierCustomerId: haulier, status: "DONE" });
    const cancelled = await consignment(company, { scope: "LTL", status: "CANCELLED", cancelledAt: SENT });
    await leg(company, cancelled.id, { haulierCustomerId: haulier });
    const work = await haulierOpenWorkRepository.openWorkOf(company, [haulier]);
    expect(work).toEqual([
      { kind: "DELIVERY", id: partner.id, haulierId: haulier, ref: partner.ref, day: "2026-12-18", status: null, confirmed: true },
      { kind: "TRIP", id: later.id, haulierId: haulier, ref: later.ref, day: "2026-12-20", status: "CONFIRMED", confirmed: true },
    ]);
    // Everyone's, and the same two as the Customer Database's delete counts.
    expect(await haulierOpenWorkRepository.openWorkOf(company, null)).toHaveLength(3);
    expect(await haulierOpenWorkRepository.openWork(company, haulier)).toMatchObject({ openTrips: 1, openLegs: 1 });
  });

  it("counts invoices to pay, not credit notes, paid or rejected ones", async () => {
    const [company, haulier] = [randomUUID(), randomUUID()];
    const invoice = (over: object) => {
      const n = ++seq;
      const values = { companyId: company, haulierCustomerId: haulier, invoiceNumber: `FH ${n}`, invoiceNumberKey: `FH${n}`, issueDate: "2099-05-01", dueDate: "2099-06-30", currency: "CZK" as const, totalNet: 1, vatAmount: 0, totalGross: 1, bankAccount: "1/0800", ...over };
      return inTx((tx) => haulierInvoiceRepository.insert(tx, values as never, []));
    };
    const first = await invoice({ status: "BLOCKED" });
    await invoice({ status: "APPROVED", approvedAt: new Date("2099-05-02T08:00:00Z") });
    await invoice({ status: "APPROVED", approvedAt: new Date("2099-05-02T08:00:00Z"), paidOn: "2099-05-03" });
    await invoice({ status: "REJECTED", rejectedAt: SENT, rejectReason: "Not ours" });
    await invoice({ status: "BLOCKED", kind: "CREDIT_NOTE", creditsInvoiceId: first.invoice.id });
    expect([...(await haulierOpenWorkRepository.unpaidInvoicesOf(company))]).toEqual([[haulier, 2]]);
  });
});

describe("whether a blocked haulier still has an order to finish (D25)", () => {
  const ftl = async (over: Partial<NewTruckingTripRecord>, booking: Partial<NewTruckingConsignmentRecord> = {}) => {
    const [company, haulier] = [randomUUID(), randomUUID()];
    const t = await trip(company, haulier, { orderSentAt: SENT, status: "ORDERED", ...over });
    await consignment(company, { tripId: t.id, ...booking });
    return haulierOpenWorkRepository.hasRunningOrder(company, haulier);
  };
  it("a full truck it confirmed, or took all the same, until its POD is in; never one only sent, rejected or cancelled", async () => {
    // Sent and never confirmed is new work: the haulier can no longer confirm it, so it keeps no portal for it.
    expect(await ftl({}, { pickedUpAt: null, deliveredAt: null })).toBe(false);
    expect(await ftl({ confirmedAt: SENT, status: "CONFIRMED" }, { pickedUpAt: null, deliveredAt: null })).toBe(true);
    // Not confirmed, but a manager stamped the goods picked up.
    expect(await ftl({ status: "IN_TRANSIT" }, { pickedUpAt: SENT, deliveredAt: null })).toBe(true);
    expect(await ftl({ status: "DONE" }, { pickedUpAt: SENT, deliveredAt: SENT })).toBe(true);
    expect(await ftl({ status: "DONE" }, { pickedUpAt: SENT, deliveredAt: SENT, podReceivedAt: SENT })).toBe(false);
    expect(await ftl({ confirmedAt: SENT, status: "DONE" }, { pickedUpAt: SENT, deliveredAt: SENT, podReceivedAt: SENT })).toBe(false);
    expect(await ftl({ orderSentAt: null, status: "DRAFT" })).toBe(false);
    expect(await ftl({ rejectedAt: SENT })).toBe(false);
    expect(await ftl({ status: "CANCELLED", cancelledAt: SENT })).toBe(false);
    // Confirmed, then our own change of a detail before the pick-up cleared it: the confirmation stays on the order's
    // copy (lib/orderCopies confirmationKept), also once the order went out again - unless the haulier said no since.
    const copy = (over: object = {}) => ({ id: randomUUID(), at: SENT.toISOString(), by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1, ...over });
    const kept = copy({ confirmedAt: SENT.toISOString() });
    expect(await ftl({ orderCopies: [kept], orderChangedAt: SENT, orderChanges: ["unloading details"] })).toBe(true);
    expect(await ftl({ orderCopies: [kept, copy()] })).toBe(true);
    expect(await ftl({ orderCopies: [kept, copy()], rejectedAt: SENT })).toBe(false);
    expect(await ftl({ orderCopies: [kept, copy({ rejectedAt: SENT.toISOString() }), copy()] })).toBe(false);
    expect(await haulierOpenWorkRepository.hasRunningOrder(randomUUID(), randomUUID())).toBe(false);
  });

  it("a pick-up run until it arrives, whatever the POD; a delivery run and a partner until the POD", async () => {
    const run = async (kind: "PICKUP_RUN" | "DELIVERY_RUN", over: Partial<NewTruckingTripRecord>) => {
      const [company, haulier] = [randomUUID(), randomUUID()];
      const t = await trip(company, haulier, { kind, orderSentAt: SENT, status: "CONFIRMED", confirmedAt: SENT, ...over });
      const c = await consignment(company, { scope: "LTL" });
      await leg(company, c.id, { tripId: t.id, kind: kind === "PICKUP_RUN" ? "PICKUP" : "DELIVERY" });
      return haulierOpenWorkRepository.hasRunningOrder(company, haulier);
    };
    expect([await run("PICKUP_RUN", {}), await run("PICKUP_RUN", { arrivedAt: SENT }), await run("DELIVERY_RUN", { arrivedAt: SENT })]).toEqual([true, false, true]);
    // A run sent and not confirmed holds no portal, unless it left all the same.
    expect([await run("PICKUP_RUN", { confirmedAt: null, status: "ORDERED" }), await run("PICKUP_RUN", { confirmedAt: null, status: "IN_TRANSIT", departedAt: SENT })]).toEqual([false, true]);
    const partner = async (podReceivedAt: Date | null) => {
      const [company, haulier] = [randomUUID(), randomUUID()];
      await leg(company, (await consignment(company, { scope: "LTL", pickedUpAt: SENT, deliveredAt: SENT, podReceivedAt })).id, { haulierCustomerId: haulier, status: "DONE" });
      return haulierOpenWorkRepository.hasRunningOrder(company, haulier);
    };
    expect([await partner(null), await partner(SENT)]).toEqual([true, false]);
  });
});

describe("the prices", () => {
  it("count a lane's questions by Prague day; the bookings and quotes on it are the demand, not the questions", async () => {
    const company = randomUUID();
    const gap = (over: Partial<RateGapInput> = {}): RateGapInput => ({ side: "BUY", scope: "LTL", serviceLevel: "D1", postcode: "60200", reason: "none", ...over });
    const ask = (at: string, ...gaps: RateGapInput[]) => rateGapRepository.record(company, gaps, new Date(at));
    for (let i = 0; i < 5; i++) await ask("2026-11-01T10:00:00Z", gap());
    await ask("2026-12-09T22:30:00Z", gap(), gap({ side: "SELL" })); // 23:30 in Prague
    await ask("2026-12-09T23:30:00Z", gap(), gap({ side: "SELL" })); // 00:30 the next day
    await ask("2026-12-12T10:00:00Z", gap(), gap({ side: "SELL" }), gap({ postcode: "11000" }));
    await ask("2026-12-12T11:00:00Z", gap(), gap({ side: "SELL" }));
    const quote = (at: string, number: string) => rateGapRepository.record(company, [gap()], new Date(at), number);
    await quote("2026-12-01T10:00:00Z", "Q-OLD");
    await quote("2026-12-11T10:00:00Z", "Q1");
    await quote("2026-12-13T10:00:00Z", "Q1");
    const delivery = (postcode: string) => ({ name: "B", street: "", city: "Brno", postcode, country: "CZ" }) as never;
    const booked = (over: object) => consignment(company, { scope: "LTL", serviceLevel: "D1", delivery: delivery("602 00"), createdAt: new Date("2026-12-12T09:00:00Z"), ...over });
    const bought = await booked({ quoteNumber: "Q1" });
    await leg(company, bought.id, { haulierCustomerId: randomUUID(), buy: { source: "MANUAL" } as never });
    await booked({});
    await booked({ createdAt: new Date("2026-12-09T22:30:00Z") }); // before the week
    await booked({ serviceLevel: "D3" }); // somebody prices that level
    await booked({ status: "CANCELLED", cancelledAt: SENT });
    await booked({ delivery: delivery("11000"), scope: "FTL" }); // another lane: no gap for FTL
    const lanes = await laneDemandRepository.demandSince(company, "2026-12-10");
    expect(lanes.map((l) => l.postcode).sort()).toEqual(["11000", "60200"]);
    const brno = lanes.find((l) => l.postcode === "60200")!;
    expect(brno).toMatchObject({ scope: "LTL", levels: ["D1"], quotes: [{ number: "Q1", day: "2026-12-13" }] });
    expect(brno.bookings.sort((a, b) => Number(b.agreed) - Number(a.agreed))).toEqual([
      { quoteNumber: "Q1", day: "2026-12-12", agreed: true, priced: false },
      { quoteNumber: null, day: "2026-12-12", agreed: false, priced: false },
    ]);
    expect(await laneDemandRepository.demandSince(randomUUID(), "2026-12-01")).toEqual([]);
    expect((await rateGapRepository.lastIn(company, "2026-12-01", "2026-12-31", 10)).find((g) => g.side === "BUY" && g.postcode === "60200")!.count).toBe(12);
  });

  it("know the tariffs that charge fuel by the index on a day", async () => {
    const company = randomUUID();
    const list = async (calc: "FUEL_INDEX" | "PCT", over: object = {}) => {
      const [t] = await db.insert(truckingTariffTable).values({ companyId: company, side: "BUY", scope: "FTL", mode: "MATRIX", name: `F${++seq}`, currency: "CZK", zoneBy: "DESTINATION", ownerCustomerId: randomUUID() } as never).returning();
      await db.insert(truckingTariffVersionTable).values({ companyId: company, tariffId: t!.id, versionNo: 1, validFrom: "2026-01-01", validTo: "2026-12-31", activatedAt: SENT, input: { surcharges: [{ code: "FUEL", calc, value: 1 }] }, ...over } as never);
    };
    await list("FUEL_INDEX");
    await list("PCT");
    await list("FUEL_INDEX", { activatedAt: null });
    expect([await tariffRepository.chargingFuelByIndex(company, "2026-12-16"), await tariffRepository.chargingFuelByIndex(company, "2027-01-01")]).toEqual([1, 0]);
  });

  it("keep only the last VAT register run of a company", async () => {
    const company = randomUUID();
    expect(await vatRunRepository.last(company)).toBeNull();
    await vatRunRepository.record(company, true, SENT);
    await vatRunRepository.record(company, false, new Date("2026-12-11T08:00:00Z"));
    expect(await vatRunRepository.last(company)).toEqual({ companyId: company, lastRunAt: new Date("2026-12-11T08:00:00Z"), failed: false });
  });
});
