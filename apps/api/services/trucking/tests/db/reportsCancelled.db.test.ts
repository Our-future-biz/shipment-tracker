import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { reportsRepository, type ReportScope } from "../../repositories/reports.repository";
import { truckingConsignmentTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable, type NewTruckingExceptionRecord } from "../../schemas/avizace.schema";
import { DEFAULT_SETTINGS } from "../../lib/settingsRules";

// The cancellation charges of a cancelled Road booking (TRC-2923): the margin tables count them, and the department
// result and the 13-week trend take the same sums (cancelledCharges), by the week it was cancelled. A delivered
// booking's cancelled truck is in its own sell and cost already, so it is never counted again.
// Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/reportsCancelled.db.test.ts).

let seq = 960_000;
const PERIOD = { from: "2026-11-02", to: "2026-11-29" };
const scope = (companyId: string): ReportScope => ({ companyId, period: PERIOD, factors: DEFAULT_SETTINGS.factors, floor: DEFAULT_SETTINGS.marginFloor });
const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2095${String(++seq).padStart(6, "0")}`,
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

/** A full truck cancelled on 25 Nov with what the haulier and the customer are charged for it. */
async function cancelledTruck(companyId: string, booking: { id: string; ref: string }, haulier: number, customer: number, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(truckingTripTable)
    .values({
      companyId,
      ref: `LCZ2095${String(++seq).padStart(6, "0")}`,
      haulierCustomerId: randomUUID(),
      haulierName: "Bravo",
      plannedPickupDate: "2026-11-25",
      status: "CANCELLED",
      cancelledAt: new Date("2026-11-25T09:00:00Z"),
      charges: {
        kind: "CANCELLED",
        haulier: { amount: haulier, currency: "CZK", amountCzk: haulier },
        customer: { amount: customer, currency: "CZK", amountCzk: customer },
        reason: "late",
        by: "J",
        at: "",
        consignmentId: booking.id,
        consignmentRef: booking.ref,
      } as NewTruckingTripRecord["charges"],
      ...over,
    })
    .returning();
  return row!;
}

const cancelledBooking = (companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) =>
  consignment(companyId, { status: "CANCELLED", sellCzk: 12_000, estBuyCzk: 9_000, pickedUpAt: null, deliveredAt: null, cancelledAt: new Date("2026-11-25T10:00:00Z"), ...over });

describe("the Reports' cancellation charges of a cancelled booking (TRC-2923)", () => {
  it("are summed by the week it was cancelled, as the margin tables count them", async () => {
    const company = randomUUID();
    const booking = await cancelledBooking(company);
    await cancelledTruck(company, booking, 1_500, 1_000);
    expect(await reportsRepository.cancelledCharges(scope(company))).toEqual([{ week: "2026-11-23", internal: false, consignments: 1, sellCzk: 1_000, exceptionsCzk: 0, costCzk: 1_500 }]);
    const [customer] = (await reportsRepository.marginGroups(scope(company))).filter((g) => g.dim === "customer");
    expect(customer).toMatchObject({ consignments: 1, sellCzk: 1_000, buyCzk: 1_500 });
  });

  it("never counts a delivered booking's cancelled truck again, nor one cancelled with nothing charged; an internal booking apart", async () => {
    const company = randomUUID();
    const delivered = await consignment(company, { sellCzk: 12_000, estBuyCzk: 9_000 });
    await cancelledTruck(company, delivered, 1_500, 1_000);
    const internal = await cancelledBooking(company, { internal: true, department: "Ocean Department" });
    await cancelledTruck(company, internal, 800, 600);
    const free = await cancelledBooking(company);
    await cancelledTruck(company, free, 0, 0);
    // The internal booking's haulier charge is the department's cost (its Money card shows it as buy); the margin tables leave it out.
    expect(await reportsRepository.cancelledCharges(scope(company))).toEqual([{ week: "2026-11-23", internal: true, consignments: 1, sellCzk: 600, exceptionsCzk: 0, costCzk: 800 }]);
    expect((await reportsRepository.marginGroups(scope(company))).filter((g) => g.dim === "customer" && g.key === internal.customerId)).toEqual([]);
    // The delivered booking's cancelled truck is in its own week of the trend, once.
    const week = (await reportsRepository.weeklyTrend(scope(company))).find((w) => w.week === "2026-11-23");
    expect(week).toMatchObject({ delivered: 1, sellCzk: 13_000, margined: 1 });
  });

  it("leaves out a booking cancelled outside the period", async () => {
    const company = randomUUID();
    const booking = await cancelledBooking(company, { cancelledAt: new Date("2026-12-01T10:00:00Z") });
    await cancelledTruck(company, booking, 1_500, 1_000);
    expect(await reportsRepository.cancelledCharges(scope(company))).toEqual([]);
  });

  it("counts the delivery exceptions its customer is charged, with no cancelled truck too, and the department's line for them (TRC-2870)", async () => {
    const company = randomUUID();
    const booking = await cancelledBooking(company);
    const exception = { companyId: company, consignmentId: booking.id, kind: "WAITING_TIME", cause: "CUSTOMER", decision: "CHARGE_CUSTOMER", decisionReason: "agreed", decidedAt: new Date("2026-11-25T11:00:00Z") };
    await db.insert(truckingExceptionTable).values([
      { ...exception, amount: 500, currency: "CZK" },
      { ...exception, amount: 10, currency: "EUR" },
    ] as NewTruckingExceptionRecord[]);
    const q = { ...scope(company), eurRates: { "2026-11-25": 24 } };
    expect(await reportsRepository.cancelledCharges(q)).toEqual([{ week: "2026-11-23", internal: false, consignments: 1, sellCzk: 740, exceptionsCzk: 740, costCzk: 0 }]);
    const [customer] = (await reportsRepository.marginGroups(q)).filter((g) => g.dim === "customer");
    expect(customer).toMatchObject({ consignments: 1, sellCzk: 740, buyCzk: 0 });
    expect((await reportsRepository.chargedExceptions(company, PERIOD)).map((x) => [x.currency, x.day, x.amount]).sort()).toEqual([["CZK", "2026-11-25", 500], ["EUR", "2026-11-25", 10]]);
  });
});
