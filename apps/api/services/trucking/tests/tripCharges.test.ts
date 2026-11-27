import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { chargedPrice, chargesText, invoiceableCancelled, returnStop, type TripCharges } from "../lib/tripCharges";
import { cleanCharges } from "../lib/tripChargeRules";
import { buyCosts, customerChargeCosts } from "../lib/truckingLinks";
import type { PriceSnapshot, Stop } from "../interfaces/interfaces";

// A truck that did not run as booked (Owl Council 3, R7 · H6).

const buy: PriceSnapshot = {
  source: "TARIFF",
  tariffId: "t",
  tariffVersionId: "v",
  versionNo: 1,
  tariffName: "Bravo",
  serviceLevel: "D1",
  currency: "EUR",
  total: 400,
  totalCzk: 10_000,
  lines: [{ code: "BASE", label: "Freight", qty: 1, unit: "trip", unitPrice: 400, amount: 400 }],
  ratedAt: "2026-11-20T08:00:00Z",
  overrideReason: null,
};

const charges = (over: Partial<TripCharges> = {}): TripCharges => ({
  kind: "CANCELLED",
  haulier: { amount: 150, currency: "EUR", amountCzk: 3_750 },
  customer: { amount: 200, currency: "EUR", amountCzk: 5_000 },
  reason: "Called off at 18:00 the day before",
  by: "Jana",
  at: "2026-11-27T10:00:00Z",
  consignmentId: "c1",
  consignmentRef: "TCZ2026000016",
  ...over,
});

const trip = { id: "trip1", ref: "LCZ2026000001", haulierCustomerId: "h1", haulierName: "Bravo", kind: "FTL" };

describe("what the haulier is paid", () => {
  it("a cancelled trip: its cancellation charge alone, or nothing", () => {
    const cancelledAt = new Date();
    expect(chargedPrice({ buy, cancelledAt, charges: null })).toBeNull();
    expect(chargedPrice({ buy, cancelledAt, charges: charges({ haulier: null }) })).toBeNull();
    expect(chargedPrice({ buy, cancelledAt, charges: charges() })).toMatchObject({
      source: "MANUAL",
      currency: "EUR",
      total: 150,
      totalCzk: 3_750,
      lines: [{ label: "Cancellation charge", amount: 150 }],
    });
    expect(invoiceableCancelled({ ...trip, cancelledAt, charges: charges() })).toBe(true);
    expect(invoiceableCancelled({ ...trip, cancelledAt, charges: charges({ haulier: null }) })).toBe(false);
    expect(invoiceableCancelled({ ...trip, cancelledAt: null, charges: charges() })).toBe(false);
  });

  it("a return: the price with the return line added; a trip that ran as booked: its price", () => {
    expect(chargedPrice({ buy, cancelledAt: null, charges: null })).toBe(buy);
    const returned = chargedPrice({ buy, cancelledAt: null, charges: charges({ kind: "RETURNED", haulier: { amount: 80, currency: "EUR", amountCzk: 2_000 } }) })!;
    expect(returned).toMatchObject({ total: 480, totalCzk: 12_000 });
    expect(returned.lines.map((l) => l.label)).toEqual(["Freight", "Return to sender"]);
  });

  it("the job's buying rows follow it", () => {
    expect(buyCosts({ ...trip, buy, cancelledAt: new Date(), charges: charges() }).buying).toEqual([
      expect.objectContaining({ description: "LCZ2026000001 · Cancellation charge", amount: 150, currency: "EUR", vendor: "Bravo" }),
    ]);
    expect(buyCosts({ ...trip, buy, cancelledAt: new Date(), charges: null }).buying).toEqual([]);
  });
});

describe("what the customer is charged", () => {
  it("one selling line on the job, removed when there is none", () => {
    expect(customerChargeCosts("trip1", "LCZ2026000001", charges())).toMatchObject({
      sourceRef: "trucking:trip-charges:trip1",
      buying: [],
      selling: [{ description: "TCZ2026000016 · Cancellation charge (LCZ2026000001)", amount: 200, currency: "EUR" }],
    });
    expect(customerChargeCosts("trip1", "LCZ2026000001", charges({ customer: null })).selling).toEqual([]);
    expect(chargesText(charges())).toBe("haulier 150 EUR, customer 200 EUR");
    expect(chargesText(charges({ haulier: null, customer: null }))).toBe("no charges");
  });
});

describe("what a manager types", () => {
  const ctx = { kind: "CANCELLED" as const, buyCurrency: "EUR" as const, internal: false };
  it("takes amounts above 0 with 2 decimals, CZK or EUR, and a reason", () => {
    expect(cleanCharges({ haulier: { amount: 150.5, currency: "EUR" }, customer: null, reason: "Late cancel" }, ctx)).toEqual({ haulier: { amount: 150.5, currency: "EUR" }, customer: null, reason: "Late cancel" });
    expect(() => cleanCharges({ haulier: { amount: 0, currency: "EUR" }, reason: "Late cancel" }, ctx)).toThrow(/above 0/);
    expect(() => cleanCharges({ haulier: { amount: 1.234, currency: "EUR" }, reason: "Late cancel" }, ctx)).toThrow(/2 decimals/);
    expect(() => cleanCharges({ customer: { amount: 10, currency: "USD" }, reason: "Late cancel" }, ctx)).toThrow(/CZK or EUR/);
    expect(() => cleanCharges({ haulier: { amount: 10, currency: "EUR" }, reason: "" }, ctx)).toThrow(/reason/);
  });

  it("a return's haulier charge in the trip's currency; nothing for the customer of a job billed internally", () => {
    expect(() => cleanCharges({ haulier: { amount: 10, currency: "CZK" }, reason: "Refused" }, { ...ctx, kind: "RETURNED" })).toThrow("The haulier's return charge is added to its price: give it in EUR");
    expect(() => cleanCharges({ customer: { amount: 10, currency: "CZK" }, reason: "Refused" }, { ...ctx, internal: true })).toThrow(/billed internally/);
  });
});

describe("the way back", () => {
  it("the pick-up place becomes the delivery, without window or delivery notice", () => {
    const stop = (kind: "PICKUP" | "DELIVERY", city: string): Stop =>
      ({ id: kind, kind, siteId: null, name: city, street: "", postcode: "", city, country: "CZ", windowFrom: "2026-11-30T08:00", windowTo: "2026-11-30T10:00", contactName: "Jan", contactPhone: "1", avizaceRequired: true, reference: "R1", notes: "", actualArrival: null, actualDeparture: null }) as Stop;
    expect(returnStop(stop("PICKUP", "Praha"), stop("DELIVERY", "Brno"))).toMatchObject({ id: "DELIVERY", kind: "DELIVERY", city: "Praha", windowFrom: null, avizaceRequired: false, notes: "Return to sender", contactName: "Jan" });
  });
});
