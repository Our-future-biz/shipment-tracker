import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  agreedPriceChanged,
  attentionReasons,
  cleanFields,
  cleanPin,
  consignmentStatus,
  formatTruckingRef,
  marginOf,
  approvalCovers,
  normalisePlate,
  stampRefusal,
  stampTime,
  transportOrderRefusal,
  tripStatus,
  truckingRefYear,
  voidRefusal,
  type ConsignmentFacts,
} from "../lib/consignmentRules";
import { hashToken, linkExpiry, looksLikeToken, newToken, tokenMatches } from "../lib/haulierToken";
import { load, stop } from "./truckingFakes";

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
    expect(stampTime(null, now)).toBe(now);
    expect(stampTime("2026-10-09T10:00:00Z", now).toISOString()).toBe("2026-10-09T10:00:00.000Z");
    expect(() => stampTime("2026-10-08T09:00:00Z", now)).toThrow(/7 days/);
    expect(() => stampTime("2026-10-15T11:00:00Z", now)).toThrow(/future/);
    expect(() => stampTime("yesterday", now)).toThrow();
  });
});

describe("margin, gates and attention", () => {
  const floor = { percent: 8, minAmountCzk: 300 };
  it("is below the floor under the percent or the minimum amount", () => {
    expect(marginOf(12000, 9000, floor)).toEqual({ marginCzk: 3000, marginPercent: 25, belowFloor: false });
    expect(marginOf(10000, 9500, floor).belowFloor).toBe(true);
    expect(marginOf(2000, 1750, floor).belowFloor).toBe(true);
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
    expect(transportOrderRefusal({ ...ok, haulierBlockIssues: ["Insurance expired"] })).toBe("Bravo cannot be used: Insurance expired");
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
    expect(attentionReasons(delivered, "2026-10-15", now)).toEqual(["POD missing for more than 2 days"]);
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

    it("sees a no-show the same day: from the end of the window, else the pick-up time and two hours, else 16:00", () => {
      const confirmed = { ...base, status: "CONFIRMED" as const, pickupDate: "2026-10-16", confirmedAt: friday, scope: "FTL" as const };
      expect(attentionReasons(confirmed, "2026-10-16", friday)).toEqual([]);
      expect(attentionReasons(confirmed, "2026-10-16", t("2026-10-16T14:00:00Z"))).toEqual(["No pick-up stamped by 16:00 today"]);
      expect(attentionReasons({ ...confirmed, pickupTime: "08:00" }, "2026-10-16", friday)).toEqual(["No pick-up stamped by 10:00 today"]);
      expect(attentionReasons({ ...confirmed, pickupWindowTo: "2026-10-16T08:30:00Z" }, "2026-10-16", friday)).toEqual(["No pick-up stamped by 10:30 today"]);
      expect(attentionReasons({ ...confirmed, pickupWindowTo: "2026-10-16T12:00" }, "2026-10-16", friday)).toEqual([]);
    });

    it("is late on the day once the Express hour has passed (R5 · S2)", () => {
      const express = { ...base, status: "PICKED_UP" as const, pickupDate: "2026-10-15", pickedUpAt: friday, promisedDate: "2026-10-16", promisedTime: "10:00" };
      // 11:00 Prague
      expect(attentionReasons(express, "2026-10-16", friday)).toEqual(["Late: promised today by 10:00, not delivered"]);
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
      expect(attentionReasons(onRoad, "2026-10-16", friday)).toEqual(["Late: promised Thu 15.10., not delivered"]);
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
    // ADR goes FTL only in the pilot (D28).
    expect(() => cleanFields({ ...fields, scope: "LTL", load: load({ adr: true, adrUn: "1203", adrClass: "3", ...doc }) })).toThrow(/FTL only/);
    expect(() => cleanFields({ ...fields, pickup: stop({ postcode: "1100" }) })).toThrow(/postcode/);
    expect(cleanFields({ ...fields, delivery: stop({ country: "de", postcode: "10115" }) }).delivery).toMatchObject({ country: "DE", postcode: "10115" });
    expect(() => cleanFields({ ...fields, serviceLevel: null })).toThrow(/service level/);
    expect(() => cleanFields({ ...fields, price: { source: "QUOTE" } })).toThrow(/quote number/);
  });

  it("plates upper case without spaces; a PIN of 4 to 8 digits", () => {
    expect(normalisePlate(" 1ab 23-45 ")).toBe("1AB2345");
    expect(cleanPin(null)).toBeNull();
    expect(cleanPin(" 004211 ")).toBe("004211");
    expect(() => cleanPin("12a4")).toThrow();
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
