import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
import { moneyOf } from "../lib/consignmentView";
import type { PriceSnapshot } from "../interfaces/interfaces";

// A booking's margin and its below-floor check (lib/consignmentView moneyOf): the buy is what the haulier is paid, as its
// invoice is matched - the trip's price, a return's charge and the extras on top, less the claims accepted against it,
// and a cancelled truck's charge - and the sell what the customer pays, as the Reports count them.

const C = "00000000-0000-0000-0000-0000000000c1";
const floor = { percent: 10, minAmountCzk: 500 };
const price = (total: number, currency: "CZK" | "EUR" = "CZK", rate = 1): PriceSnapshot => ({
  source: "MANUAL",
  tariffId: null,
  tariffVersionId: null,
  versionNo: null,
  tariffName: "",
  serviceLevel: null,
  currency,
  total,
  totalCzk: total * rate,
  lines: [],
  ratedAt: "",
  overrideReason: null,
});
const booking = (over: object = {}) => ({ id: C, scope: "FTL", sellCzk: 15_000, estBuyCzk: 9_000, marginApproval: null, ...over }) as never;
const trip = (over: object = {}) => ({ id: "t1", cancelledAt: null, buy: price(10_000), buyCzk: 10_000, charges: null, extras: [], ...over }) as never;

describe("a booking's money", () => {
  it("counts what the haulier is paid on top of the trip's price - a return's charge, the extras - and what the customer is charged", () => {
    const returned = {
      kind: "RETURNED",
      haulier: { amount: 2_000, currency: "CZK", amountCzk: 2_000 },
      customer: { amount: 3_000, currency: "CZK", amountCzk: 3_000 },
      reason: "Refused by the consignee",
      by: "Jana",
      at: "",
      consignmentId: C,
      consignmentRef: "TCZ1",
    };
    const waiting = { exceptionId: "e1", code: "WAITING_TIME", label: "Waiting time 95 min", amount: 500, currency: "CZK", by: "Jana", at: "" };
    const m = moneyOf(booking(), trip({ charges: returned, extras: [waiting] }), floor);
    expect(m).toMatchObject({ buyCzk: 12_500, sellCzk: 18_000, marginCzk: 5_500, belowFloor: false, buyReal: false });
    // Without them it was buy 10,000 against sell 15,000.
    expect(moneyOf(booking(), trip(), floor)).toMatchObject({ buyCzk: 10_000, sellCzk: 15_000, marginCzk: 5_000 });
  });

  it("an extra that eats the margin puts the booking below the floor", () => {
    const extra = { exceptionId: "e1", code: "REDELIVERY", label: "Second delivery", amount: 4_200, currency: "CZK", by: "Jana", at: "" };
    expect(moneyOf(booking(), trip({ extras: [extra] }), floor)).toMatchObject({ buyCzk: 14_200, marginCzk: 800, belowFloor: true });
  });

  it("an EUR trip's charges at its price's rate; the approved invoice's real cost wins over the estimate", () => {
    const extra = { exceptionId: "e1", code: "OTHER", label: "Ferry", amount: 40, currency: "EUR", by: "Jana", at: "" };
    expect(moneyOf(booking(), trip({ buy: price(400, "EUR", 25), buyCzk: 10_000, extras: [extra] }), floor)).toMatchObject({ buyCzk: 11_000 });
    const real = [{ legId: "l1", consignmentId: C, tripId: "t1", realCzk: 10_300, invoiceNumber: "FV1" }];
    expect(moneyOf(booking(), trip({ extras: [extra] }), floor, [], real)).toMatchObject({ buyCzk: 10_300, buyReal: true, buyInvoiceNumbers: ["FV1"] });
  });

  it("a charge recorded for another booking, or a booking without a sell, adds nothing to the sell", () => {
    const other = { kind: "RETURNED", haulier: null, customer: { amount: 3_000, currency: "CZK", amountCzk: 3_000 }, reason: "x", by: "J", at: "", consignmentId: "other", consignmentRef: "TCZ2" };
    expect(moneyOf(booking(), trip({ charges: other }), floor).sellCzk).toBe(15_000);
    expect(moneyOf(booking({ sellCzk: null }), trip(), floor)).toMatchObject({ sellCzk: null, marginCzk: null });
  });
});

// Test Council review 26: the page and the send's below-floor check missed what the Reports count - a cancelled truck's
// charge and the claims accepted against the haulier - as they were handed the live trip and its legs only.
describe("a booking's money with its cancelled trucks and accepted claims (BookingMoney)", () => {
  const charges = {
    kind: "CANCELLED",
    haulier: { amount: 2_500, currency: "CZK", amountCzk: 2_500 },
    customer: { amount: 3_000, currency: "CZK", amountCzk: 3_000 },
    reason: "Called off the evening before loading",
    by: "Jana",
    at: "",
    consignmentId: C,
    consignmentRef: "TCZ1",
  };
  const cancelled = (over: object = {}) => trip({ id: "t0", cancelledAt: new Date("2026-11-20T08:00:00Z"), charges, ...over });

  it("counts a cancelled truck's charges on both sides: the haulier's in the buy, the customer's in the sell", () => {
    const m = moneyOf(booking(), trip(), floor, [], [], { cancelledTrips: [cancelled()] });
    expect(m).toMatchObject({ buyCzk: 12_500, sellCzk: 18_000, marginCzk: 5_500 });
    // Unread, as before: buy 10,000 against sell 15,000.
    expect(moneyOf(booking(), trip(), floor)).toMatchObject({ buyCzk: 10_000, sellCzk: 15_000 });
  });

  it("a cancelled truck's charge that eats the margin puts the booking below the floor; one recorded for another booking counts nothing", () => {
    const dear = cancelled({ charges: { ...charges, haulier: { amount: 4_500, currency: "CZK", amountCzk: 4_500 }, customer: null } });
    expect(moneyOf(booking(), trip(), floor, [], [], { cancelledTrips: [dear] })).toMatchObject({ buyCzk: 14_500, marginCzk: 500, belowFloor: true });
    const other = cancelled({ charges: { ...charges, consignmentId: "other" } });
    expect(moneyOf(booking(), trip(), floor, [], [], { cancelledTrips: [other] })).toMatchObject({ buyCzk: 10_000, sellCzk: 15_000 });
  });

  it("waiting for its next truck: the charge comes on top of the estimate from pricing, not in its place; its approved invoice's real amount wins", () => {
    expect(moneyOf(booking(), null, floor, [], [], { cancelledTrips: [cancelled()] })).toMatchObject({ buyCzk: 11_500, sellCzk: 18_000 });
    const real = [{ legId: "null", consignmentId: C, tripId: "t0", realCzk: 2_000, invoiceNumber: "FV9" }];
    expect(moneyOf(booking(), trip(), floor, [], real, { cancelledTrips: [cancelled()] })).toMatchObject({ buyCzk: 12_000, buyInvoiceNumbers: ["FV9"], buyReal: false });
  });

  it("takes a claim accepted against the trip off what the haulier is paid, in the price's currency, never below 0", () => {
    expect(moneyOf(booking(), trip(), floor, [], [], { acceptedClaims: new Map([["t1", 1_500]]) })).toMatchObject({ buyCzk: 8_500, marginCzk: 6_500 });
    expect(moneyOf(booking(), trip({ buy: price(400, "EUR", 25), buyCzk: 10_000 }), floor, [], [], { acceptedClaims: new Map([["t1", 40]]) })).toMatchObject({ buyCzk: 9_000 });
    expect(moneyOf(booking(), trip(), floor, [], [], { acceptedClaims: new Map([["t1", 99_000]]) })).toMatchObject({ buyCzk: 0 });
    // A claim on another trip is not this one's.
    expect(moneyOf(booking(), trip(), floor, [], [], { acceptedClaims: new Map([["t9", 1_500]]) })).toMatchObject({ buyCzk: 10_000 });
  });

  it("LTL: a claim on a run is shared over its legs as its price is; one on a partner's delivery comes off that price", () => {
    const ltl = booking({ scope: "LTL" });
    const leg = (over: object) => ({ id: "l1", consignmentId: C, kind: "PICKUP", seq: 1, tripId: "r1", costShareCzk: 1_000, buy: null, deletedAt: null, ...over }) as never;
    const run = trip({ id: "r1", buy: price(4_000), buyCzk: 4_000 });
    const legs = [leg({}), leg({ id: "l3", kind: "DELIVERY", seq: 3, tripId: null, costShareCzk: null, buy: price(2_000) })];
    expect(moneyOf(ltl, null, floor, legs)).toMatchObject({ buyCzk: 3_000 });
    // 800 accepted on the 4,000 run: its leg carries 1,000 × 3,200 / 4,000; 500 off the partner's 2,000.
    const more = { acceptedClaims: new Map([["r1", 800], ["l3", 500]]), tripOf: new Map([["r1", run]]) };
    expect(moneyOf(ltl, null, floor, legs, [], more)).toMatchObject({ buyCzk: 2_300 });
  });
});
