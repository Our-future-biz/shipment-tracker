import { describe, expect, it } from "vitest";
import { OWN_COVER, coverRefusal, ownCoverRefusal, tripCover } from "../lib/cover";

// A truck's goods against its haulier's approved cargo cover (Owl Council 3, C4 · M5 · H9, D25).
describe("the haulier's cargo cover", () => {
  const limit = { amount: 3_000_000, currency: "CZK" as const };

  it("holds goods worth more than the cover, with what to do", () => {
    const c = tripCover([{ amount: 8_000_000, currency: "CZK" }], limit, null, null);
    expect(c).toMatchObject({ goodsCzk: 8_000_000, limitCzk: 3_000_000, over: true, missing: 0 });
    expect(coverRefusal(c, "Bravo")).toBe(
      "The goods (8,000,000 CZK) are worth more than Bravo's cargo cover (3,000,000 CZK): choose a haulier with enough cover, or a manager releases the order with a reason",
    );
    expect(coverRefusal(tripCover([{ amount: 2_000_000, currency: "CZK" }], limit, null, null), "Bravo")).toBeNull();
  });

  it("adds the loads of a truck, EUR at the ČNB rate, and a EUR cover too", () => {
    const c = tripCover([{ amount: 1_000_000, currency: "CZK" }, { amount: 50_000, currency: "EUR" }, { amount: null, currency: "CZK" }], { amount: 100_000, currency: "EUR" }, 25, null);
    expect(c).toMatchObject({ goodsCzk: 2_250_000, limitCzk: 2_500_000, missing: 1, over: false });
  });

  it("without a ČNB rate it cannot compare, and says so", () => {
    const c = tripCover([{ amount: 50_000, currency: "EUR" }], limit, null, null);
    expect(c.unknown).toBe(true);
    expect(coverRefusal(c, "Bravo")).toMatch(/No ČNB rate/);
  });

  it("checks nothing when no goods value is given (it says how many loads lack one)", () => {
    const c = tripCover([{ amount: null, currency: "CZK" }], limit, null, null);
    expect(c).toMatchObject({ goodsCzk: 0, missing: 1, over: false });
    expect(coverRefusal(c, "Bravo")).toBeNull();
  });

  it("a manager's release covers those goods or less; more goods need a new one", () => {
    const release = { at: "2026-11-27T10:00:00Z", by: "Jana", byUserId: null, reason: "Extra cover bought", goodsCzk: 8_000_000, limitCzk: 3_000_000 };
    expect(coverRefusal(tripCover([{ amount: 8_000_000, currency: "CZK" }], limit, null, release), "Bravo")).toBeNull();
    expect(coverRefusal(tripCover([{ amount: 9_000_000, currency: "CZK" }], limit, null, release), "Bravo")).toMatch(/worth more than/);
  });
});

// Test Council S10-05 / S10-06.
describe("the cover on the pick-up day, and without a rate", () => {
  const limit = { amount: 3_000_000, currency: "CZK" as const };

  it("an insurance that ends before the pick-up is no cover: goods with a value are held, and the refusal says why", () => {
    const c = tripCover([{ amount: 2_000_000, currency: "CZK" }], limit, null, null, "2026-11-30");
    expect(c).toMatchObject({ goodsCzk: 2_000_000, limitCzk: 0, over: true, insuranceEnds: "2026-11-30" });
    expect(coverRefusal(c, "Bravo")).toBe(
      "Bravo's cargo insurance ends on 2026-11-30, before the pick-up: the goods (2,000,000 CZK) would travel without cover — choose a haulier insured on the day, or a manager releases the order with a reason",
    );
    // A manager's release still lets it go, as for any load above the cover.
    const release = { at: "2026-11-27T10:00:00Z", by: "Jana", byUserId: null, reason: "Renewal confirmed by the insurer", goodsCzk: 2_000_000, limitCzk: 0 };
    expect(coverRefusal(tripCover([{ amount: 2_000_000, currency: "CZK" }], limit, null, release, "2026-11-30"), "Bravo")).toBeNull();
    // An insurance that runs on the day changes nothing; no goods value, nothing to hold.
    expect(tripCover([{ amount: 2_000_000, currency: "CZK" }], limit, null, null, null)).toMatchObject({ over: false, limitCzk: 3_000_000 });
    expect(coverRefusal(tripCover([{ amount: null, currency: "CZK" }], limit, null, null, "2026-11-30"), "Bravo")).toBeNull();
  });

  it("a release given against a cover does not outlive it: the insurance ending before the pick-up, or a lower limit, holds the order again", () => {
    // Released for goods of 4M CZK above a cover of 3M CZK (the haulier bought extra cover for the load).
    const release = { at: "2026-11-27T10:00:00Z", by: "Jana", byUserId: null, reason: "Extra cover bought for this load", goodsCzk: 4_000_000, limitCzk: 3_000_000 };
    const goods = [{ amount: 4_000_000, currency: "CZK" as const }];
    expect(coverRefusal(tripCover(goods, limit, null, release), "Bravo")).toBeNull();
    // The insurance then ends before the pick-up: a cover of nothing, never the one released against.
    const ended = tripCover(goods, limit, null, release, "2026-11-30");
    expect(ended).toMatchObject({ limitCzk: 0, released: null });
    expect(coverRefusal(ended, "Bravo")).toMatch(/insurance ends on 2026-11-30/);
    // A lower limit typed since: held again. A higher one: the release still stands.
    expect(coverRefusal(tripCover(goods, { amount: 2_000_000, currency: "CZK" }, null, release), "Bravo")).toMatch(/worth more than/);
    expect(coverRefusal(tripCover(goods, { amount: 3_500_000, currency: "CZK" }, null, release), "Bravo")).toBeNull();
    // A EUR cover's CZK value moves with the ČNB rate: a day's move keeps the release, a cover cut does not.
    const eur = { amount: 120_000, currency: "EUR" as const };
    const eurRelease = { ...release, limitCzk: 3_000_000 };
    expect(tripCover(goods, eur, 24.9, eurRelease).released).toEqual(eurRelease);
    expect(tripCover(goods, { amount: 60_000, currency: "EUR" }, 25, eurRelease).released).toBeNull();
  });

  it("without a ČNB rate it promises no release a manager cannot give", () => {
    const text = coverRefusal(tripCover([{ amount: 50_000, currency: "EUR" }], limit, null, null), "Bravo");
    expect(text).toBe("No ČNB rate to compare the goods value with Bravo's cargo cover: try again later");
  });
});

// Owl Council 4, K19: the release is another manager's than who booked the goods or planned the trip.
describe("who may release the cover", () => {
  const trip = { createdByUserId: "planner" };
  const carried = [{ createdByUserId: "booker" }, { createdByUserId: null }];
  it("not who planned the trip or booked any of its goods; anyone else, and a superadmin always", () => {
    expect(ownCoverRefusal("manager", "planner", trip, carried)).toBe(OWN_COVER);
    expect(ownCoverRefusal("admin", "booker", trip, carried)).toBe(OWN_COVER);
    expect(ownCoverRefusal("manager", "other", trip, carried)).toBeNull();
    expect(ownCoverRefusal("superadmin", "planner", trip, carried)).toBeNull();
  });
});
