import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, inTx } from "../../db/db";
import { truckingAccrualMonthTable } from "../../schemas/accrualMonth.schema";
import { accrualMonthRepository } from "../../repositories/accrualMonth.repository";
import { reportsRepository } from "../../repositories/reports.repository";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingHaulierInvoiceLineTable, truckingHaulierInvoiceTable } from "../../schemas/haulierInvoice.schema";
import { DEFAULT_SETTINGS } from "../../lib/settingsRules";
import type { PriceSnapshot } from "../../interfaces/interfaces";

// Trucking's month-end queries against the trucking database (Owl Council 3, F1 · M6): what is accrued,
// the PODs out and the weekly trend. Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db).

let seq = 0;
const buy = (total: number): PriceSnapshot => ({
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
    .values({ companyId, ref: `LCZ2098${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo", plannedPickupDate: "2026-11-02", buy: buy(9_000), ...over })
    .returning();
  return row!;
}

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2098${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      jobNumber: "CZROAD1",
      customerId: randomUUID(),
      customerName: "Alfa",
      pickupDate: "2026-11-02",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      ...over,
    })
    .returning();
  return row!;
}

/** `exported`: an approved invoice that went to Pohoda - the only one that is "in the books" (Test Council S11-03). */
async function onInvoice(companyId: string, haulierId: string, tripId: string, status: "NEEDS_APPROVAL" | "BLOCKED" | "APPROVED" | "REJECTED", exported = false): Promise<string> {
  const [inv] = await db
    .insert(truckingHaulierInvoiceTable)
    .values({
      companyId,
      haulierCustomerId: haulierId,
      invoiceNumber: `FV${++seq}`,
      invoiceNumberKey: `FV${seq}`,
      issueDate: "2026-11-25",
      currency: "CZK",
      totalNet: 9_000,
      vatAmount: 1_890,
      totalGross: 10_890,
      bankAccount: "",
      status,
      ...(status === "REJECTED" ? { rejectedAt: new Date(), rejectedBy: "Jana", rejectReason: "Wrong price" } : {}),
      ...(status === "APPROVED" ? { approvedAt: new Date(), approvedBy: "Jana" } : {}),
      ...(exported ? { pohodaExportedAt: new Date() } : {}),
    })
    .returning();
  await db.insert(truckingHaulierInvoiceLineTable).values({ companyId, invoiceId: inv!.id, targetKind: "TRIP", targetId: tripId, expected: 9_000, invoiced: 9_000, currency: "CZK" });
  return inv!.invoiceNumber;
}

const delivered = (at: string): Partial<NewTruckingConsignmentRecord> => ({ status: "DELIVERED", pickedUpAt: new Date(new Date(at).getTime() - 3_600_000), deliveredAt: new Date(at) });

describe("month-end", () => {
  // Changed for Test Council S11-03: it pinned that a trip on an open invoice (status MATCHED, which today's code never
  // gives) is not accrued. A trip is in the books only once its invoice is approved AND exported to Pohoda.
  it("accrues trips delivered by the month's end whose haulier invoice is not in the books, and cancelled ones with a charge", async () => {
    const company = randomUUID();
    const done = await trip(company);
    const c1 = await consignment(company, { ...delivered("2026-11-20T10:00:00Z"), tripId: done.id });
    const invoiced = await trip(company);
    await consignment(company, { ...delivered("2026-11-21T10:00:00Z"), tripId: invoiced.id });
    await onInvoice(company, invoiced.haulierCustomerId, invoiced.id, "APPROVED", true);
    // Entered and held (the VAT check, a second person), blocked, or approved after the month's file was made: still to accrue.
    const held = await trip(company);
    await consignment(company, { ...delivered("2026-11-21T11:00:00Z"), tripId: held.id });
    const heldNumber = await onInvoice(company, held.haulierCustomerId, held.id, "NEEDS_APPROVAL");
    const blocked = await trip(company);
    await consignment(company, { ...delivered("2026-11-21T12:00:00Z"), tripId: blocked.id });
    await onInvoice(company, blocked.haulierCustomerId, blocked.id, "BLOCKED");
    const late = await trip(company);
    await consignment(company, { ...delivered("2026-11-21T13:00:00Z"), tripId: late.id });
    const lateNumber = await onInvoice(company, late.haulierCustomerId, late.id, "APPROVED");
    const rejected = await trip(company);
    await consignment(company, { ...delivered("2026-11-22T10:00:00Z"), tripId: rejected.id });
    await onInvoice(company, rejected.haulierCustomerId, rejected.id, "REJECTED");
    const december = await trip(company);
    await consignment(company, { ...delivered("2026-12-01T10:00:00Z"), tripId: december.id });
    const notYet = await trip(company);
    await consignment(company, { tripId: notYet.id });
    const booking = await consignment(company, { status: "BOOKED" });
    const cancelled = await trip(company, {
      cancelledAt: new Date("2026-11-10T09:00:00Z"),
      status: "CANCELLED",
      charges: { kind: "CANCELLED", haulier: { amount: 1_500, currency: "CZK", amountCzk: 1_500 }, customer: null, reason: "late", by: "J", at: "", consignmentId: booking.id, consignmentRef: booking.ref },
    });
    await trip(company, { cancelledAt: new Date("2026-11-10T09:00:00Z"), status: "CANCELLED" });

    const sources = await reportsRepository.accrualSources(company, "2026-11-30");
    expect(sources.map((s) => s.ref).sort()).toEqual([cancelled.ref, done.ref, rejected.ref, held.ref, blocked.ref, late.ref].sort());
    expect(sources.find((s) => s.id === done.id)).toMatchObject({ consignmentRef: c1.ref, jobNumber: "CZROAD1", internal: false, invoice: null });
    // A rejected invoice is no invoice; the others say where theirs stands.
    expect(sources.find((s) => s.id === rejected.id)!.invoice).toBeNull();
    expect(sources.find((s) => s.id === held.id)!.invoice).toEqual({ number: heldNumber, approved: false, amount: 9_000, currency: "CZK" });
    expect(sources.find((s) => s.id === blocked.id)!.invoice).toMatchObject({ approved: false });
    expect(sources.find((s) => s.id === late.id)!.invoice).toEqual({ number: lateNumber, approved: true, amount: 9_000, currency: "CZK" });
    expect(sources.find((s) => s.id === cancelled.id)).toMatchObject({ consignmentRef: booking.ref, charges: { haulier: { amount: 1_500 } } });
  });

  // D6 (owner's choice): LTL runs are accrued too, once done by the month's end.
  it("accrues LTL runs done by the month's end: a delivery run by its last delivery, a pick-up run by our gate-in, a line haul by its arrival", async () => {
    const company = randomUUID();
    const leg = (consignmentId: string, tripId: string, kind: "PICKUP" | "LINEHAUL" | "DELIVERY", seq: number) =>
      db.insert(truckingLegTable).values({ companyId: company, consignmentId, tripId, kind, seq, status: "PLANNED" });
    const ltl = (kind: "PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN", over: Partial<NewTruckingTripRecord> = {}) => trip(company, { kind, status: "IN_TRANSIT", ...over });

    // A delivery run: both delivered in November - done on the later day.
    const deliveryRun = await ltl("DELIVERY_RUN");
    const d1 = await consignment(company, delivered("2026-11-20T10:00:00Z"));
    const d2 = await consignment(company, { ...delivered("2026-11-26T10:00:00Z"), jobNumber: "CZROAD2" });
    await leg(d1.id, deliveryRun.id, "DELIVERY", 3);
    await leg(d2.id, deliveryRun.id, "DELIVERY", 3);
    // One still out for delivery: not done.
    const openRun = await ltl("DELIVERY_RUN");
    const d3 = await consignment(company, delivered("2026-11-20T10:00:00Z"));
    const d4 = await consignment(company, { status: "OUT_FOR_DELIVERY" });
    await leg(d3.id, openRun.id, "DELIVERY", 3);
    await leg(d4.id, openRun.id, "DELIVERY", 3);
    // A pick-up run: done when our gate-in has all it picked up - the haulier's "Arrived" is not enough.
    const pickupRun = await ltl("PICKUP_RUN", { arrivedAt: new Date("2026-11-10T10:00:00Z") });
    const p1 = await consignment(company, { status: "AT_HUB", pickedUpAt: new Date("2026-11-10T08:00:00Z"), gateInAt: new Date("2026-11-10T12:00:00Z") });
    await leg(p1.id, pickupRun.id, "PICKUP", 1);
    const notGatedIn = await ltl("PICKUP_RUN", { arrivedAt: new Date("2026-11-10T10:00:00Z") });
    const p2 = await consignment(company, { status: "PICKED_UP", pickedUpAt: new Date("2026-11-10T08:00:00Z") });
    await leg(p2.id, notGatedIn.id, "PICKUP", 1);
    // Line hauls by their arrival stamp: November in, December out, none yet out.
    const lineHaul = await ltl("LINEHAUL", { arrivedAt: new Date("2026-11-28T18:00:00Z") });
    await leg(p1.id, lineHaul.id, "LINEHAUL", 2);
    await ltl("LINEHAUL", { arrivedAt: new Date("2026-12-01T08:00:00Z") });
    await ltl("LINEHAUL");
    // Cancelled or in the books: not accrued. Without a price: read, so it can be said (Owl Council 4).
    await ltl("LINEHAUL", { arrivedAt: new Date("2026-11-28T18:00:00Z"), cancelledAt: new Date("2026-11-29T10:00:00Z"), status: "CANCELLED" });
    const unpriced = await ltl("LINEHAUL", { arrivedAt: new Date("2026-11-28T18:00:00Z"), buy: null });
    const booked = await ltl("LINEHAUL", { arrivedAt: new Date("2026-11-28T18:00:00Z") });
    await onInvoice(company, booked.haulierCustomerId, booked.id, "APPROVED", true);
    const held = await ltl("LINEHAUL", { arrivedAt: new Date("2026-11-28T18:00:00Z") });
    const heldNumber = await onInvoice(company, held.haulierCustomerId, held.id, "NEEDS_APPROVAL");

    const sources = await reportsRepository.accrualSources(company, "2026-11-30");
    expect(sources.map((s) => s.ref).sort()).toEqual([deliveryRun.ref, pickupRun.ref, lineHaul.ref, held.ref, unpriced.ref].sort());
    expect(sources.find((s) => s.id === deliveryRun.id)).toMatchObject({
      kind: "TRIP",
      doneAt: new Date("2026-11-26T10:00:00Z"),
      consignmentRef: `${d1.ref} + 1 more`,
      jobNumber: "CZROAD1, CZROAD2",
      invoice: null,
    });
    expect(sources.find((s) => s.id === pickupRun.id)!.doneAt).toEqual(new Date("2026-11-10T12:00:00Z"));
    expect(sources.find((s) => s.id === lineHaul.id)).toMatchObject({ doneAt: new Date("2026-11-28T18:00:00Z"), consignmentRef: p1.ref });
    expect(sources.find((s) => s.id === held.id)!.invoice).toEqual({ number: heldNumber, approved: false, amount: 9_000, currency: "CZK" });
  });

  // Group run 10 Dec: a run with a failed delivery, or with every consignment cancelled on the way, was never accrued.
  it("accrues a run the truck drove by its Arrived stamp when a delivery failed or nothing is left on it", async () => {
    const company = randomUUID();
    const leg = (consignmentId: string, tripId: string, kind: "PICKUP" | "DELIVERY") =>
      db.insert(truckingLegTable).values({ companyId: company, consignmentId, tripId, kind, seq: kind === "PICKUP" ? 1 : 3, status: "PLANNED" });
    const back = new Date("2026-11-21T17:00:00Z");
    const run = (kind: "PICKUP_RUN" | "DELIVERY_RUN", arrivedAt: Date | null = back) => trip(company, { kind, status: arrivedAt ? "DONE" : "IN_TRANSIT", arrivedAt });

    // One delivered, one failed and back at the depot: done the day the truck came back.
    const failed = await run("DELIVERY_RUN");
    await leg((await consignment(company, delivered("2026-11-21T10:00:00Z"))).id, failed.id, "DELIVERY");
    await leg((await consignment(company, { status: "OUT_FOR_DELIVERY" })).id, failed.id, "DELIVERY");
    // Every consignment cancelled after the truck left: delivery run and pick-up run alike.
    const emptied = await run("DELIVERY_RUN");
    await leg((await consignment(company, { cancelledAt: new Date("2026-11-21T09:00:00Z"), status: "CANCELLED" })).id, emptied.id, "DELIVERY");
    const emptiedPickup = await run("PICKUP_RUN");
    await leg((await consignment(company, { cancelledAt: new Date("2026-11-21T09:00:00Z"), status: "CANCELLED" })).id, emptiedPickup.id, "PICKUP");
    // Not back yet, or all cancelled before it ever left: not done.
    const out = await run("DELIVERY_RUN", null);
    await leg((await consignment(company, { status: "OUT_FOR_DELIVERY" })).id, out.id, "DELIVERY");
    const neverLeft = await run("DELIVERY_RUN", null);
    await leg((await consignment(company, { cancelledAt: new Date("2026-11-19T09:00:00Z"), status: "CANCELLED" })).id, neverLeft.id, "DELIVERY");
    // A pick-up run still waits for our gate-in of what it carries.
    const notGatedIn = await run("PICKUP_RUN");
    await leg((await consignment(company, { status: "PICKED_UP", pickedUpAt: new Date("2026-11-21T08:00:00Z") })).id, notGatedIn.id, "PICKUP");

    const sources = await reportsRepository.accrualSources(company, "2026-11-30");
    expect(sources.map((s) => s.ref).sort()).toEqual([failed.ref, emptied.ref, emptiedPickup.ref].sort());
    for (const s of sources) expect(s.doneAt).toEqual(back);
    // Before the truck was back it was not owed yet.
    expect(await reportsRepository.accrualSources(company, "2026-11-20")).toEqual([]);
  });

  // Review of system-26: a cancelled trip's row showed the day its booking was delivered later, by another truck.
  it("dates a cancelled trip's accrual by the day it was cancelled, not by its booking's later delivery", async () => {
    const company = randomUUID();
    const booking = await consignment(company, delivered("2026-11-25T10:00:00Z"));
    const cancelled = await trip(company, {
      cancelledAt: new Date("2026-11-10T09:00:00Z"),
      status: "CANCELLED",
      charges: { kind: "CANCELLED", haulier: { amount: 1_500, currency: "CZK", amountCzk: 1_500 }, customer: null, reason: "late", by: "J", at: "", consignmentId: booking.id, consignmentRef: booking.ref },
    });
    const [row] = (await reportsRepository.accrualSources(company, "2026-11-30")).filter((x) => x.id === cancelled.id);
    expect(row!.doneAt.toISOString()).toBe("2026-11-10T09:00:00.000Z");
  });

  it("lists PODs still out, and the trend counts delivered and margin per week", async () => {
    const company = randomUUID();
    await consignment(company, { ...delivered("2026-11-24T10:00:00Z"), sellCzk: 12_000, estBuyCzk: 9_000 });
    await consignment(company, { ...delivered("2026-11-25T10:00:00Z"), sellCzk: 10_000, estBuyCzk: 8_000, podReceivedAt: new Date("2026-11-26T10:00:00Z") });
    // Changed for Test Council S11-11: it pinned that a POD in but not checked by our team is no longer "out". Since the
    // POD check it stops the job's billing just the same, so it is listed, marked "POD in"; a checked one is not.
    await consignment(company, { ...delivered("2026-11-26T10:00:00Z"), podReceivedAt: new Date("2026-11-27T10:00:00Z"), podCheckedAt: new Date("2026-11-27T11:00:00Z") });
    const out = await reportsRepository.podsOut(company, "2026-11-30");
    expect(out.map((p) => [p.deliveredOn, p.podIn])).toEqual([
      ["2026-11-24", false],
      ["2026-11-25", true],
    ]);
    expect(out[0]).toMatchObject({ internal: false });
    const weeks = await reportsRepository.weeklyTrend({ companyId: company, period: { from: "2026-11-02", to: "2026-11-29" }, factors: DEFAULT_SETTINGS.factors, floor: DEFAULT_SETTINGS.marginFloor });
    expect(weeks).toEqual([expect.objectContaining({ week: "2026-11-23", delivered: 3, sellCzk: 22_000, costCzk: 17_000, margined: 2 })]);
  });

  // Owl Council 4, F8: what was closed can be shown later exactly as it was.
  it("stores a closed month once; nobody changes or deletes it, and its company is not asked again", async () => {
    const company = randomUUID();
    await consignment(company, { createdAt: new Date("2026-11-20T10:00:00Z") });
    const values = { companyId: company, month: "2026-11", monthEnd: "2026-11-30", rows: [], totals: { byCurrency: [], czk: 0, byState: [] }, unpriced: [], closedBy: "Eva" };
    expect(await accrualMonthRepository.companiesToClose("2026-11", "2026-11-30")).toContain(company);
    expect(await accrualMonthRepository.companiesToClose("2026-10", "2026-10-31")).not.toContain(company);
    const stored = await inTx((tx) => accrualMonthRepository.insert(tx, values));
    expect(await inTx((tx) => accrualMonthRepository.insert(tx, { ...values, closedBy: "Jan" }))).toBeNull();
    expect(await accrualMonthRepository.find(company, "2026-11")).toMatchObject({ id: stored!.id, closedBy: "Eva" });
    expect(await accrualMonthRepository.companiesToClose("2026-11", "2026-11-30")).not.toContain(company);
    const row = eq(truckingAccrualMonthTable.id, stored!.id);
    await expect(db.update(truckingAccrualMonthTable).set({ closedBy: "Jan" }).where(row)).rejects.toThrow();
    await expect(db.delete(truckingAccrualMonthTable).where(row)).rejects.toThrow();
  });

  // Test Council S11-13: goods returned to the sender are "delivered" days after the promise; that is no late delivery.
  it("does not measure a return to sender against the promise", async () => {
    const company = randomUUID();
    const promised = { promisedDate: "2026-11-24", firstPromisedDate: "2026-11-24" };
    await consignment(company, { ...delivered("2026-11-24T10:00:00Z"), ...promised });
    await consignment(company, { ...delivered("2026-11-27T10:00:00Z"), ...promised, returned: { at: "2026-11-25T08:00:00Z", by: "Jana", reason: "Refused by the consignee", delivery: stopOf("DELIVERY") } as never });
    const weeks = await reportsRepository.weeklyTrend({ companyId: company, period: { from: "2026-11-02", to: "2026-11-29" }, factors: DEFAULT_SETTINGS.factors, floor: DEFAULT_SETTINGS.marginFloor });
    expect(weeks).toEqual([expect.objectContaining({ week: "2026-11-23", delivered: 2, promised: 1, onTime: 1 })]);
  });
});
