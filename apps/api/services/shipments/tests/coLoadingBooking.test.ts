import { describe, expect, it, vi } from "vitest";

// A pure rule the box reads its marks by shares a file with refusals.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { AgentBookingInput, BoxWaitingBooking } from "../interfaces/interfaces";
import { boxFillOf, boxUtilization } from "../lib/boxUtilization";
import { bookingClosed, bookingWords, checkBooking, notCountedWhy } from "../lib/coLoadingBooking";
import { sailingRemovalRefusal } from "../lib/coLoadingSailing";
import { containerCapacity } from "../../../lib/containerCapacity";

const input = (more: Partial<AgentBookingInput> = {}): AgentBookingInput => ({ shipper: " Shanghai  Tools ", consignee: "Praha Trade", reference: "", cargoDescription: "", colli: 4, weightKg: 1200, volumeCbm: 5.5, dangerous: false, adrUn: "", adrClass: "", charges: [], ...more });
const revenue = { type: "revenue" as const, what: "Ocean freight", amount: 1250.5, currency: "usd" };
const error = (r: ReturnType<typeof checkBooking>) => ("error" in r ? r.error : "");

describe("a handling agent's booking", () => {
  it("is kept trimmed and rounded as it is stored", () => {
    expect(checkBooking("nominated", input({ weightKg: 1200.04, volumeCbm: 5.50049 }))).toMatchObject({ fields: { shipper: "Shanghai Tools", weightKg: 1200, volumeCbm: 5.5, charges: [] } });
  });

  it("needs its parties, but not when it names one of our shipments", () => {
    expect(error(checkBooking("nominated", input({ shipper: " " })))).toBe("Give the shipper.");
    expect(error(checkBooking("nominated", input({ consignee: "" })))).toBe("Give the consignee.");
    expect(error(checkBooking("nominated", input({ shipper: "", consignee: "" }), true))).toBe("");
  });

  it("needs all three figures, and one that would be kept as 0 is none", () => {
    for (const colli of [0, 1.5, Number.NaN, -1]) expect(error(checkBooking("nominated", input({ colli })))).toMatch(/colli/);
    for (const weightKg of [0, 0.04, Number.NaN, -5, 1e9]) expect(error(checkBooking("nominated", input({ weightKg })))).toMatch(/weight/);
    for (const volumeCbm of [0, 0.0004, Number.NaN, 1e6]) expect(error(checkBooking("nominated", input({ volumeCbm })))).toMatch(/volume/);
  });

  it("names dangerous goods by UN number and class, and drops them when it is not dangerous", () => {
    expect(checkBooking("nominated", input({ dangerous: true, adrUn: "UN 1263", adrClass: "3" }))).toMatchObject({ fields: { adrUn: "1263", adrClass: "3" } });
    expect(error(checkBooking("nominated", input({ dangerous: true, adrUn: "12", adrClass: "3" })))).toMatch(/UN number/);
    expect(error(checkBooking("nominated", input({ dangerous: true, adrUn: "1263", adrClass: "paint" })))).toMatch(/class/);
    expect(checkBooking("nominated", input({ adrUn: "1263", adrClass: "3" }))).toMatchObject({ fields: { dangerous: false, adrUn: "", adrClass: "" } });
  });

  it("needs revenue, collectables or both when routed, and takes none when nominated", () => {
    expect(error(checkBooking("routed", input()))).toBe("A routed shipment needs its revenue, its collectables or both.");
    expect(error(checkBooking("nominated", input({ charges: [revenue] })))).toMatch(/routed shipments only/);
    expect(checkBooking("routed", input({ charges: [revenue, { type: "collectable", what: "Origin charges", amount: 300, currency: "EUR" }] }))).toMatchObject({ fields: { charges: [{ ...revenue, currency: "USD" }, { type: "collectable", amount: 300 }] } });
  });

  it("refuses an amount without its purpose, its currency or a real figure", () => {
    const one = (more: object) => error(checkBooking("routed", input({ charges: [{ ...revenue, ...more }] })));
    expect(one({ what: " " })).toMatch(/what the amount is for/);
    expect(one({ currency: "XYZ" })).toMatch(/currency/);
    expect(one({ type: "profit" })).toMatch(/either revenue or a collectable/);
    for (const amount of [0, -1, Number.NaN, 1e12, 1.234]) expect(one({ amount }), String(amount)).not.toBe("");
    expect(error(checkBooking("routed", input({ charges: Array.from({ length: 11 }, () => revenue) })))).toMatch(/at most 10/);
  });

  it("is made and changed on an open sailing only", () => {
    expect(bookingClosed("open")).toBeNull();
    for (const stage of ["closed", "departed", "arrived", "devanned"]) expect(bookingClosed(stage)).toMatch(/closed for cargo/);
  });

  it("takes no room once its shipment is on a sailing or cancelled, nor once the sailing left", () => {
    const b = { shipmentId: "s", shipmentGone: false, onSailingId: null };
    const at = (stage: string, more = {}) => notCountedWhy({ id: "here", stage }, { ...b, ...more });
    expect([at("open"), at("closed"), notCountedWhy({ id: "here", stage: "open" }, { shipmentId: null, shipmentGone: false, onSailingId: null })]).toEqual([null, null, null]);
    expect(at("departed")).toBe("The sailing has left");
    expect(at("open", { shipmentGone: true })).toBe("The shipment was cancelled");
    expect(at("open", { onSailingId: "here" })).toMatch(/in this box/);
    expect(at("open", { onSailingId: "there" })).toMatch(/another sailing/);
  });

  it("stands in the history without its money, and keeps a sailing from being removed", () => {
    expect(bookingWords("made", "routed", { shipper: "Tools", colli: 4, weightKg: 1200, volumeCbm: 5.5 })).toBe("Agent booking made: routed, Tools, 4 colli, 1,200 kg, 5.5 cbm");
    const empty = { linkedShipments: 0, costedContainers: [] };
    expect(sailingRemovalRefusal({ ...empty, waitingBookings: 0 }, true)).toBeNull();
    expect(sailingRemovalRefusal({ ...empty, waitingBookings: 2 }, true)).toEqual({ refused: "This sailing has 2 bookings of its handling agent waiting: they have to be withdrawn first." });
  });
});

describe("a box with bookings waiting", () => {
  const capacity = containerCapacity("40' HC", 0.85);
  const planning = { planningPct: 85, inlandWeightKg: null, containers: 1 };
  const booking: BoxWaitingBooking = { id: "b", kind: "nominated", jobNumber: "", shipper: "", consignee: "", reference: "", colli: 2, weightKg: 1000, volumeCbm: 10, freightTons: 10, dangerous: false, adr: "", bookedByName: "" };

  it("has less room by them, while its shipments and their totals stay as they are", () => {
    const [empty, booked] = [boxUtilization("40' HC", capacity, [], planning), boxUtilization("40' HC", capacity, [], planning, [booking])];
    expect(booked.volume).toMatchObject({ used: 10, waiting: 10, free: Math.round((empty.volume!.free - 10) * 1000) / 1000 });
    expect(booked.weight).toMatchObject({ used: 1000, waiting: 1000 });
    expect(booked.totals).toEqual(empty.totals);
    expect(booked.limitedBy).toBe("volume");
    expect(boxFillOf(booked)).toMatchObject({ shipments: 0, waiting: 1 });
    expect(empty.waiting).toBeUndefined();
    expect(empty.volume!.waiting).toBeUndefined();
  });
});
