import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../../db/db";
import { reportsRepository, type ReportScope } from "../../repositories/reports.repository";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable } from "../../schemas/avizace.schema";
import { DEFAULT_SETTINGS } from "../../lib/settingsRules";
import type { PriceSnapshot } from "../../interfaces/interfaces";

// The money the Reports and the 13-week trend count per delivered booking (review of system-26): the buy is what the
// haulier is paid - its price, a return's charge, the extras on top, and the charge of a truck cancelled under the
// booking - less the claims accepted before the invoice; the sell counts what the customer is charged on its trips.
// Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/reportsMoney.db.test.ts).

let seq = 980_000;
const PERIOD = { from: "2026-11-02", to: "2026-11-29" };
const scope = (companyId: string, acceptedClaims?: Record<string, number>): ReportScope => ({
  companyId,
  period: PERIOD,
  factors: DEFAULT_SETTINGS.factors,
  floor: DEFAULT_SETTINGS.marginFloor,
  ...(acceptedClaims ? { acceptedClaims } : {}),
});
const price = (total: number): PriceSnapshot => ({
  source: "MANUAL",
  tariffId: null,
  tariffVersionId: null,
  versionNo: null,
  tariffName: "",
  serviceLevel: null,
  currency: "CZK",
  total,
  totalCzk: total,
  lines: [],
  ratedAt: "",
  overrideReason: null,
});
const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function trip(companyId: string, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(truckingTripTable)
    .values({ companyId, ref: `LCZ2097${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo", plannedPickupDate: "2026-11-23", buy: price(10_000), buyCzk: 10_000, ...over })
    .returning();
  return row!;
}

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2097${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      customerName: "Alfa",
      pickupDate: "2026-11-23",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      status: "DELIVERED",
      pickedUpAt: new Date("2026-11-24T08:00:00Z"),
      deliveredAt: new Date("2026-11-24T14:00:00Z"),
      ...over,
    })
    .returning();
  return row!;
}

const trend = async (s: ReportScope) => (await reportsRepository.weeklyTrend(s)).find((w) => w.week === "2026-11-23")!;

describe("the Reports' money of a delivered booking", () => {
  it("counts a return's charge and the extras the haulier is paid, a cancelled truck's charge, and what the customer is charged", async () => {
    const company = randomUUID();
    // The truck that ran: 10,000, waiting paid on top, and goods returned to the sender after loading (below).
    const ran = await trip(company, { status: "DONE", extras: [{ exceptionId: randomUUID(), code: "WAITING_TIME", label: "Waiting time 95 min", amount: 500, currency: "CZK", by: "J", at: "" }] });
    const booking = await consignment(company, { sellCzk: 20_000, estBuyCzk: 9_000, tripId: ran.id });
    await db.insert(truckingLegTable).values({ companyId: company, consignmentId: booking.id, tripId: ran.id, kind: "DIRECT", seq: 2, status: "DONE" });
    await db
      .update(truckingTripTable)
      .set({ charges: { kind: "RETURNED", haulier: { amount: 2_000, currency: "CZK", amountCzk: 2_000 }, customer: { amount: 3_000, currency: "CZK", amountCzk: 3_000 }, reason: "refused", by: "J", at: "", consignmentId: booking.id, consignmentRef: booking.ref } })
      .where(eq(truckingTripTable.id, ran.id));
    // The first truck was cancelled with a charge of 1,500 the haulier invoices; its leg was retired with it.
    const cancelled = await trip(company, {
      status: "CANCELLED",
      cancelledAt: new Date("2026-11-20T09:00:00Z"),
      charges: { kind: "CANCELLED", haulier: { amount: 1_500, currency: "CZK", amountCzk: 1_500 }, customer: { amount: 1_000, currency: "CZK", amountCzk: 1_000 }, reason: "late", by: "J", at: "", consignmentId: booking.id, consignmentRef: booking.ref },
    });
    await db.insert(truckingLegTable).values({ companyId: company, consignmentId: booking.id, tripId: cancelled.id, kind: "DIRECT", seq: 1, status: "PLANNED", deletedAt: new Date("2026-11-20T09:00:00Z") });

    // Buy 10,000 + 500 + 2,000 + 1,500; sell 20,000 + 3,000 + 1,000.
    expect(await trend(scope(company))).toMatchObject({ delivered: 1, costCzk: 14_000, sellCzk: 24_000, margined: 1 });
    const [g] = await reportsRepository.deliveredGroups(scope(company));
    expect(g).toMatchObject({ costCzk: 14_000, sellCzk: 24_000, costReal: 0 });
    // The cancelled truck is one of its haulier's trips in the scorecard's costs, the truck that ran the last leg.
    const costs = await reportsRepository.haulierCosts(scope(company));
    expect(costs.find((h) => h.haulierId === cancelled.haulierCustomerId)).toMatchObject({ trips: 1, costCzk: 1_500 });
    expect(costs.find((h) => h.haulierId === ran.haulierCustomerId)).toMatchObject({ trips: 1, costCzk: 12_500 });
  });

  it("takes a claim accepted before the haulier's invoice off the estimate, and asks the claims file about the claimed trips and deliveries", async () => {
    const company = randomUUID();
    const ftl = await trip(company, { status: "DONE" });
    const onFtl = await consignment(company, { sellCzk: 15_000, tripId: ftl.id });
    await db.insert(truckingLegTable).values({ companyId: company, consignmentId: onFtl.id, tripId: ftl.id, kind: "DIRECT", status: "DONE" });
    const partnerBooking = await consignment(company, { scope: "LTL", sellCzk: 6_000 });
    const [partner] = await db
      .insert(truckingLegTable)
      .values({ companyId: company, consignmentId: partnerBooking.id, kind: "DELIVERY", seq: 3, status: "DONE", haulierCustomerId: randomUUID(), buy: price(4_000) })
      .returning();
    const claim = (consignmentId: string, kind: "TRIP" | "PARTNER_LEG", id: string, amount: number) =>
      db.insert(truckingExceptionTable).values({ companyId: company, consignmentId, kind: "DAMAGE", decision: "CLAIM_HAULIER", amount, currency: "CZK", claimTargetKind: kind, claimTargetId: id, claimFiled: true });
    await claim(onFtl.id, "TRIP", ftl.id, 1_200);
    await claim(partnerBooking.id, "PARTNER_LEG", partner!.id, 1_000);

    expect((await reportsRepository.claimTargets(scope(company))).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "PARTNER_LEG", id: partner!.id },
      { kind: "TRIP", id: ftl.id },
    ]);
    expect(await trend(scope(company))).toMatchObject({ costCzk: 14_000 });
    // Accepted in the claims file: 10,000 − 1,200 and 4,000 − 1,000.
    expect(await trend(scope(company, { [ftl.id]: 1_200, [partner!.id]: 1_000 }))).toMatchObject({ costCzk: 11_800, sellCzk: 21_000 });
  });
});

describe("dependence on one haulier (Owl Council 4, K32)", () => {
  it("adds up what each haulier cost, and finds the destinations only one drove, full truck and LTL apart", async () => {
    const [company, bravo, delta] = [randomUUID(), randomUUID(), randomUUID()];
    const deliver = async (haulier: string, postcode: string, over: Partial<NewTruckingConsignmentRecord> = {}) => {
      const t = await trip(company, { haulierCustomerId: haulier });
      const c = await consignment(company, { tripId: t.id, delivery: { ...stopOf("DELIVERY"), postcode }, ...over });
      await db.insert(truckingLegTable).values({ companyId: company, consignmentId: c.id, tripId: t.id, kind: "DIRECT", status: "DONE" });
    };
    for (const pc of ["602 00", "60200", "60200", "70030", "70030", "70030", "30100", "30100"]) await deliver(bravo, pc);
    await deliver(delta, "70030");
    // Another company's, and one delivered before the period.
    await consignment(randomUUID());
    await deliver(delta, "60200", { deliveredAt: new Date("2026-10-24T14:00:00Z") });
    const { spend, lanes } = await reportsRepository.haulierSpend(scope(company), 3);
    expect(spend.sort((a, b) => b.costCzk - a.costCzk)).toEqual([
      { haulierId: bravo, haulierName: "Bravo", costCzk: 80_000 },
      { haulierId: delta, haulierName: "Bravo", costCzk: 10_000 },
    ]);
    expect(lanes).toEqual([{ scope: "FTL", postcode: "60200", haulierId: bravo, haulierName: "Bravo", deliveries: 3 }]);
  });

  it("counts an LTL destination by the haulier that delivered it, not by its pick-up run or line haul (review of system-29)", async () => {
    const [company, pickup, linehaul, delivery, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const run = (kind: "PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN", haulierCustomerId: string, haulierName: string) => trip(company, { kind, status: "DONE", haulierCustomerId, haulierName });
    const [p, l, d, o] = [await run("PICKUP_RUN", pickup, "Pick"), await run("LINEHAUL", linehaul, "Line"), await run("DELIVERY_RUN", delivery, "Delta"), await run("DELIVERY_RUN", other, "Omega")];
    const ltl = async (postcode: string, legs: { kind: "PICKUP" | "LINEHAUL" | "DELIVERY"; tripId: string }[]) => {
      const c = await consignment(company, { scope: "LTL", delivery: { ...stopOf("DELIVERY"), postcode } });
      await db.insert(truckingLegTable).values(legs.map((leg, i) => ({ companyId: company, consignmentId: c.id, tripId: leg.tripId, kind: leg.kind, seq: i + 1, status: "DONE" as const })));
    };
    // 602 00: picked up by Pick, one through Line, all three delivered by Delta.
    await ltl("602 00", [{ kind: "PICKUP", tripId: p.id }, { kind: "DELIVERY", tripId: d.id }]);
    await ltl("60200", [{ kind: "PICKUP", tripId: p.id }, { kind: "DELIVERY", tripId: d.id }]);
    await ltl("60200", [{ kind: "PICKUP", tripId: p.id }, { kind: "LINEHAUL", tripId: l.id }, { kind: "DELIVERY", tripId: d.id }]);
    // 700 30: delivered by two hauliers - not one haulier's destination.
    for (const by of [d, d, o]) await ltl("70030", [{ kind: "PICKUP", tripId: p.id }, { kind: "DELIVERY", tripId: by.id }]);
    const { lanes } = await reportsRepository.haulierSpend(scope(company), 3);
    expect(lanes).toEqual([{ scope: "LTL", postcode: "60200", haulierId: delivery, haulierName: "Delta", deliveries: 3 }]);
  });
});
