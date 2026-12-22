import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  ADR_TUNNEL_CODES,
  agreedPriceChanged,
  cleanConfirmDetails,
  cleanFields,
  cleanLoad,
  lastPricedBy,
  ORDER_CHANGED_SEND_FIRST,
  orderChangeKeys,
  orderChangesOf,
  cleanPin,
  consignmentStatus,
  formatTruckingRef,
  marginOf,
  approvalCovers,
  normalisePlate,
  stampRefusal,
  stampTime,
  earliestDelivery,
  haulierDeliveryTime,
  marginAskedAt,
  marginFloorCzk,
  refusalStands,
  transportOrderRefusal,
  tripStatus,
  truckingRefYear,
  voidRefusal,
  type ConsignmentFacts,
  cleanPromiseCause,
  measuredLoadDay,
  promiseMove,
  PROMISE_CAUSE_UNKNOWN,
  PROMISE_REASON_NEEDED,
  type PromiseState,
} from "../lib/consignmentRules";
import { consignmentSignals, type SignalFacts } from "../lib/consignmentSignals";
import { hashToken, linkExpiry, looksLikeToken, newToken, tokenMatches } from "../lib/haulierToken";
import { load, stop } from "./truckingFakes";

/** What the Consignments list says under Needs attention: the signals' texts. */
const attentionReasons = (c: SignalFacts, today: string, now: Date, holidays: readonly string[] = []) => consignmentSignals(c, { today, now, holidays }).map((s) => s.text);

const none: ConsignmentFacts = { cancelledAt: null, tripId: null, orderSentAt: null, confirmedAt: null, pickedUpAt: null, deliveredAt: null, podReceivedAt: null, readyToBillAt: null };
const t = (iso: string) => new Date(iso);

describe("status machine", () => {
  it("follows the latest step reached", () => {
    expect(consignmentStatus(none)).toBe("BOOKED");
    expect(consignmentStatus({ ...none, tripId: "t" })).toBe("PLANNED");
    expect(consignmentStatus({ ...none, tripId: "t", orderSentAt: t("2026-10-15") })).toBe("ORDERED");
    expect(consignmentStatus({ ...none, tripId: "t", orderSentAt: t("2026-10-15"), confirmedAt: t("2026-10-15") })).toBe("CONFIRMED");
    expect(consignmentStatus({ ...none, pickedUpAt: t("2026-10-15") })).toBe("PICKED_UP");
    expect(consignmentStatus({ ...none, pickedUpAt: t("2026-10-15"), deliveredAt: t("2026-10-15") })).toBe("DELIVERED");
    expect(consignmentStatus({ ...none, deliveredAt: t("2026-10-15"), podReceivedAt: t("2026-10-15") })).toBe("POD_RECEIVED");
    expect(consignmentStatus({ ...none, podReceivedAt: t("2026-10-15"), readyToBillAt: t("2026-10-15") })).toBe("READY_TO_BILL");
    expect(consignmentStatus({ ...none, cancelledAt: t("2026-10-15"), pickedUpAt: t("2026-10-15") })).toBe("CANCELLED");
  });

  it("gives the FTL trip its status from the order and its consignment", () => {
    const trip = { cancelledAt: null, orderSentAt: null, confirmedAt: null };
    expect(tripStatus(trip, null)).toBe("DRAFT");
    expect(tripStatus({ ...trip, orderSentAt: t("2026-10-15") }, null)).toBe("ORDERED");
    expect(tripStatus({ ...trip, orderSentAt: t("2026-10-15"), confirmedAt: t("2026-10-15") }, null)).toBe("CONFIRMED");
    expect(tripStatus(trip, { pickedUpAt: t("2026-10-15"), deliveredAt: null })).toBe("IN_TRANSIT");
    expect(tripStatus(trip, { pickedUpAt: t("2026-10-15"), deliveredAt: t("2026-10-15") })).toBe("DONE");
    expect(tripStatus({ ...trip, cancelledAt: t("2026-10-15") }, null)).toBe("CANCELLED");
  });
});

describe("stamp order", () => {
  const opts = { hasPod: false, manager: false };
  const ordered = { ...none, tripId: "t", orderSentAt: t("2026-10-15") };
  it("needs the transport order for confirmed / picked up, the pick-up for delivered, the delivery for POD", () => {
    expect(stampRefusal("confirmed", none, opts)).toBe("Send the transport order first");
    expect(stampRefusal("pickedUp", { ...none, tripId: "t" }, opts)).toMatch(/transport order/);
    expect(stampRefusal("pickedUp", ordered, opts)).toBeNull();
    expect(stampRefusal("delivered", ordered, opts)).toBe("Stamp the pick-up first");
    expect(stampRefusal("podReceived", { ...ordered, pickedUpAt: t("2026-10-15") }, opts)).toBe("Stamp the delivery first");
    const delivered = { ...ordered, pickedUpAt: t("2026-10-15"), deliveredAt: t("2026-10-15") };
    expect(stampRefusal("podReceived", delivered, opts)).toMatch(/Upload the POD/);
    expect(stampRefusal("podReceived", delivered, { hasPod: true, manager: false })).toBeNull();
    expect(stampRefusal("podReceived", delivered, { hasPod: false, manager: true })).toBeNull();
    expect(stampRefusal("pickedUp", { ...ordered, cancelledAt: t("2026-10-15") }, opts)).toBe("The consignment is cancelled");
  });

  it("voids the latest stamp first", () => {
    const all = { ...none, confirmedAt: t("2026-10-15"), pickedUpAt: t("2026-10-15"), deliveredAt: t("2026-10-15"), podReceivedAt: t("2026-10-15") };
    expect(voidRefusal("delivered", all)).toBe("Void the later stamp first");
    expect(voidRefusal("podReceived", all)).toBeNull();
    expect(voidRefusal("confirmed", { ...none, confirmedAt: t("2026-10-15") })).toBeNull();
  });

  it("takes now, or a past time within 7 days", () => {
    const now = t("2026-10-15T10:00:00Z");
    const booked = t("2026-10-01");
    expect(stampTime(null, now, booked)).toBe(now);
    expect(stampTime("2026-10-09T10:00:00Z", now, booked).toISOString()).toBe("2026-10-09T10:00:00.000Z");
    expect(() => stampTime("2026-10-08T09:00:00Z", now, booked)).toThrow(/7 days/);
    expect(() => stampTime("2026-10-15T11:00:00Z", now, booked)).toThrow(/future/);
    expect(() => stampTime("yesterday", now, booked)).toThrow();
  });

  it("refuses a time before the consignment was booked (Council Outlay 16, D32)", () => {
    const now = t("2026-10-15T10:00:00Z");
    const booked = t("2026-10-14T08:30:40Z");
    expect(() => stampTime("2026-10-14T08:29:00Z", now, booked)).toThrow("The stamp time cannot be before the consignment was booked (14.10.2026 10:30, Prague time)");
    // The minute it was booked in is fine: the picker has no seconds.
    expect(stampTime("2026-10-14T08:30:00Z", now, booked).toISOString()).toBe("2026-10-14T08:30:00.000Z");
    expect(stampTime(null, now, booked)).toBe(now);
  });

  it("starts a haulier's delivery time at the booking when the pick-up day began before it", () => {
    const booked = t("2026-10-14T08:30:40Z");
    expect(earliestDelivery(null, "2026-10-14", t("2026-10-14T09:00:00Z"), booked)).toEqual({ at: t("2026-10-14T08:30:00Z"), what: "BOOKED" });
    expect(earliestDelivery(null, "2026-10-15", null, booked).what).toBe("PICKUP_DAY");
    expect(earliestDelivery(null, "2026-10-16", t("2026-10-15T09:00:00Z"), booked).what).toBe("ORDER_SENT");
    expect(earliestDelivery(t("2026-10-14T12:00:00Z"), "2026-10-14", null, booked).what).toBe("PICKUP");
    // A gate-in recorded offline, older than the booking.
    expect(earliestDelivery(t("2026-10-14T07:00:00Z"), "2026-10-14", null, booked)).toEqual({ at: t("2026-10-14T08:30:00Z"), what: "BOOKED" });
    const early = () => haulierDeliveryTime("2026-10-14T07:00:00Z", t("2026-10-15T10:00:00Z"), earliestDelivery(null, "2026-10-14", null, booked));
    expect(early).toThrow(/before this transport was booked \(14\.10\.2026 10:30.*před objednáním této přepravy/);
  });
});

describe("margin, gates and attention", () => {
  const floor = { percent: 8, minAmountCzk: 300 };
  it("is below the floor under the percent or the minimum amount", () => {
    expect(marginOf(12000, 9000, floor)).toEqual({ marginCzk: 3000, marginPercent: 25, belowFloor: false });
    expect(marginOf(10000, 9500, floor).belowFloor).toBe(true);
    expect(marginOf(2000, 1750, floor).belowFloor).toBe(true);
    // Judged before the percent is rounded: 7.9965 % shows as 8 % and is below the floor of 8 %.
    expect(marginOf(20000, 18400.7, floor)).toEqual({ marginCzk: 1599.3, marginPercent: 8, belowFloor: true });
    expect(marginOf(20000, 18400, floor).belowFloor).toBe(false);
    expect(marginOf(12000, null, floor)).toEqual({ marginCzk: null, marginPercent: null, belowFloor: false });
  });

  it("an approval covers the approved margin or a better one", () => {
    expect(approvalCovers({ marginCzk: 300 }, 300)).toBe(true);
    expect(approvalCovers({ marginCzk: 300 }, 500)).toBe(true);
    expect(approvalCovers({ marginCzk: 300 }, 200)).toBe(false);
    expect(approvalCovers(null, 300)).toBe(false);
  });

  it("refuses the transport order below the floor without approval, or for a blocked haulier", () => {
    const ok = { consignmentCancelled: false, tripCancelled: false, belowFloor: false, marginApproved: false, haulierName: "Bravo", haulierBlockIssues: [] };
    expect(transportOrderRefusal(ok)).toBeNull();
    expect(transportOrderRefusal({ ...ok, belowFloor: true })).toMatch(/manager must approve/);
    expect(transportOrderRefusal({ ...ok, belowFloor: true, marginApproved: true })).toBeNull();
    expect(transportOrderRefusal({ ...ok, belowFloor: true, marginRefusal: { byName: "Eva", reason: "Too low" } })).toBe("Margin refused by Eva: “Too low” — change the price, or ask again with a note for the manager");
    expect(transportOrderRefusal({ ...ok, haulierBlockIssues: ["Insurance expired"] })).toBe("Bravo cannot be used: Insurance expired");
  });

  it("a refusal stands until the margin is better or it was asked again (Owl Council 4, F7)", () => {
    expect(refusalStands(null, 100)).toBe(false);
    expect([99, 100, 101].map((m) => refusalStands({ marginCzk: 100 }, m))).toEqual([true, true, false]);
    expect(refusalStands({ marginCzk: 100, askedAgainAt: "2026-10-15T10:00:00Z" }, 100)).toBe(false);
  });

  it("the floor is its percentage or its least amount, whichever asks more", () => {
    const floor = { percent: 8, minAmountCzk: 300 };
    expect([10000, 1000, null].map((sell) => marginFloorCzk(sell, floor))).toEqual([800, 300, null]);
  });

  it("a margin waits since its price, its trip or the second asking, whichever is last", () => {
    const at = (day: number) => t(`2026-10-${day}T10:00:00Z`);
    const price = (day: number, tripId: string | null = null) => ({ kind: tripId ? "trip_repriced" : "consignment_updated", tripId, at: at(day), payload: { changes: tripId ? {} : { sell: {} } } });
    expect(marginAskedAt({ createdAt: at(10) }, null, [])).toEqual(at(10));
    expect(marginAskedAt({ createdAt: at(10) }, { id: "t1", createdAt: at(11) }, [])).toEqual(at(11));
    expect(marginAskedAt({ createdAt: at(10) }, { id: "t1", createdAt: at(11) }, [price(13, "another"), price(12, "t1")])).toEqual(at(12));
    expect(marginAskedAt({ createdAt: at(10), marginRefusal: { askedAgainAt: at(14).toISOString() } }, null, [price(12)])).toEqual(at(14));
  });

  it("names what needs attention", () => {
    const base = { ...none, status: "BOOKED" as const, pickupDate: "2026-10-16", promisedDate: null, belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null };
    const now = t("2026-10-15T10:00:00Z");
    expect(attentionReasons(base, "2026-10-15", now)).toEqual(["Pick-up on Fri 16.10. and no trip"]);
    expect(attentionReasons({ ...base, pickupDate: "2026-10-20" }, "2026-10-15", now)).toEqual([]);
    // Today says today; a day already gone says so (User Council T6: one 36 days ago read "within 24 h").
    expect(attentionReasons({ ...base, pickupDate: "2026-10-15" }, "2026-10-15", now)).toEqual(["Pick-up today and no trip"]);
    expect(attentionReasons({ ...base, pickupDate: "2026-09-09" }, "2026-10-15", now)).toEqual(["Pick-up date passed and no trip"]);
    expect(attentionReasons({ ...base, status: "PLANNED", pickupDate: "2026-10-14" }, "2026-10-15", now)).toEqual(["Pick-up date passed and the transport order is not sent"]);
    expect(attentionReasons({ ...base, status: "PLANNED" }, "2026-10-15", now)).toEqual(["Pick-up on Fri 16.10. and the transport order is not sent"]);
    expect(attentionReasons({ ...base, pickupDate: "2026-10-20", belowFloor: true, marginCzk: -10 }, "2026-10-15", now)).toEqual([
      "Margin below the floor: needs a manager's approval",
      "Negative margin",
    ]);
    const delivered = { ...base, status: "DELIVERED" as const, deliveredAt: t("2026-10-12T10:00:00Z") };
    expect(attentionReasons(delivered, "2026-10-15", now)).toEqual(["Delivered 3 working days ago — POD missing"]);
    // By working days, as the POD missing chip, the KPI and Shipments → Managers: a Friday delivery is not missing on Monday (T6).
    const friday = { ...delivered, deliveredAt: t("2026-10-16T10:00:00Z") };
    const late = t("2026-10-19T10:00:00Z");
    expect(attentionReasons({ ...friday, pickupDate: "2026-10-16" }, "2026-10-19", late)).toEqual([]);
    expect(attentionReasons({ ...friday, pickupDate: "2026-10-16" }, "2026-10-20", late)).toEqual([]);
    expect(attentionReasons({ ...friday, pickupDate: "2026-10-16" }, "2026-10-21", late)).toEqual(["Delivered 3 working days ago — POD missing"]);
    // A company day off counts too.
    expect(attentionReasons({ ...friday, pickupDate: "2026-10-16" }, "2026-10-21", late, ["2026-10-20"])).toEqual([]);
    expect(attentionReasons({ ...base, cancelledAt: now }, "2026-10-15", now)).toEqual([]);
  });

  describe("by working day, as Shipments → Managers (Owl Council 3, R3 · M7)", () => {
    const base = { ...none, status: "BOOKED" as const, pickupDate: "2026-10-19", promisedDate: null, belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null };
    // Friday 16.10.2026, 11:00 Prague
    const friday = t("2026-10-16T09:00:00Z");

    it("on a Friday sees Monday's pick-ups, and the company's own day off moves the next working day on", () => {
      expect(attentionReasons(base, "2026-10-16", friday)).toEqual(["Pick-up on Mon 19.10. and no trip"]);
      expect(attentionReasons({ ...base, pickupDate: "2026-10-20" }, "2026-10-16", friday)).toEqual([]);
      // Monday a company day off: Tuesday is the next working day, and is seen on Friday too.
      expect(attentionReasons({ ...base, pickupDate: "2026-10-20" }, "2026-10-16", friday, ["2026-10-19"])).toEqual(["Pick-up on Tue 20.10. and no trip"]);
    });

    it("chases an order not confirmed: on the pick-up day at once, for the next working day from 14:00", () => {
      const ordered = { ...base, status: "ORDERED" as const, tripId: "trip-1", orderSentAt: friday, scope: "FTL" as const };
      expect(attentionReasons(ordered, "2026-10-16", friday)).toEqual([]);
      expect(attentionReasons(ordered, "2026-10-16", t("2026-10-16T12:00:00Z"))).toEqual(["Ordered, not confirmed by the haulier — pick-up on Mon 19.10."]);
      expect(attentionReasons({ ...ordered, pickupDate: "2026-10-16" }, "2026-10-16", friday)).toEqual(["Ordered, not confirmed by the haulier — pick-up today"]);
      // Rejected says so instead; an LTL consignment's orders go per run.
      expect(attentionReasons({ ...ordered, pickupDate: "2026-10-16", tripRejectedAt: friday }, "2026-10-16", friday)).toEqual(["The haulier rejected the transport order"]);
      expect(attentionReasons({ ...ordered, pickupDate: "2026-10-16", scope: "LTL" as const }, "2026-10-16", friday)).toEqual([]);
    });

    it("sees a no-show the same day: from the end of the window, else the pick-up time and two hours, else 12:00", () => {
      const confirmed = { ...base, status: "CONFIRMED" as const, pickupDate: "2026-10-16", confirmedAt: friday, scope: "FTL" as const };
      expect(attentionReasons(confirmed, "2026-10-16", friday)).toEqual([]);
      expect(attentionReasons(confirmed, "2026-10-16", t("2026-10-16T10:00:00Z"))).toEqual(["No pick-up stamped by 12:00 today"]);
      expect(attentionReasons({ ...confirmed, pickupTime: "08:00" }, "2026-10-16", friday)).toEqual(["No pick-up stamped by 10:00 today"]);
      expect(attentionReasons({ ...confirmed, pickupWindowTo: "2026-10-16T08:30:00Z" }, "2026-10-16", friday)).toEqual(["No pick-up stamped by 10:30 today"]);
      expect(attentionReasons({ ...confirmed, pickupWindowTo: "2026-10-16T12:00" }, "2026-10-16", friday)).toEqual([]);
    });

    it("is late on the day once the Express hour has passed (R5 · S2)", () => {
      const express = { ...base, status: "PICKED_UP" as const, pickupDate: "2026-10-15", pickedUpAt: friday, promisedDate: "2026-10-16", promisedTime: "10:00" };
      // 11:00 Prague
      expect(attentionReasons(express, "2026-10-16", friday)).toEqual(["Late: promised today by 10:00, not delivered", "Customer not told: Late, promised Fri 16.10. by 10:00"]);
      expect(attentionReasons(express, "2026-10-16", t("2026-10-16T07:30:00Z"))).toEqual([]);
    });

    it("asks to send the order again after a change, until the pick-up", () => {
      const changed = { ...base, status: "ORDERED" as const, tripId: "trip-1", orderSentAt: friday, scope: "FTL" as const, pickupDate: "2026-10-22", orderChanges: ["pick-up date", "load"] };
      expect(attentionReasons(changed, "2026-10-16", friday)).toEqual([
        "Changed after the transport order was sent (pick-up date, load): record it as sent again — the haulier confirms it again",
      ]);
      expect(attentionReasons({ ...changed, status: "PICKED_UP" as const, pickedUpAt: friday }, "2026-10-16", friday)).toEqual([]);
    });

    it("keeps a late delivery after midnight until it is delivered", () => {
      const onRoad = { ...base, status: "PICKED_UP" as const, pickupDate: "2026-10-14", pickedUpAt: friday, promisedDate: "2026-10-15" };
      expect(attentionReasons(onRoad, "2026-10-16", friday)).toEqual(["Late: promised Thu 15.10., not delivered", "Customer not told: Late, promised Thu 15.10."]);
      expect(attentionReasons({ ...onRoad, promisedDate: "2026-10-16" }, "2026-10-16", friday)).toEqual([]);
      expect(attentionReasons({ ...onRoad, status: "DELIVERED" as const, deliveredAt: friday }, "2026-10-16", friday)).toEqual([]);
    });
  });

  it("names an Express fixed date one without its agreed day until the pick-up (mock council R24)", () => {
    const now = t("2026-10-15T10:00:00Z");
    const fixed = { ...none, status: "ORDERED" as const, serviceLevel: "EXP_FIXED", pickupDate: "2026-10-20", promisedDate: null, belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null };
    expect(attentionReasons(fixed, "2026-10-15", now)).toEqual(["Express fixed date without the agreed delivery day: give it in Edit"]);
    expect(attentionReasons({ ...fixed, promisedDate: "2026-10-22" }, "2026-10-15", now)).toEqual([]);
    expect(attentionReasons({ ...fixed, serviceLevel: "D1" }, "2026-10-15", now)).toEqual([]);
    // Picked up: the day can no longer be given, so it is not asked for.
    expect(attentionReasons({ ...fixed, status: "PICKED_UP", pickedUpAt: now }, "2026-10-15", now)).toEqual([]);
  });

  it("shows notices (also on a cancelled consignment) and fallback findings until the job is billed", () => {
    const now = t("2026-10-15T10:00:00Z");
    const quiet = { ...none, status: "BOOKED" as const, pickupDate: "2026-10-20", promisedDate: null, belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null };
    const findings = ["No fuel index for 2026-10: the fuel surcharge is priced at 0"];
    expect(attentionReasons({ ...quiet, findings }, "2026-10-15", now)).toEqual(["Priced on a fallback: No fuel index for 2026-10: the fuel surcharge is priced at 0"]);
    expect(attentionReasons({ ...quiet, findings, readyToBillAt: now }, "2026-10-15", now)).toEqual([]);
    const notices = ["Price change after invoice: -12 000 CZK"];
    expect(attentionReasons({ ...quiet, notices }, "2026-10-15", now)).toEqual(notices);
    expect(attentionReasons({ ...quiet, notices, cancelledAt: now }, "2026-10-15", now)).toEqual(notices);
  });
});

describe("input rules", () => {
  const fields = { quoteNumber: null, serviceLevel: "D1" as const, pickupDate: "2026-10-16", pickupTime: null, pickup: stop(), delivery: stop(), load: load(), price: { source: "TARIFF" as const } };
  it("normalises CZ postcodes, announces B2C deliveries and checks ADR", () => {
    const f = cleanFields({ ...fields, load: load({ b2c: true }) });
    expect(f.pickup.postcode).toBe("11000");
    expect(f.delivery.avizaceRequired).toBe(true);
    expect(() => cleanFields({ ...fields, load: load({ adr: true, adrUn: "12", adrClass: "3" }) })).toThrow(/UN number/);
    const doc = { adrShippingName: "UN 1203 GASOLINE", adrTunnelCode: "(D/E)", adrQuantity: "4 drums, 800 l" };
    expect(cleanFields({ ...fields, load: load({ adr: true, adrUn: "UN 1203", adrClass: "3", ...doc }) }).load).toMatchObject({ adrUn: "1203", adrTunnelCode: "D/E" });
    // What the ADR transport document says is asked too (Owl Council 3, C3).
    expect(() => cleanFields({ ...fields, load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc, adrShippingName: "" }) })).toThrow(/proper shipping name/);
    expect(() => cleanFields({ ...fields, load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc, adrTunnelCode: "Z" }) })).toThrow(/tunnel restriction code/);
    expect(() => cleanFields({ ...fields, load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc, adrQuantity: "" }) })).toThrow(/quantity/);
    expect(cleanFields({ ...fields, load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc, adrTunnelCode: "-" }) }).load.adrTunnelCode).toBe("-");
    // ADR goes FTL only (D28).
    expect(() => cleanFields({ ...fields, scope: "LTL", load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc }) })).toThrow(/FTL only/);
    expect(() => cleanFields({ ...fields, pickup: stop({ postcode: "1100" }) })).toThrow(/postcode/);
    expect(cleanFields({ ...fields, delivery: stop({ country: "de", postcode: "10115" }) }).delivery).toMatchObject({ country: "DE", postcode: "10115" });
    expect(() => cleanFields({ ...fields, serviceLevel: null })).toThrow(/service level/);
    expect(() => cleanFields({ ...fields, price: { source: "QUOTE" } })).toThrow(/quote number/);
  });

  it("plates upper case without spaces; a PIN of 4 to 6 digits, as the screen and the warehouse gate take it", () => {
    expect(normalisePlate(" 1ab 23-45 ")).toBe("1AB2345");
    expect(cleanPin(null)).toBeNull();
    expect(cleanPin(" 004211 ")).toBe("004211");
    expect(cleanPin("1234")).toBe("1234");
    expect(() => cleanPin("12a4")).toThrow();
    expect(() => cleanPin("123")).toThrow("The Pick-up PIN must be 4 to 6 digits");
    expect(() => cleanPin("1234567")).toThrow("The Pick-up PIN must be 4 to 6 digits");
    expect(() => cleanPin("12345678")).toThrow("The Pick-up PIN must be 4 to 6 digits");
  });

  it("numbers TCZ / LCZ per Prague year with six digits", () => {
    expect(formatTruckingRef("TCZ", 2026, 1)).toBe("TCZ2026000001");
    expect(formatTruckingRef("LCZ", 2026, 123456)).toBe("LCZ2026123456");
    expect(truckingRefYear(t("2026-12-31T23:30:00Z"))).toBe(2027);
  });
});

describe("haulier link token", () => {
  it("is 32 random bytes; only the hash is kept; compared in constant time", () => {
    const { token, hash } = newToken();
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(looksLikeToken(token)).toBe(true);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashToken(token));
    expect(tokenMatches(hash, token)).toBe(true);
    expect(tokenMatches(hash, newToken().token)).toBe(false);
    expect(newToken().token).not.toBe(token);
    expect(looksLikeToken("abc")).toBe(false);
  });

  it("expires 30 days after the planned pick-up", () => {
    expect(linkExpiry("2026-10-16").toISOString()).toBe("2026-11-15T22:59:59.000Z");
  });
});

// Mock test run F2: an agreed price that is not the stored one is the new price.
describe("agreedPriceChanged", () => {
  const stored = { source: "MANUAL" as const, total: 14500, currency: "CZK" as const, overrideReason: "Agreed by phone" };
  const agreed = { source: "MANUAL" as const, total: 14500, currency: "CZK" as const, reason: "Agreed by phone" };

  it("is false for the stored agreed price and for the other sources", () => {
    expect(agreedPriceChanged(agreed, stored)).toBe(false);
    expect(agreedPriceChanged({ source: "TARIFF" }, stored)).toBe(false);
    expect(agreedPriceChanged({ source: "QUOTE" }, null)).toBe(false);
  });

  it("is true for another total, currency or reason, and where no agreed price is stored", () => {
    expect(agreedPriceChanged({ ...agreed, total: 14000 }, stored)).toBe(true);
    expect(agreedPriceChanged({ ...agreed, currency: "EUR" }, stored)).toBe(true);
    expect(agreedPriceChanged({ ...agreed, reason: "Agreed again" }, stored)).toBe(true);
    expect(agreedPriceChanged(agreed, { ...stored, source: "TARIFF", overrideReason: null })).toBe(true);
    expect(agreedPriceChanged(agreed, null)).toBe(true);
  });
});

describe("Test Council fix step 3: the order and its safety checks", () => {
  it("a changed order is neither confirmed nor picked up until it is sent again (S10-01)", () => {
    const sent: ConsignmentFacts = { ...none, tripId: "t1", orderSentAt: t("2026-10-15T08:00:00Z") };
    const opts = { hasPod: false, manager: true };
    expect(stampRefusal("confirmed", sent, opts)).toBeNull();
    expect(stampRefusal("confirmed", { ...sent, orderChanged: true }, opts)).toBe(ORDER_CHANGED_SEND_FIRST);
    expect(stampRefusal("pickedUp", { ...sent, orderChanged: true }, opts)).toBe(ORDER_CHANGED_SEND_FIRST);
    // The later stamps stand on the pick-up, where no order can change any more.
    expect(stampRefusal("delivered", { ...sent, pickedUpAt: t("2026-10-16T08:00:00Z"), orderChanged: true }, opts)).toBeNull();
  });

  it("names a stop's new phone or note 'details' and leaves a goods value out of the order's changes (S8-07 · S10-14)", () => {
    const place = { ...stop(), id: "s1", kind: "DELIVERY" };
    const l = load();
    expect(orderChangeKeys(["delivery"], { delivery: place }, { delivery: { ...place, contactPhone: "+420 603 111 222", notes: "Gate 4" } })).toEqual({ keys: ["deliveryDetails"], goodsValueOnly: false });
    expect(orderChangeKeys(["pickup"], { pickup: place }, { pickup: { ...place, street: "Nová 7" } }).keys).toEqual(["pickup"]);
    expect(orderChangeKeys(["delivery"], { delivery: place }, { delivery: { ...place, windowTo: "2026-10-16T10:00:00.000Z" } }).keys).toEqual(["delivery"]);
    expect(orderChangeKeys(["load", "pickupDate"], { load: l }, { load: { ...l, goodsValue: 500_000, goodsValueCurrency: "EUR" } })).toEqual({ keys: ["pickupDate"], goodsValueOnly: true });
    expect(orderChangeKeys(["load"], { load: l }, { load: { ...l, goodsValue: 500_000, weightKg: 6000 } })).toEqual({ keys: ["load"], goodsValueOnly: false });
    // Whatever order Postgres hands the keys back in.
    const reordered = Object.fromEntries(Object.entries(place).reverse());
    expect(orderChangeKeys(["delivery"], { delivery: reordered }, { delivery: { ...place, reference: "PO-1" } }).keys).toEqual(["deliveryDetails"]);
    expect(orderChangesOf(["deliveryDetails", "pickup", "goodsValue", "deliveryWindow"])).toEqual(["loading place", "unloading details", "unloading window", "goods value above the haulier's cover"]);
  });

  it("takes the ADR tunnel codes of class 1 too (S10-16)", () => {
    const adr = (adrTunnelCode: string) => load({ adr: true, adrUn: "0336", adrClass: "1.4G", adrShippingName: "FIREWORKS", adrTunnelCode, adrQuantity: "40 cartons" });
    for (const code of ADR_TUNNEL_CODES) expect(cleanLoad(adr(code)).adrTunnelCode).toBe(code);
    expect(cleanLoad(adr("(c5000d)")).adrTunnelCode).toBe("C5000D");
    expect(() => cleanLoad(adr("F"))).toThrow(/tunnel restriction code/);
    expect(() => cleanLoad(adr("A/B"))).toThrow(/tunnel restriction code/);
    expect(() => cleanLoad(adr(""))).toThrow(/tunnel restriction code/);
  });

  it("an older ADR load is saved as it stands only where the caller says its order is out (S10-11)", () => {
    const older = load({ adr: true, adrUn: "1203", adrClass: "3" });
    expect(() => cleanLoad(older)).toThrow(/proper shipping name/);
    expect(cleanLoad(older, true)).toMatchObject({ adr: true, adrShippingName: "", adrTunnelCode: "", adrQuantity: "" });
    expect(() => cleanLoad({ ...older, adrQuantity: "4 drums" }, true)).toThrow(/proper shipping name/);
  });

  it("a Confirm with 'not known yet' gives no truck or driver; the conditions' version must be the one read (S10-Q3, S10-04)", () => {
    const truck = { tractorPlate: "1AB2345", trailerPlate: "", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222" };
    expect(() => cleanConfirmDetails({ ...truck, tractorPlate: "" }, 0)).toThrow(/registration plate/);
    expect(cleanConfirmDetails({ vehicleLater: true }, 0)).toEqual({ tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "", conditionsVersion: 0, vehicleLater: true });
    // Everything given after all: nothing is left to chase.
    expect(cleanConfirmDetails({ ...truck, vehicleLater: true }, 0).vehicleLater).toBeUndefined();
    expect(() => cleanConfirmDetails({ vehicleLater: true, driverPhone: "+420 12" }, 0)).toThrow(/Driver phone|driver's phone/);
    expect(() => cleanConfirmDetails({ ...truck, acceptConditions: true, conditionsVersion: 1 }, 2)).toThrow(/conditions changed/);
    expect(cleanConfirmDetails({ ...truck, acceptConditions: true, conditionsVersion: 2 }, 2).conditionsVersion).toBe(2);
    // A page that sends no version is taken as before.
    expect(cleanConfirmDetails({ ...truck, acceptConditions: true }, 2).conditionsVersion).toBe(2);
  });

  it("whoever last changed the sell price, or re-priced the live trip, has their own margin (S8-Q1)", () => {
    const e = (kind: string, byUserId: string | null, changes: Record<string, unknown> = {}, tripId: string | null = null) => ({ kind, tripId, byUserId, payload: { changes } });
    // Newest first, as the history is read.
    const events = [e("consignment_updated", "u-notes", { delivery: {} }), e("consignment_updated", "u-price", { sell: {} }), e("consignment_updated", "u-older", { sell: {} }), e("trip_repriced", "u-buy", {}, "t1"), e("trip_repriced", "u-old-trip", {}, "t0")];
    expect(lastPricedBy(events, "t1")).toEqual(["u-price", "u-buy"]);
    expect(lastPricedBy(events, null)).toEqual(["u-price"]);
    expect(lastPricedBy([e("consignment_created", "u1")], "t1")).toEqual([]);
  });

  it("on a day off the next working day's unconfirmed pick-up is chased all day, not from 14:00 (S8-06)", () => {
    const ordered = { ...none, status: "ORDERED" as const, tripId: "trip-1", orderSentAt: t("2026-10-16T08:00:00Z"), scope: "FTL" as const, pickupDate: "2026-10-19", promisedDate: null, belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null };
    const line = ["Ordered, not confirmed by the haulier — pick-up on Mon 19.10."];
    // Saturday and Sunday 09:00 Prague: before, the line went away every morning until 14:00.
    expect(attentionReasons(ordered, "2026-10-17", t("2026-10-17T07:00:00Z"))).toEqual(line);
    expect(attentionReasons(ordered, "2026-10-18", t("2026-10-18T07:00:00Z"))).toEqual(line);
    // A working day keeps its morning: Friday 09:00 nothing, 14:00 the line.
    expect(attentionReasons(ordered, "2026-10-16", t("2026-10-16T07:00:00Z"))).toEqual([]);
    expect(attentionReasons(ordered, "2026-10-16", t("2026-10-16T12:00:00Z"))).toEqual(line);
    // A company day off counts as one.
    expect(attentionReasons({ ...ordered, pickupDate: "2026-10-16" }, "2026-10-15", t("2026-10-15T07:00:00Z"), ["2026-10-15"])).toEqual(["Ordered, not confirmed by the haulier — pick-up on Fri 16.10."]);
  });
});

// Test Council S9-Q1 (b): on-time is measured against the first promise, and every move counted against us - a
// customer's own "Thursday instead", and a pick-up date typed wrong at booking and corrected a minute later, alike.
describe("who asked for a move of the promised day (Test Council S9-Q1)", () => {
  const booked = new Date("2026-11-02T08:00:00Z");
  const state = (over: Partial<PromiseState> = {}): PromiseState => ({
    scope: "FTL",
    promisedDate: "2026-11-04",
    promisedTime: null,
    firstPromisedDate: "2026-11-04",
    firstPromisedTime: null,
    promiseChanges: [],
    bookedAt: booked,
    ...over,
  });
  const next = { date: "2026-11-06", time: null, final: true };

  it("a move with no cause, ours or the haulier's keeps the first promise: it counts", () => {
    for (const cause of [null, "US", "HAULIER"] as const) {
      const out = promiseMove(state(), next, "Goods not ready", "Jana", new Date("2026-11-03T09:00:00Z"), cause);
      expect(out.firstPromisedDate).toBeUndefined();
      expect(out.promiseChanges).toHaveLength(1);
      expect(out.promiseChanges![0]).toMatchObject({ from: "2026-11-04", to: "2026-11-06", reason: "Goods not ready" });
      expect(out.promiseChanges![0]!.resetsFirst ?? false).toBe(false);
    }
    // No cause sent: the change is stored as it always was, without the new fields.
    expect(promiseMove(state(), next, "Goods not ready", "Jana", new Date("2026-11-03T09:00:00Z")).promiseChanges![0]).not.toHaveProperty("cause");
  });

  it("the customer's move makes a new first promise; the move stays in the list with its reason", () => {
    const out = promiseMove(state(), next, "Customer asked for Thursday", "Jana", new Date("2026-11-03T09:00:00Z"), "CUSTOMER");
    expect(out).toMatchObject({ firstPromisedDate: "2026-11-06", firstPromisedTime: null });
    expect(out.promiseChanges![0]).toMatchObject({ cause: "CUSTOMER", resetsFirst: true, reason: "Customer asked for Thursday", toldAt: null });
  });

  it("a booking mistake put right the same Prague day makes a new first promise; on a later day it counts", () => {
    const sameDay = promiseMove(state(), next, "Wrong date typed", "Jana", new Date("2026-11-02T20:30:00Z"), "CORRECTION");
    expect(sameDay).toMatchObject({ firstPromisedDate: "2026-11-06" });
    expect(sameDay.promiseChanges![0]).toMatchObject({ cause: "CORRECTION", resetsFirst: true });
    // 23:30 UTC on the 2nd is already the 3rd in Prague.
    const nextDay = promiseMove(state(), next, "Wrong date typed", "Jana", new Date("2026-11-02T23:30:00Z"), "CORRECTION");
    expect(nextDay.firstPromisedDate).toBeUndefined();
    expect(nextDay.promiseChanges![0]).toMatchObject({ cause: "CORRECTION", resetsFirst: false });
  });

  it("still asks for the reason, and takes only the four causes", () => {
    expect(() => promiseMove(state(), next, "", "Jana", new Date(), "CUSTOMER")).toThrow(PROMISE_REASON_NEEDED);
    expect(cleanPromiseCause(undefined)).toBeNull();
    expect(cleanPromiseCause("")).toBeNull();
    expect(cleanPromiseCause("CUSTOMER")).toBe("CUSTOMER");
    expect(() => cleanPromiseCause("WEATHER")).toThrow(PROMISE_CAUSE_UNKNOWN);
  });
});

// Test Council S9-Q3 (c): "we come tomorrow" at the haulier's own wish made a late pick-up "on time".
describe("the pick-up day a haulier's order is measured by (Test Council S9-Q3)", () => {
  const first = { at: "2026-11-02T08:00:00.000Z", loadOn: "2026-11-03", measuredLoadOn: "2026-11-03" };
  const change = (cause?: "CUSTOMER" | "US" | "HAULIER" | "CORRECTION") =>
    ({ at: "2026-11-02T12:00:00.000Z", by: "Jana", from: "2026-11-04", fromTime: null, to: "2026-11-05", toTime: null, reason: "x", toldAt: null, toldBy: null, ...(cause ? { cause } : {}) });

  it("the first order's day; the same day again on a re-send", () => {
    expect(measuredLoadDay(null, "2026-11-03", [])).toBe("2026-11-03");
    expect(measuredLoadDay(first, "2026-11-03", [change("CUSTOMER")])).toBe("2026-11-03");
  });

  it("keeps the first day when the haulier asked to come later; starts anew when anyone else moved it", () => {
    expect(measuredLoadDay(first, "2026-11-04", [change("HAULIER")])).toBe("2026-11-03");
    expect(measuredLoadDay(first, "2026-11-04", [change("CUSTOMER")])).toBe("2026-11-04");
    expect(measuredLoadDay(first, "2026-11-04", [change("US")])).toBe("2026-11-04");
    expect(measuredLoadDay(first, "2026-11-04", [change()])).toBe("2026-11-04");
    // The haulier's and the customer's moves since the last order: not only the haulier's.
    expect(measuredLoadDay(first, "2026-11-05", [change("HAULIER"), change("CUSTOMER")])).toBe("2026-11-05");
    // A move before the order it follows does not count.
    expect(measuredLoadDay({ ...first, at: "2026-11-02T13:00:00.000Z" }, "2026-11-04", [change("HAULIER")])).toBe("2026-11-04");
    // An order copy kept before these days were stored: the day this order says.
    expect(measuredLoadDay({ at: first.at }, "2026-11-04", [change("HAULIER")])).toBe("2026-11-04");
  });
});

// Review 4, B minor 4: an Edit after the send clears the haulier's confirmation; the scorecard then lost it.
describe("a confirmation our own change clears is kept on the order it confirmed (Review 4, B minor 4)", () => {
  const copyOf = (over: Record<string, unknown> = {}) => ({ id: "c1", at: "2026-11-02T08:00:00.000Z", by: "Jana", fileName: "o.pdf", storageKey: "k", sha256: "0", sizeBytes: 1, ...over });

  it("marks the last order sent with the confirmation about to be cleared; nothing without a confirmation or a copy", async () => {
    const { keepingConfirmation } = await import("../lib/orderCopies");
    const at = new Date("2026-11-02T10:00:00Z");
    expect(keepingConfirmation({ orderCopies: [copyOf(), copyOf({ id: "c2" })], confirmedAt: at })).toEqual({
      orderCopies: [copyOf(), copyOf({ id: "c2", confirmedAt: "2026-11-02T10:00:00.000Z" })],
    });
    expect(keepingConfirmation({ orderCopies: [copyOf()], confirmedAt: null })).toEqual({});
    expect(keepingConfirmation({ orderCopies: [], confirmedAt: at })).toEqual({});
    // Already kept on that order: not written over.
    expect(keepingConfirmation({ orderCopies: [copyOf({ confirmedAt: "2026-11-02T09:00:00.000Z" })], confirmedAt: at })).toEqual({});
  });
});
