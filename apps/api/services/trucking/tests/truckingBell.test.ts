import { describe, expect, it } from "vitest";
import { bellLines, sellListLines, listsEnding, type BellTrip, type ListEnding } from "../lib/truckingBell";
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
    expect(line).toMatchObject({ kind: "NOT_CONFIRMED", urgent: true, text: "LCZ2026000001 not confirmed by Bravo Trans — pick-up Mon 19.10." });
    // On the day, and after it, at once and urgent.
    expect(bellLines([trip({ plannedPickupDate: "2026-10-16" })], at("2026-10-16T05:00:00Z"), sender, new Set())[0]).toMatchObject({ urgent: true, text: "LCZ2026000001 not confirmed by Bravo Trans — pick-up today" });
    expect(bellLines([trip({ plannedPickupDate: "2026-10-15" })], at("2026-10-16T05:00:00Z"), sender, new Set())[0]!.text).toMatch(/pick-up Thu 15.10. passed/);
  });

  it("rings for an Express order not confirmed from 12:00 the working day before, by the rule the Cockpit marks it URGENT by", () => {
    const express = trip({ express: true });
    expect(bellLines([express], at("2026-10-16T09:30:00Z"), sender, new Set())).toEqual([]);
    expect(bellLines([express], at("2026-10-16T10:00:00Z"), sender, new Set())[0]).toMatchObject({ kind: "NOT_CONFIRMED", urgent: true, text: "LCZ2026000001 not confirmed by Bravo Trans — pick-up Mon 19.10." });
    // Any other order waits for 14:00.
    expect(bellLines([trip()], at("2026-10-16T10:00:00Z"), sender, new Set())).toEqual([]);
  });

  it("says nothing once confirmed or cancelled, and keeps a line read while nothing new happened", () => {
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
    { id: "v1", tariffId: "t1", validFrom: "2026-01-01", validTo: "2026-12-15" },
    { id: "v2", tariffId: "t2", validFrom: "2026-01-01", validTo: "2026-12-15" },
    { id: "v3", tariffId: "t2", validFrom: "2026-12-16", validTo: null },
    { id: "v4", tariffId: "t3", validFrom: "2026-01-01", validTo: "2027-03-31" },
    { id: "v5", tariffId: "std", validFrom: "2026-01-01", validTo: "2026-12-01" },
    { id: "v6", tariffId: "h1", validFrom: "2026-01-01", validTo: "2026-12-01" },
  ];
  const alfa = { tariffId: "t1", versionId: "v1", name: "Alfa 2026", customerId: "c1", endsOn: "2026-12-15", daysLeft: 18, nextFrom: null };

  it("finds a customer's list ending within 30 days with no next version", () => {
    expect(listsEnding(tariffs, versions, "2026-11-27")).toEqual([alfa]);
    expect(listsEnding(tariffs, versions, "2026-11-01")).toEqual([]);
  });

  it("is a line for the customer's sales owner and the managers, opening the tariff", () => {
    const ending = [{ ...alfa, customerName: "Alfa a.s.", salesOwnerUserId: "u-sales", daysLeft: 5 }];
    const mine = sellListLines(ending, { userId: "u-sales", manager: false }, new Set());
    expect(mine).toEqual([
      expect.objectContaining({
        // Keyed by the version that ends (Test Council S12-06); it pinned "t1:SELL_LIST_ENDING", one key per list for good.
        id: "v1:SELL_LIST_ENDING",
        kind: "SELL_LIST_ENDING",
        href: "/trucking/tariffs/t1",
        urgent: true,
        read: false,
        text: "Alfa a.s.'s contract list Alfa 2026 ends on 15. 12. 2026 (in 5 days) with no next version: agree its new prices, or the customer is priced at Standard",
        // The day it ends, the same on every refresh (S12-07)
        at: "2026-12-15T00:00:00.000Z",
      }),
    ]);
    expect(sellListLines(ending, { userId: "u-other", manager: false }, new Set())).toEqual([]);
    expect(sellListLines(ending, { userId: "u-boss", manager: true }, new Set(["v1:SELL_LIST_ENDING"]))[0]!.read).toBe(true);
  });

  it("warns again at the next ending of the same list: the line read last time does not hide it (Test Council S12-06)", () => {
    const boss = { userId: "u-boss", manager: true };
    const named = (e: ListEnding[]) => e.map((x) => ({ ...x, customerName: "Alfa a.s.", salesOwnerUserId: null }));
    // 2 Dec: the first ending is read.
    const first = sellListLines(named(listsEnding(tariffs, versions, "2026-12-02")), boss, new Set());
    expect(first.map((l) => [l.id, l.read])).toEqual([["v1:SELL_LIST_ENDING", false]]);
    const seen = new Set(first.map((l) => l.id));
    // A new version for the first quarter of 2027 follows the day after: no line.
    const renewed = [...versions, { id: "v7", tariffId: "t1", validFrom: "2026-12-16", validTo: "2027-03-31" }];
    expect(listsEnding(tariffs, renewed, "2026-12-02").map((e) => e.tariffId)).toEqual([]);
    // 25 Mar 2027: the same list ends again - a new, unread, urgent line.
    const second = sellListLines(named(listsEnding(tariffs, renewed, "2027-03-25").filter((e) => e.tariffId === "t1")), boss, seen);
    expect(second.map((l) => [l.id, l.read, l.urgent])).toEqual([["v7:SELL_LIST_ENDING", false, true]]);
  });

  it("warns of days left uncovered before the next version, and keeps a line whose customer could not be read (Test Council S12-08)", () => {
    const gap = [...versions, { id: "v8", tariffId: "t1", validFrom: "2027-01-15", validTo: null }];
    const ending = listsEnding(tariffs, gap, "2026-12-10");
    expect(ending).toEqual([{ ...alfa, daysLeft: 5, nextFrom: "2027-01-15" }]);
    const boss = { userId: "u-boss", manager: true };
    expect(sellListLines([{ ...ending[0]!, customerName: "Alfa a.s.", salesOwnerUserId: "u-sales" }], boss, new Set())[0]!.text).toBe(
      "Alfa a.s.'s contract list Alfa 2026 ends on 15. 12. 2026 (in 5 days) and its next version starts only on 15. 1. 2027: bring that start forward, or the customer is priced at Standard in between",
    );
    // The Customer Database did not give the customer: the managers still see the list, nobody is taken for its sales owner.
    const unknown = [{ ...alfa, customerName: "", salesOwnerUserId: null }];
    expect(sellListLines(unknown, boss, new Set())[0]!.text).toMatch(/^The contract list Alfa 2026 ends on 15\. 12\. 2026/);
    expect(sellListLines(unknown, { userId: "u-sales", manager: false }, new Set())).toEqual([]);
  });
});

// Test Council S8-05: a line read once never rang again - not when the pick-up day came and the line
// turned urgent, not when the haulier rejected the order a second time.
describe("a bell line read before a new event rings again", () => {
  const seenAt = (id: string, when: string) => new Map([[id, new Date(when)]]);

  it("a not-confirmed line read the day before is unread again on the pick-up day", () => {
    const monday = trip();
    // Read on Friday afternoon; still read on Sunday.
    const read = seenAt("t1:NOT_CONFIRMED", "2026-10-16T12:30:00Z");
    expect(bellLines([monday], at("2026-10-16T13:00:00Z"), sender, read)[0]).toMatchObject({ read: true });
    expect(bellLines([monday], { ...at("2026-10-18T13:00:00Z"), workingDay: false }, sender, read)[0]).toMatchObject({ read: true });
    // Monday 07:00 Prague: the day has come, and it rings again.
    expect(bellLines([monday], at("2026-10-19T05:00:00Z"), sender, read)[0]).toMatchObject({ urgent: true, read: false });
    // Read on the day itself, it stays read.
    expect(bellLines([monday], at("2026-10-19T08:00:00Z"), sender, seenAt("t1:NOT_CONFIRMED", "2026-10-19T05:10:00Z"))[0]).toMatchObject({ urgent: true, read: true });
  });

  it("a second rejection after the order was sent again is a new line to read", () => {
    const first = trip({ rejectedAt: new Date("2026-10-15T09:00:00Z"), rejectReason: "No truck free" });
    const read = seenAt("t1:REJECTED", "2026-10-15T09:30:00Z");
    expect(bellLines([first], at("2026-10-15T10:00:00Z"), sender, read)[0]!.read).toBe(true);
    const second = trip({ orderSentAt: new Date("2026-10-15T11:00:00Z"), rejectedAt: new Date("2026-10-16T07:00:00Z"), rejectReason: "Driver ill" });
    expect(bellLines([second], at("2026-10-16T08:00:00Z"), sender, read)[0]).toMatchObject({ kind: "REJECTED", read: false });
  });

  it("an order sent again after it was read as not confirmed is chased anew", () => {
    const read = seenAt("t1:NOT_CONFIRMED", "2026-10-16T12:30:00Z");
    const resent = trip({ orderSentAt: new Date("2026-10-16T13:00:00Z") });
    expect(bellLines([resent], at("2026-10-16T13:30:00Z"), sender, read)[0]).toMatchObject({ read: false });
  });
});

// Review 4, C minor 4: the same line twice in one "read" request answered a raw database error.
describe("bell lines marked as seen", () => {
  it("are sent to the database once each, whatever the letter case of the id", async () => {
    const { bellLinesOnce } = await import("../lib/truckingBell");
    const id = "7B0E4D53-08A5-4E5E-9A0B-0E2F6A1F1C01";
    expect(
      bellLinesOnce([
        { tripId: id, kind: "REJECTED" },
        { tripId: id.toLowerCase(), kind: "REJECTED" },
        { tripId: id, kind: "NOT_CONFIRMED" },
        { tripId: id, kind: "REJECTED" },
      ]),
    ).toEqual([
      { tripId: id.toLowerCase(), kind: "REJECTED" },
      { tripId: id.toLowerCase(), kind: "NOT_CONFIRMED" },
    ]);
    expect(bellLinesOnce([])).toEqual([]);
  });
});
