import { describe, expect, it, vi } from "vitest";

// A pure rule the box reads its marks by shares a file with refusals.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { AgentBookingInput, BoxWaitingBooking } from "../interfaces/interfaces";
import { boxFigures, boxFillOf, boxUtilization } from "../lib/boxUtilization";
import { acceptRoleRefusal, bookingClosed, bookingWords, checkBooking, declaredGoods, notCountedWhy, acceptRefusal, refusalReasonProblem, shipmentOfBooking } from "../lib/coLoadingBooking";
import { sailingRemovalRefusal } from "../lib/coLoadingSailing";
import { containerCapacity } from "../../../lib/containerCapacity";

const input = (more: Partial<AgentBookingInput> = {}): AgentBookingInput => ({ shipper: " Shanghai  Tools ", consignee: "Praha Trade", reference: "", cargoDescription: "", colli: 4, weightKg: 1200, volumeCbm: 5.5, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [], ...more });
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
    expect(checkBooking("nominated", input({ dangerous: true, adrUn: "UN 1263", adrClass: "3", adrProperName: " Paint ", adrPackingGroup: "II" }))).toMatchObject({ fields: { adrUn: "1263", adrClass: "3", adrProperName: "Paint", adrPackingGroup: "II" } });
    const goods = { dangerous: true, adrUn: "1263", adrClass: "3", adrProperName: "Paint", adrPackingGroup: "none" };
    expect(checkBooking("nominated", input(goods))).toMatchObject({ fields: { adrPackingGroup: "none" } });
    expect(error(checkBooking("nominated", input({ ...goods, adrProperName: " " })))).toMatch(/proper shipping name/);
    for (const adrPackingGroup of ["", "IV", "ii"]) expect(error(checkBooking("nominated", input({ ...goods, adrPackingGroup }))), adrPackingGroup).toMatch(/packing group/);
    expect(error(checkBooking("nominated", input({ dangerous: true, adrUn: "12", adrClass: "3" })))).toMatch(/UN number/);
    expect(error(checkBooking("nominated", input({ dangerous: true, adrUn: "1263", adrClass: "paint" })))).toMatch(/class/);
    expect(checkBooking("nominated", input({ adrUn: "1263", adrClass: "3", adrProperName: "Paint", adrPackingGroup: "II" }))).toMatchObject({ fields: { dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "" } });
  });

  it("asks a page from before dangerous goods had to be said to reload", () => {
    for (const old of [{ adrProperName: undefined }, { adrPackingGroup: undefined }]) expect(error(checkBooking("nominated", input(old)))).toMatch(/reload it/);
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
    const at = (stage: string, departureDate: string | null = null) => bookingClosed({ stage, departureDate }, "2026-12-31");
    expect([at("open"), at("open", "2026-12-31"), at("open", "2027-01-05")]).toEqual([null, null, null]);
    expect(at("open", "2026-12-30")).toMatch(/departure date of this sailing has passed/);
    for (const stage of ["closed", "departed", "arrived", "devanned"]) expect(at(stage)).toMatch(/closed for cargo/);
  });

  it("is accepted by a manager when routed, by anyone when nominated", () => {
    expect(acceptRoleRefusal("routed", false)).toMatch(/Only a manager/);
    expect([acceptRoleRefusal("routed", true), acceptRoleRefusal("nominated", false)]).toEqual([null, null]);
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
    expect(sailingRemovalRefusal({ ...empty, waitingBookings: 2 }, true)).toEqual({ refused: "This sailing has 2 bookings of its handling agent waiting: accept or refuse them first." });
    expect(sailingRemovalRefusal({ ...empty, waitingBookings: 1 }, true)).toEqual({ refused: "This sailing has 1 booking of its handling agent waiting: accept or refuse it first." });
  });

  it("puts the dangerous goods its agent declared on our shipment where it is known which line they are, and never over others", () => {
    const b = { dangerous: true, adrUn: "1263", adrClass: "3" };
    const line = (adrUn = "", adrClass = "") => ({ adrUn, adrClass });
    expect(declaredGoods({ ...b, dangerous: false }, [])).toBe("none");
    // The same named already, however it was typed there; a line that names the UN alone is no other goods.
    for (const same of [line("1263", "3"), line("UN 1263", "3"), line("un1263")]) expect(declaredGoods(b, [line(), same])).toBe("none");
    expect([declaredGoods(b, []), declaredGoods(b, [line()])]).toEqual(["write", "write"]);
    expect(declaredGoods(b, [line(), line()])).toBe("mark");
    for (const other of [line("1950", "2"), line("1263", "8"), line("", "3")]) expect(declaredGoods(b, [line(), other])).toBe("differs");
  });
});

describe("a box with bookings waiting", () => {
  const capacity = containerCapacity("40' HC", 0.85);
  const planning = { planningPct: 85, inlandWeightKg: null, containers: 1 };
  const booking: BoxWaitingBooking = { id: "b", kind: "nominated", jobNumber: "", shipper: "", consignee: "", reference: "", colli: 2, weightKg: 1000, volumeCbm: 10, freightTons: 10, dangerous: false, adr: "", dangerousStated: true, bookedByName: "" };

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

describe("our people's answer", () => {
  const b = { kind: "routed", agentCustomerId: "agent-1", shipper: "Tools", consignee: "Trade", reference: " R1 ", cargoDescription: "Pumps", colli: 4, weightKg: 1200.5, volumeCbm: 5.125, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [] };
  const service = { serviceName: "CNSHA-HAM", mode: "sea_lcl", direction: "import" };
  const sailing = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Prague" };

  it("needs a reason to refuse, and to accept once the sailing is closed for cargo; none is accepted once it left", () => {
    expect(refusalReasonProblem("  ")).toMatch(/Say why/);
    expect(refusalReasonProblem("x".repeat(301))).toMatch(/300/);
    expect(refusalReasonProblem("The box is full")).toBeNull();
    expect(acceptRefusal("open", undefined)).toBeNull();
    expect(acceptRefusal("closed", " ")).toMatch(/closed for cargo/);
    expect(acceptRefusal("closed", "Agreed")).toBeNull();
    for (const stage of ["departed", "arrived", "devanned"]) expect(acceptRefusal(stage, "Agreed")).toMatch(/has left/);
  });

  it("makes routed cargo a shipment the agent's company pays, with the agent's figures", () => {
    expect(shipmentOfBooking(b, service, sailing)).toEqual({
      tradeDirection: "Import", freightMode: "Sea Freight", loadType: "Consolidation", department: "Operation Department", serviceName: "CNSHA-HAM",
      pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Prague", shipper: "Tools", consignee: "Trade", cargoDescription: "Pumps",
      pcs: "4", totalWeightTons: "1.2005", totalVolumeCbm: "5.125", dangerous: "No", agentId: "agent-1", customerId: "agent-1", customerReference: "R1",
    });
  });

  it("leaves the customer of nominated cargo empty, and keeps the UN number and class", () => {
    const made = shipmentOfBooking({ ...b, kind: "nominated", dangerous: true, adrUn: "1263", adrClass: "3", adrProperName: "Paint", adrPackingGroup: "II" }, { ...service, direction: "export" }, sailing);
    expect(made).toMatchObject({ tradeDirection: "Export", agentId: "agent-1", personalReference: "Agent ref. R1", dangerous: "Yes", cargoDimensions: [{ adrUn: "1263", adrClass: "3", adrPackingGroup: "II" }], cargoDescription: "Pumps\nDangerous goods: UN 1263 Paint · class 3 · PG II" });
    // Goods without a packing group: said so, and the shipment keeps none.
    expect(shipmentOfBooking({ ...b, dangerous: true, adrUn: "1950", adrClass: "2.1", adrProperName: "Aerosols", adrPackingGroup: "none" }, service, sailing)).toMatchObject({ cargoDescription: "Pumps\nDangerous goods: UN 1950 Aerosols · class 2.1", cargoDimensions: [{ adrPackingGroup: null }] });
    expect(made).not.toHaveProperty("customerId");
  });

  // The box must say the same before and after: the line that carries the UN number must not take the typed totals' place.
  it("counts in the box what the booking counted, dangerous or not", () => {
    for (const dangerous of [false, true]) {
      const made = shipmentOfBooking({ ...b, dangerous, adrUn: dangerous ? "1263" : "", adrClass: dangerous ? "3" : "" }, service, sailing);
      expect(boxFigures({ pcs: made.pcs, totalWeightTons: made.totalWeightTons, totalVolumeCbm: made.totalVolumeCbm, cargoDimensions: made.cargoDimensions ?? [], containers: [], freightMode: made.freightMode } as never)).toMatchObject({ colli: 4, weightKg: 1200.5, volumeCbm: 5.125 });
    }
  });
});
