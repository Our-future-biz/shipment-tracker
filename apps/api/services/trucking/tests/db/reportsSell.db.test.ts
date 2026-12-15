import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { reportsRepository, type ReportScope } from "../../repositories/reports.repository";
import { truckingConsignmentTable, type NewTruckingConsignmentRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable } from "../../schemas/avizace.schema";
import { DEFAULT_SETTINGS } from "../../lib/settingsRules";

// The sell the Reports count per delivered booking (mock-test run of system-28): an exception charged to a Road
// customer is part of it (TRC-2870, TRC-2872), EUR at the delivery day's rate; an internal consignment's customer
// price is never sold, so the 13-week trend leaves it out as the Margin card does (TRC-2448).
// Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/reportsSell.db.test.ts).

let seq = 970_000;
const PERIOD = { from: "2026-11-02", to: "2026-11-29" };
const scope = (companyId: string, eurRates?: Record<string, number>): ReportScope => ({
  companyId,
  period: PERIOD,
  factors: DEFAULT_SETTINGS.factors,
  floor: DEFAULT_SETTINGS.marginFloor,
  ...(eurRates ? { eurRates } : {}),
});
const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2096${String(++seq).padStart(6, "0")}`,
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

const charge = (companyId: string, consignmentId: string, amount: number, currency: "CZK" | "EUR" = "CZK") =>
  db.insert(truckingExceptionTable).values({ companyId, consignmentId, kind: "SHORTAGE", decision: "CHARGE_CUSTOMER", amount, currency });

const trend = async (s: ReportScope) => (await reportsRepository.weeklyTrend(s)).find((w) => w.week === "2026-11-23")!;

describe("the Reports' sell of a delivered booking", () => {
  it("adds the exceptions charged to a Road customer to its sell and margin, EUR at the delivery day's rate; the department's sell stays without them", async () => {
    const company = randomUUID();
    const road = await consignment(company, { sellCzk: 12_000, estBuyCzk: 9_000 });
    await charge(company, road.id, 800);
    await charge(company, road.id, 40, "EUR");
    // Without a rate the EUR charge is left out, never counted as 0 CZK or at another day's rate.
    expect(await trend(scope(company))).toMatchObject({ sellCzk: 12_800, costCzk: 9_000 });
    expect(await trend(scope(company, { "2026-11-24": 25 }))).toMatchObject({ sellCzk: 13_800, costCzk: 9_000 });
    const [customer] = (await reportsRepository.marginGroups(scope(company, { "2026-11-24": 25 }))).filter((g) => g.dim === "customer");
    expect(customer).toMatchObject({ sellCzk: 13_800, buyCzk: 9_000 });
    // The department result adds the charged exceptions apart (chargedExceptions): its sell is the booking's.
    const [g] = await reportsRepository.deliveredGroups(scope(company, { "2026-11-24": 25 }));
    expect(g).toMatchObject({ sellCzk: 12_000, marginSellCzk: 13_800 });
  });

  it("leaves an internal consignment's customer price and its exceptions out of the trend", async () => {
    const company = randomUUID();
    const internal = await consignment(company, { sellCzk: 10_000, estBuyCzk: 7_000, internal: true, department: "Ocean Department" });
    await charge(company, internal.id, 500);
    expect(await trend(scope(company))).toMatchObject({ delivered: 1, sellCzk: 0, costCzk: 0, margined: 0 });
    await consignment(company, { sellCzk: 12_000, estBuyCzk: 9_000 });
    expect(await trend(scope(company))).toMatchObject({ delivered: 2, sellCzk: 12_000, costCzk: 9_000, margined: 1 });
  });
});
