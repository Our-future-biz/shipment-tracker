import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { cleanStopTimes, waitingOver } from "../lib/stopTimes";
import { chargedPrice } from "../lib/tripCharges";
import { buyCosts, chargeCodeOf, rechargeCosts } from "../lib/truckingLinks";
import { cleanDifference, linesAbove } from "../lib/differenceDecision";
import type { PriceSnapshot } from "../interfaces/interfaces";

// Waiting and other extras paid to the haulier (Owl Council 3, R8), and who carries an invoice above
// the expected cost, with the charge codes (F8).

const buy: PriceSnapshot = {
  source: "TARIFF",
  tariffId: "t",
  tariffVersionId: "v",
  versionNo: 1,
  tariffName: "Bravo",
  serviceLevel: "D1",
  currency: "CZK",
  total: 10_000,
  totalCzk: 10_000,
  lines: [
    { code: "FREIGHT", label: "Freight Praha → Brno", qty: 1, unit: "trip", unitPrice: 9_000, amount: 9_000 },
    { code: "FUEL", label: "Fuel surcharge 10 %", qty: 9_000, unit: "base", unitPrice: 0.1, amount: 900 },
    { code: "TOLL", label: "Toll", qty: 1, unit: "trip", unitPrice: 100, amount: 100 },
  ],
  ratedAt: "2026-11-20T08:00:00Z",
  overrideReason: null,
};

describe("stop times and waiting over the free time", () => {
  const now = new Date("2026-11-27T12:00:00Z");
  it("keeps the departure after the arrival and neither in the future", () => {
    expect(cleanStopTimes("2026-11-27T08:00:00Z", "2026-11-27T10:15:00Z", now)).toEqual({ arrival: "2026-11-27T08:00:00.000Z", departure: "2026-11-27T10:15:00.000Z" });
    expect(cleanStopTimes(null, null, now)).toEqual({ arrival: null, departure: null });
    expect(() => cleanStopTimes(null, "2026-11-27T10:00:00Z", now)).toThrow("Give when the truck arrived before when it left");
    expect(() => cleanStopTimes("2026-11-27T10:00:00Z", "2026-11-27T09:00:00Z", now)).toThrow("The truck cannot leave before it arrived");
    expect(() => cleanStopTimes("2026-11-27T14:00:00Z", null, now)).toThrow("Arrived cannot be in the future");
    expect(() => cleanStopTimes("yesterday", null, now)).toThrow(/a date and time/);
  });

  it("works out the minutes over the free time", () => {
    expect(waitingOver({ actualArrival: "2026-11-27T08:00:00Z", actualDeparture: "2026-11-27T10:15:00Z" }, 120)).toEqual({ minutes: 135, over: 15 });
    expect(waitingOver({ actualArrival: "2026-11-27T08:00:00Z", actualDeparture: "2026-11-27T09:00:00Z" }, 120)).toEqual({ minutes: 60, over: 0 });
    expect(waitingOver({ actualArrival: "2026-11-27T08:00:00Z", actualDeparture: null }, 120)).toBeNull();
  });
});

describe("extras paid to the haulier", () => {
  it("are added to the trip's price, its job buying rows and what its invoice is matched against", () => {
    const extras = [{ exceptionId: "e1", code: "WAITING_TIME" as const, label: "Waiting time 95 min", amount: 400, currency: "CZK" as const, by: "Jana", at: "2026-11-27T10:00:00Z" }];
    expect(chargedPrice({ buy, cancelledAt: null, charges: null, extras })).toMatchObject({ total: 10_400, totalCzk: 10_400 });
    expect(chargedPrice({ buy, cancelledAt: new Date(), charges: null, extras })).toBeNull();
    const rows = buyCosts({ id: "t1", ref: "LCZ2026000001", buy, haulierCustomerId: "h", haulierName: "Bravo", extras }).buying;
    expect(rows.map((r) => [r.chargeCode, r.amount])).toEqual([
      ["road_freight", 9_000],
      ["road_fuel", 900],
      ["road_toll", 100],
      ["waiting_time", 400],
    ]);
  });

  it("price lines go under their own charge code, the rest is road freight", () => {
    expect(["FUEL", "TOLL", "ADR", "WAITING_TIME", "REDELIVERY", "FREIGHT", "DISCOUNT"].map(chargeCodeOf)).toEqual([
      "road_fuel",
      "road_toll",
      "road_dangerous_goods",
      "waiting_time",
      "redelivery",
      "road_freight",
      "road_freight",
    ]);
  });
});

describe("an invoice above the expected cost", () => {
  it("finds the lines above, cent noise ignored", () => {
    const lines = [
      { id: "a", invoiced: 10_200, expected: 10_000 },
      { id: "b", invoiced: 5_000, expected: 5_000.004 },
      { id: "c", invoiced: 900, expected: 1_000 },
    ];
    expect(linesAbove(lines)).toEqual([{ line: lines[0], above: 200 }]);
  });

  it("asks recharge, claim or absorb when something is above, a recharge with its code", () => {
    expect(cleanDifference(undefined, 0)).toBeNull();
    expect(() => cleanDifference(undefined, 200)).toThrow(/recharged to the customer, claimed back from the haulier or absorbed/);
    expect(() => cleanDifference({ action: "RECHARGE" }, 200)).toThrow("Choose the charge code the customer is recharged under");
    expect(() => cleanDifference({ action: "RECHARGE", chargeCode: "ocean_freight" }, 200)).toThrow(/charge code/);
    expect(cleanDifference({ action: "RECHARGE", chargeCode: "road_toll" }, 200)).toEqual({ action: "RECHARGE", chargeCode: "road_toll" });
    expect(cleanDifference({ action: "CLAIM", chargeCode: "road_toll" }, 200)).toEqual({ action: "CLAIM", chargeCode: null });
  });

  it("a recharge is one selling line on the job", () => {
    expect(rechargeCosts("line1", "TCZ2026000016", "LCZ2026000001", "FV 101", 200, "CZK", "road_toll")).toMatchObject({
      sourceRef: "trucking:recharge:line1",
      buying: [],
      selling: [{ chargeCode: "road_toll", description: "TCZ2026000016 · Extra haulier charge (FV 101, LCZ2026000001)", amount: 200, currency: "CZK" }],
    });
  });
});

// Test Council S7-16, S11-08: a CZK line against an EUR price is matched within 1 CZK of rounding - it is not "above".
describe("a converted line's rounding", () => {
  it("is left out of the lines somebody must recharge, claim or absorb", () => {
    const lines = [
      { id: "a", invoiced: 25_000.4, expected: 25_000, rate: 25 },
      { id: "b", invoiced: 25_003, expected: 25_000, rate: 25 },
      { id: "c", invoiced: 10_000.4, expected: 10_000, rate: null },
    ];
    expect(linesAbove(lines)).toEqual([
      { line: lines[1], above: 3 },
      { line: lines[2], above: 0.4 },
    ]);
  });
});
