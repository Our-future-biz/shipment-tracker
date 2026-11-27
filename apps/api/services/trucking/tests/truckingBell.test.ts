import { describe, expect, it } from "vitest";
import { bellLines, sellListLines, sellListsEnding, type BellTrip } from "../lib/truckingBell";
import { roadDay } from "../../../lib/roadWork";

const SENDER = "00000000-0000-0000-0000-0000000000a1";
const OTHER = "00000000-0000-0000-0000-0000000000b2";
const sent = new Date("2026-10-15T07:00:00Z");
const trip = (over: Partial<BellTrip> = {}): BellTrip => ({
  id: "t1",
  ref: "LCZ2026000001",
  haulierName: "Bravo Trans",
  plannedPickupDate: "2026-10-19",
  status: "ORDERED",
  orderSentAt: sent,
  orderSentByUserId: SENDER,
  rejectedAt: null,
  rejectReason: null,
  confirmedAt: null,
  cancelledAt: null,
  ...over,
});
// Friday 16.10.2026 in Prague
const at = (utc: string) => roadDay(new Date(utc));
const sender = { userId: SENDER, manager: false };

describe("the Trucking bell (Owl Council 3, M7)", () => {
  it("rings on a rejection at once, for the sender and the managers, not for another user", () => {
    const rejected = trip({ rejectedAt: new Date("2026-10-16T08:00:00Z"), rejectReason: "No truck free" });
    const [line] = bellLines([rejected], at("2026-10-16T08:30:00Z"), sender, new Set());
    expect(line).toMatchObject({ id: "t1:REJECTED", kind: "REJECTED", urgent: true, read: false });
    expect(line!.text).toBe("Bravo Trans rejected LCZ2026000001: “No truck free” — swap the haulier (pick-up Mon 19.10.)");
    expect(bellLines([rejected], at("2026-10-16T08:30:00Z"), { userId: OTHER, manager: true }, new Set())).toHaveLength(1);
    expect(bellLines([rejected], at("2026-10-16T08:30:00Z"), { userId: OTHER, manager: false }, new Set())).toEqual([]);
  });

  it("rings for an order not confirmed by 14:00 the working day before - Friday for Monday", () => {
    expect(bellLines([trip()], at("2026-10-16T11:30:00Z"), sender, new Set())).toEqual([]);
    const [line] = bellLines([trip()], at("2026-10-16T12:00:00Z"), sender, new Set());
    expect(line).toMatchObject({ kind: "NOT_CONFIRMED", urgent: false, text: "LCZ2026000001 not confirmed by Bravo Trans — pick-up Mon 19.10." });
    // On the day, and after it, at once and urgent.
    expect(bellLines([trip({ plannedPickupDate: "2026-10-16" })], at("2026-10-16T05:00:00Z"), sender, new Set())[0]).toMatchObject({ urgent: true, text: "LCZ2026000001 not confirmed by Bravo Trans — pick-up today" });
    expect(bellLines([trip({ plannedPickupDate: "2026-10-15" })], at("2026-10-16T05:00:00Z"), sender, new Set())[0]!.text).toMatch(/pick-up Thu 15.10. passed/);
  });

  it("says nothing once confirmed or cancelled, and keeps a line read once read", () => {
    const day = at("2026-10-16T12:00:00Z");
    expect(bellLines([trip({ confirmedAt: sent })], day, sender, new Set())).toEqual([]);
    expect(bellLines([trip({ cancelledAt: sent })], day, sender, new Set())).toEqual([]);
    expect(bellLines([trip()], day, sender, new Set(["t1:NOT_CONFIRMED"]))[0]!.read).toBe(true);
  });

  it("puts the urgent lines first, then by pick-up day", () => {
    const lines = bellLines(
      [trip({ id: "a", ref: "LCZ2026000002" }), trip({ id: "b", ref: "LCZ2026000003", plannedPickupDate: "2026-10-16" }), trip({ id: "c", rejectedAt: sent, plannedPickupDate: "2026-10-19" })],
      at("2026-10-16T12:00:00Z"),
      sender,
      new Set(),
    );
    expect(lines.map((l) => l.tripId)).toEqual(["b", "c", "a"]);
  });
});

describe("a customer's contract list about to end (Owl Council 3, S8)", () => {
  const tariffs = [
    { id: "t1", name: "Alfa 2026", side: "SELL", ownerCustomerId: "c1" },
    { id: "t2", name: "Beta 2026", side: "SELL", ownerCustomerId: "c2" },
    { id: "t3", name: "Gama 2026", side: "SELL", ownerCustomerId: "c3" },
    { id: "std", name: "Standard", side: "SELL", ownerCustomerId: null },
    { id: "h1", name: "Bravo buy", side: "BUY", ownerCustomerId: "h" },
  ];
  const versions = [
    { tariffId: "t1", validFrom: "2026-01-01", validTo: "2026-12-15" },
    { tariffId: "t2", validFrom: "2026-01-01", validTo: "2026-12-15" },
    { tariffId: "t2", validFrom: "2026-12-16", validTo: null },
    { tariffId: "t3", validFrom: "2026-01-01", validTo: "2027-03-31" },
    { tariffId: "std", validFrom: "2026-01-01", validTo: "2026-12-01" },
    { tariffId: "h1", validFrom: "2026-01-01", validTo: "2026-12-01" },
  ];

  it("finds a customer's list ending within 30 days with no next version", () => {
    expect(sellListsEnding(tariffs, versions, "2026-11-27")).toEqual([{ tariffId: "t1", name: "Alfa 2026", customerId: "c1", endsOn: "2026-12-15", daysLeft: 18 }]);
    expect(sellListsEnding(tariffs, versions, "2026-11-01")).toEqual([]);
  });

  it("is a line for the customer's sales owner and the managers, opening the tariff", () => {
    const ending = [{ tariffId: "t1", name: "Alfa 2026", customerId: "c1", customerName: "Alfa a.s.", salesOwnerUserId: "u-sales", endsOn: "2026-12-15", daysLeft: 5 }];
    const now = new Date("2026-12-10T08:00:00Z");
    const mine = sellListLines(ending, { userId: "u-sales", manager: false }, new Set(), now);
    expect(mine).toEqual([
      expect.objectContaining({
        id: "t1:SELL_LIST_ENDING",
        kind: "SELL_LIST_ENDING",
        href: "/trucking/tariffs/t1",
        urgent: true,
        read: false,
        text: "Alfa a.s.'s contract list Alfa 2026 ends on 15. 12. 2026 (in 5 days) with no next version: agree its new prices, or the customer is priced at Standard",
      }),
    ]);
    expect(sellListLines(ending, { userId: "u-other", manager: false }, new Set(), now)).toEqual([]);
    expect(sellListLines(ending, { userId: "u-boss", manager: true }, new Set(["t1:SELL_LIST_ENDING"]), now)[0]!.read).toBe(true);
  });
});
