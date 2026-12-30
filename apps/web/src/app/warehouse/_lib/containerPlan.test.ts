import { describe, expect, it } from "vitest";
import {
  addBlocked,
  cancelledFirstHouse,
  candidateCancelled,
  offeredPicks,
  countedHouses,
  tickNewMatches,
  DRY_BOX_CAPACITY,
  dryBoxCapacityText,
  fillTip,
  EQUIPMENT_TYPES,
  containerKind,
  containerStampBlocked,
  containerStampWrites,
  dropHouse,
  fillPct,
  fillTone,
  moveHouse,
  nextContainerStamp,
  LEGACY_HOUSE,
  openHouses,
  planCandidates,
  houseMatch,
  housePapers,
  matchedFirst,
  matchingText,
  positionsUnknown,
  yardDays,
  planTotals,
  strippingComplete,
  tallyBlocked,
  tallyExempt,
} from "./containerPlan";
import { containerCapacity } from "../../../../../api/lib/containerCapacity";

type M = Parameters<typeof addBlocked>[0] & { id: string; pod: string; etd: string; positionRef: string; gateRef: string };
const T = "2026-10-14T08:00:00.000Z";
const mv = (over: Partial<M> = {}): M => ({
  id: "m1",
  visit: "příjem",
  handling: "Export",
  gateIn: T,
  expReceipt: T,
  impRelease: null,
  leftAt: null,
  receivedAt: null,
  archivedAt: null,
  openExceptions: 0,
  overridden: false,
  container: null,
  pod: "DEHAM",
  etd: "2026-10-20",
  positionRef: "WCZ2026000001",
  gateRef: "G1",
  ...over,
});
const inContainer = (id: string, number: string) =>
  ({ id, number, equipment: "", direction: "Loading", kind: "export", status: "Planning", seal: "", gateInAt: null, gateOutAt: null, stuffedAt: null, stuffedBy: "", tallyOutcome: "", tallyPieces: null, tallyCondition: "", tallyLocation: "", tickedAt: null, tickedBy: "", tallyRequired: false }) as const;

describe("who may be added", () => {
  it("export containers take inbound cargo received in the warehouse, not on hold, not left", () => {
    expect(containerKind("Loading")).toBe("export");
    expect(addBlocked(mv(), "Loading")).toBeNull();
    expect(addBlocked(mv({ visit: "výdej" }), "Loading")).toMatch(/Outbound/);
    expect(addBlocked(mv({ expReceipt: null }), "Loading")).toMatch(/Not received/);
    // Domestic cargo's gate-in is its receipt (WC-1284).
    expect(addBlocked(mv({ handling: "Domestic", expReceipt: null }), "Loading")).toBeNull();
    expect(addBlocked(mv({ handling: "Domestic", expReceipt: null, gateIn: null }), "Loading")).toMatch(/Not received/);
    expect(addBlocked(mv({ leftAt: T }), "Loading")).toMatch(/left/);
    expect(addBlocked(mv({ openExceptions: 1 }), "Loading")).toMatch(/On hold/);
    expect(addBlocked(mv({ openExceptions: 1, overridden: true }), "Loading")).toBeNull();
    expect(addBlocked(mv({ archivedAt: T }), "Loading")).toBe("Archived");
  });

  it("import containers take outbound cargo not received yet", () => {
    expect(containerKind("Unloading")).toBe("import");
    expect(addBlocked(mv({ visit: "výdej", expReceipt: null }), "Unloading")).toBeNull();
    expect(addBlocked(mv({ visit: "výdej", receivedAt: T }), "Unloading")).toMatch(/Already received/);
    expect(addBlocked(mv(), "Unloading")).toMatch(/Inbound/);
  });

  it("a position is in at most one container", () => {
    expect(addBlocked(mv({ container: inContainer("c2", "MSKU1234565") }), "Loading", "c1")).toBe("In container MSKU1234565");
    expect(addBlocked(mv({ container: inContainer("c1", "MSKU1234565") }), "Loading", "c1")).toBe("Already in this container");
  });

  it("offers candidates by POD, then ETD, then ref", () => {
    const list = [
      mv({ id: "a", pod: "USNYC", etd: "2026-10-18", positionRef: "WCZ2026000003" }),
      mv({ id: "b", pod: "DEHAM", etd: "2026-10-25", positionRef: "WCZ2026000002" }),
      mv({ id: "c", pod: "DEHAM", etd: "2026-10-21", positionRef: "WCZ2026000009" }),
      mv({ id: "d", pod: "DEHAM", etd: "2026-10-21", positionRef: "WCZ2026000001" }),
      mv({ id: "e", expReceipt: null }),
    ];
    expect(planCandidates(list, "Loading").map((m) => m.id)).toEqual(["d", "c", "b", "a"]);
  });
});

describe("totals against the capacity", () => {
  // The capacity is the server's (Owl Council 2, M11: one table for the warehouse and Co-Loading):
  // a 40' HC planned to 85 % of its 76.4 cbm takes 64.9 cbm and 26,200 kg.
  const hc = { capacityCbm: 64.9, capacityKg: 26_200 };
  it("adds up the houses and the fill of the container", () => {
    const t = planTotals(hc, [
      { pieces: 10, kg: 13_100, cbm: 32.45 },
      { pieces: 2, kg: 0, cbm: 0 },
    ]);
    expect(t).toMatchObject({ pieces: 12, kg: 13_100, cbm: 32.45, capacityCbm: 64.9, capacityKg: 26_200, fillCbmPct: 50, fillKgPct: 50, overCapacity: false });
    expect(fillPct(t)).toBe(50);
  });
  it("warns over capacity by volume or weight", () => {
    // 70 cbm fits the inside of a 40' HC, and is over what it is planned to.
    expect(planTotals(hc, [{ pieces: 1, kg: 1000, cbm: 70 }]).overCapacity).toBe(true);
    expect(planTotals(hc, [{ pieces: 1, kg: 27_000, cbm: 10 }]).overCapacity).toBe(true);
    expect(fillTone(101)).toBe("bg-red-500");
    expect(fillTone(95)).toBe("bg-amber-500");
    expect(fillTone(40)).toBe("bg-indigo-500");
  });
  // User council W20: reefers, the 40' open top and the 20' flat rack can be chosen - by the app's own type names.
  it("offers the app's container types, reefers, open tops and flat racks too", () => {
    expect(EQUIPMENT_TYPES).toEqual(["20' DC", "40' DC", "40' HC", "45' HQ", "20' RF", "40' HRF", "20' OT", "40' OT", "20' FR", "40' FR"]);
    // A flat rack has no volume: it fills by weight only.
    expect(planTotals({ capacityCbm: null, capacityKg: 31_250 }, [{ pieces: 1, kg: 34_375, cbm: 40 }])).toMatchObject({ fillCbmPct: null, fillKgPct: 110, overCapacity: true });
  });
  it("knows no fill for a type the server has no capacity for", () => {
    const t = planTotals({ capacityCbm: null, capacityKg: null }, [{ pieces: 1, kg: 1, cbm: 1 }]);
    expect(t.capacityCbm).toBeNull();
    expect(fillPct(t)).toBeNull();
  });
});

describe("house order", () => {
  it("moves a house up and down, and drops one before another", () => {
    expect(moveHouse(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveHouse(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(dropHouse(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(dropHouse(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
    expect(dropHouse(["a", "b"], "a", "a")).toEqual(["a", "b"]);
  });
});

type C = Parameters<typeof containerStampBlocked>[0];
const house = (over: Partial<C["positions"][number]> = {}) => ({ movementId: "m", stuffedAt: null, tallyOutcome: "", addedBy: "Clerk", visit: "výdej", ...over }) as C["positions"][number];
const ctr = (over: Partial<C> = {}): C => ({ direction: "Unloading", gateInAt: null, strippingStartedAt: null, closedAt: null, gateOutAt: null, positions: [], ...over });

describe("container stamps in strict order", () => {
  it("import: gate-in, start stripping, gate-out once every house is accounted for", () => {
    expect(nextContainerStamp(ctr())).toBe("gateIn");
    expect(containerStampBlocked(ctr(), "strippingStart")).toMatch(/gate-in first/);
    const arrived = ctr({ gateInAt: T, positions: [house(), house({ tallyOutcome: "received" })] });
    expect(nextContainerStamp(arrived)).toBe("strippingStart");
    expect(containerStampBlocked(arrived, "gateOut")).toMatch(/1 house not accounted for/);
    expect(openHouses(arrived)).toHaveLength(1);
    const done = ctr({ gateInAt: T, strippingStartedAt: T, positions: [house({ tallyOutcome: "short" }), house({ tallyOutcome: "received" })] });
    expect(strippingComplete(done)).toBe(true);
    expect(containerStampBlocked(done, "gateOut")).toBeNull();
    expect(containerStampBlocked(done, "close")).toMatch(/Only an export/);
  });

  it("import: an empty container needs the start of stripping; old register links are not tallied", () => {
    expect(containerStampBlocked(ctr({ gateInAt: T }), "gateOut")).toMatch(/Start the stripping first/);
    expect(containerStampBlocked(ctr({ gateInAt: T, strippingStartedAt: T }), "gateOut")).toBeNull();
    const legacy = ctr({ gateInAt: T, positions: [house({ addedBy: LEGACY_HOUSE })] });
    expect(openHouses(legacy)).toHaveLength(0);
    expect(strippingComplete(legacy)).toBe(false);
    expect(containerStampBlocked(legacy, "gateOut")).toBeNull();
    expect(tallyExempt(house({ addedBy: LEGACY_HOUSE }), "Unloading")).toMatch(/old container register/);
    expect(tallyExempt(house({ visit: "příjem" }), "Unloading")).toMatch(/Inbound cargo/);
    expect(tallyExempt(house(), "Unloading")).toBeNull();
  });

  it("export: gate-in, close with something stuffed, then gate-out", () => {
    const planned = ctr({ direction: "Loading", positions: [house()] });
    expect(containerStampBlocked(planned, "close")).toMatch(/gate-in first/);
    const atDock = { ...planned, gateInAt: T };
    expect(nextContainerStamp(atDock)).toBe("close");
    expect(containerStampBlocked(atDock, "close")).toMatch(/Nothing is stuffed/);
    expect(containerStampBlocked(atDock, "gateOut")).toMatch(/Close the stuffing/);
    const stuffed = { ...atDock, positions: [house({ stuffedAt: T }), house()] };
    expect(containerStampBlocked(stuffed, "close")).toBeNull();
    expect(nextContainerStamp({ ...stuffed, closedAt: T })).toBe("gateOut");
    expect(nextContainerStamp({ ...stuffed, closedAt: T, gateOutAt: T })).toBeNull();
  });

  it("says what the export gate-out writes to the shipments", () => {
    const c = { direction: "Loading", plate: "", positions: [house({ stuffedAt: T }), house()] };
    const text = containerStampWrites(c, "gateOut", "4AB 1234");
    expect(text).toMatch(/1 stuffed house leaves the warehouse/);
    expect(text).toMatch(/released date and the truck plate 4AB 1234/);
    expect(text).toMatch(/1 planned house not stuffed stays/);
    expect(containerStampWrites(c, "gateIn")).toMatch(/Nothing is written/);
  });
});

// Owl Council 2, L8: houses were picked one by one, by customer name.
describe("positions that belong in the box by their papers", () => {
  const box = { number: "MSKU 123 456-5", mblNumber: "MEDU1234567" };
  const pos = (id: string, containerNumber = "", mblNumber = "") => ({ id, containerNumber, mblNumber });

  it("match first by the container's Master Job line (Owl Council 2, L7)", () => {
    const fromMj = { ...box, fromMasterJob: { line: { shipmentIds: ["s1"] } } };
    expect(houseMatch(fromMj, { shipmentId: "s1" })).toBe("masterJob");
    expect(houseMatch({ ...box, fromMasterJob: { line: null } }, { shipmentId: "s1" })).toBeNull();
  });

  // (The test above pinned such a shipment as "container", ticked: changed for MJ30-2577 - it was taken off the master job.)
  it("marks a shipment with the container's number that is not on the master job, and does not tick it", () => {
    const off = { id: "p2", shipmentId: "s2", containerNumber: "MSKU1234565" };
    const read = { ...box, fromMasterJob: { line: { shipmentIds: ["s1"] }, now: {} } };
    expect(houseMatch(read, off)).toBe("offMasterJob");
    // The master job was read and no longer lists the container at all.
    expect(houseMatch({ ...box, fromMasterJob: { line: null, now: {} } }, off)).toBe("offMasterJob");
    // It could not be read: the number counts, as for a box made by hand and a record with no shipment.
    expect(houseMatch({ ...box, fromMasterJob: { line: null, now: null } }, off)).toBe("container");
    expect(houseMatch(read, { containerNumber: "MSKU1234565" })).toBe("container");
    expect(matchedFirst(read, [off, { id: "p1", shipmentId: "s1" }])).toMatchObject({ rows: [{ id: "p2" }, { id: "p1" }], matching: ["p1"] });
  });

  it("never ticks a cancelled shipment, by its record or by the master job (MJ30-2579)", () => {
    const read = { ...box, fromMasterJob: { line: { shipmentIds: ["s1", "s2", "s3"] }, now: {}, cancelledShipmentIds: ["s2"] } };
    const rows = [{ id: "p1", shipmentId: "s1", releaseGates: [{ g: "Job not cancelled" }] }, { id: "p2", shipmentId: "s2" }, { id: "p3", shipmentId: "s3", releaseGates: [{ g: "Customs" }] }];
    expect(rows.map((m) => candidateCancelled(read, m))).toEqual([true, true, false]);
    expect(matchedFirst(read, rows).matching).toEqual(["p3"]);
  });

  // Review of system-30: the New container form offered a cancelled shipment's position as its first house unmarked, and linked it without asking.
  it("names a cancelled shipment's position picked as a new container's first house, so the form asks first", () => {
    const list = [
      { id: "p1", positionRef: "WCZ2026000001", gateRef: "G1", releaseGates: [{ g: "Job not cancelled" }] },
      { id: "p2", positionRef: "", gateRef: "G2", releaseGates: [{ g: "Job not cancelled" }] },
      { id: "p3", positionRef: "WCZ2026000003", gateRef: "G3", releaseGates: [{ g: "Customs" }] },
    ];
    expect(cancelledFirstHouse(list, "p1")).toBe("WCZ2026000001");
    expect(cancelledFirstHouse(list, "p2")).toBe("G2");
    expect(cancelledFirstHouse(list, "p3")).toBeNull();
    // No first house, or one no longer listed.
    expect(cancelledFirstHouse(list, null)).toBeNull();
    expect(cancelledFirstHouse(list, "gone")).toBeNull();
  });

  // Review of system-30: a tick kept from an earlier opening of the stripping tally's picker was counted in "Add N" and
  // sent after its position had left the list, and the server refused the whole batch.
  it("counts and sends only the ticks still offered, in the list's order", () => {
    const offered = [{ id: "b" }, { id: "a" }, { id: "c" }];
    expect(offeredPicks(["a", "gone", "b"], offered).map((m) => m.id)).toEqual(["b", "a"]);
    expect(offeredPicks(["gone"], offered)).toEqual([]);
    expect(offeredPicks([], offered)).toEqual([]);
  });

  it("ticks one that matches later, and leaves an unticked one unticked", () => {
    const first = tickNewMatches([], [], ["a", "b"]);
    expect(first).toEqual({ picked: ["a", "b"], seen: ["a", "b"] });
    // "b" was unticked by the person, then "c" was received.
    expect(tickNewMatches(["a"], first!.seen, ["a", "b", "c"])).toEqual({ picked: ["a", "c"], seen: ["a", "b", "c"] });
    expect(tickNewMatches(["a"], ["a", "b", "c"], ["a", "b", "c"])).toBeNull();
  });

  // Test run MJ31, fault 78: the text said "ticked" of one that was taken out of the plan.
  it("says how many of the matching ones are ticked", () => {
    expect(matchingText([], ["x"])).toBe("");
    expect(matchingText(["a", "b"], ["a", "b", "x"])).toBe("2 on the master job's line or booked under this container number come first and are ticked.");
    expect(matchingText(["a"], ["a"])).toBe("1 on the master job's line or booked under this container number comes first and is ticked.");
    expect(matchingText(["a", "b"], ["b"])).toBe("2 on the master job's line or booked under this container number come first; 1 of them is ticked.");
    expect(matchingText(["a", "b"], ["x"])).toBe("2 on the master job's line or booked under this container number come first, not ticked.");
  });

  // Failed test MJ31-3881: "Nothing to add right now" while the positions were still being read.
  it("does not know that there is nothing to add while the positions are read or could not be", () => {
    expect(positionsUnknown({ unread: "loading", isFetching: true }, true)).toBe(true);
    expect(positionsUnknown({ unread: "failed", isFetching: false }, true)).toBe(true);
    expect(positionsUnknown({ unread: null, isFetching: true }, true)).toBe(true);
    expect(positionsUnknown({ unread: null, isFetching: false }, true)).toBe(false);
    expect(positionsUnknown({ unread: null, isFetching: true }, false)).toBe(false);
  });

  it("counts the days on the yard", () => {
    expect([0, 1, 2].map(yardDays)).toEqual(["0 days on the yard", "1 day on the yard", "2 days on the yard"]);
  });

  it("counts a cancelled shipment's house only when its cargo is in the box or came out of it", () => {
    const h = (id: string, over = {}) => ({ id, cancelled: true, stuffedAt: null, tallyOutcome: "", tallyPieces: null, ...over });
    expect(countedHouses([h("live", { cancelled: false }), h("planned"), h("stuffed", { stuffedAt: T }), h("came", { tallyOutcome: "received" }), h("no", { tallyOutcome: "not_arrived" })]).map((x) => x.id)).toEqual(["live", "stuffed", "came"]);
  });

  it("match by the container number however it is typed, else by the Master B/L", () => {
    expect(houseMatch(box, pos("a", "msku1234565"))).toBe("container");
    expect(houseMatch(box, pos("b", "", "MEDU 1234567"))).toBe("mbl");
    expect(houseMatch(box, pos("c", "TGHU1111110", "OTHER"))).toBeNull();
    // Nothing on either side is no match.
    expect(houseMatch({ number: "", mblNumber: "" }, pos("d"))).toBeNull();
    expect(houseMatch(box, pos("e"))).toBeNull();
  });

  // (This test pinned a Master B/L match as ticked: changed for Test Council S5-07.)
  it("come first in the picker, the rest in their order - ticked by the container number, only offered by the Master B/L", () => {
    const { rows, matching } = matchedFirst(box, [pos("x"), pos("m1", "", "MEDU1234567"), pos("y", "TGHU1111110"), pos("m2", "MSKU1234565")]);
    expect(rows.map((r) => r.id)).toEqual(["m1", "m2", "x", "y"]);
    expect(matching).toEqual(["m2"]);
    expect(matchedFirst(box, [pos("x")])).toEqual({ rows: [pos("x")], matching: [] });
  });

  // Test Council S5-07: one Master B/L (MEDU1234567) over two boxes - houses 1-6 on box 1, 7-12 on box 2.
  describe("one Master B/L over two boxes (S5-07)", () => {
    const house = (n: number, containerNumber = "") => ({ id: `p${n}`, shipmentId: `s${n}`, containerNumber, mblNumber: "MEDU1234567" });
    const line1 = [1, 2, 3, 4, 5, 6].map((n) => `s${n}`);
    const line2 = [7, 8, 9, 10, 11, 12].map((n) => `s${n}`);
    const box1 = { ...box, fromMasterJob: { line: { shipmentIds: line1 }, otherLineShipmentIds: line2 } };

    it("never offers the other box's houses as this box's - whether their records carry box 2's number or none", () => {
      // Houses 7-12 carry box 2's number ...
      const numbered = [...[7, 8, 9, 10, 11, 12].map((n) => house(n, "TGHU1111110")), ...[1, 2, 3, 4, 5, 6].map((n) => house(n))];
      expect(matchedFirst(box1, numbered).matching).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
      expect(houseMatch(box1, house(7, "TGHU1111110"))).toBeNull();
      // ... or none (imported before the Master Job's lines were filled): the line still decides.
      expect(houseMatch(box1, house(7))).toBeNull();
      expect(matchedFirst(box1, [7, 8, 1].map((n) => house(n))).rows.map((r) => r.id)).toEqual(["p1", "p7", "p8"]);
    });

    it("on a box made by hand, never matches a position whose own number names another box, and only offers one with no number", () => {
      expect(houseMatch(box, house(7, "TGHU1111110"))).toBeNull();
      expect(houseMatch(box, house(7))).toBe("mbl");
      const { rows, matching } = matchedFirst(box, [house(7, "TGHU1111110"), house(8), house(1, "MSKU1234565")]);
      // House 8 (no number, same Master B/L) is listed first with its badge, unticked; house 1 is ticked.
      expect(rows.map((r) => r.id)).toEqual(["p8", "p1", "p7"]);
      expect(matching).toEqual(["p1"]);
    });

    it("does not fall back to the Master B/L for a box made from a Master Job: its line decides", () => {
      const stray = { id: "p99", shipmentId: "s99", containerNumber: "", mblNumber: "MEDU1234567" };
      expect(houseMatch(box1, stray)).toBeNull();
      // The Master Job could not be read (no line): nothing is guessed from the Master B/L either.
      expect(houseMatch({ ...box, fromMasterJob: { line: null } }, stray)).toBeNull();
    });
  });

  it("are named by job number and House B/L beside the warehouse ref", () => {
    expect(housePapers({ jobNumber: "CZLCL00000153", hblNumber: "HBL778" })).toBe("CZLCL00000153 · HBL HBL778");
    expect(housePapers({ jobNumber: " CZLCL00000153 ", hblNumber: "" })).toBe("CZLCL00000153");
    expect(housePapers({})).toBe("");
  });
});

// Review of system-26: the tally offered the first tick before the customs step - the server refuses it
// (stripStartRefusal), and a tick queued offline made the box look stripped.
describe("the stripping tally waits for the customs step, as the start of stripping does", () => {
  const unload = { at: T, by: "Jana", how: "officer", label: "A customs officer let us unload", note: "" };
  const box = (over: Partial<Parameters<typeof tallyBlocked>[0]> = {}) => ({ gateInAt: T, gateOutAt: null, strippingStartedAt: null, customs: { unload: null }, ...over });

  it("is blocked before the gate-in and after the gate-out", () => {
    expect(tallyBlocked(box({ gateInAt: null }))).toMatch(/gate-in first/);
    expect(tallyBlocked(box({ gateOutAt: T, strippingStartedAt: T, customs: { unload } }))).toMatch(/gone out/);
  });

  it("is blocked with the stamp's own reason until customs let the box be unloaded", () => {
    expect(tallyBlocked(box())).toBe(containerStampBlocked({ ...box(), direction: "Unloading", closedAt: null, positions: [] }, "strippingStart"));
    expect(tallyBlocked(box())).toMatch(/customs step first/);
    expect(tallyBlocked(box({ customs: { unload } }))).toBeNull();
  });

  it("is open once the stripping started (an older box stripped before the customs step was asked)", () => {
    expect(tallyBlocked(box({ strippingStartedAt: T }))).toBeNull();
  });
});

// Test Council: the help texts gave the warehouse's old figures (31 / 66 / 76 / 84 cbm). They are the server's table now.
describe("the capacity figures of the help texts", () => {
  it("are the server's planning volumes at 85 % and its standard weights", () => {
    for (const b of DRY_BOX_CAPACITY) {
      const cap = containerCapacity(b.type, 0.85);
      expect(cap, b.type).not.toBeNull();
      expect(b.planningCbm, b.type).toBe(cap!.planningCbm);
      expect(b.kg, b.type).toBe(cap!.standardKg);
    }
  });
  it("reads them out", () => {
    expect(dryBoxCapacityText()).toBe("20' DC 28.1 · 40' DC 57.4 · 40' HC 64.9 · 45' HQ 73.1 cbm");
    expect(dryBoxCapacityText(true)).toMatch(/^20' DC 28.1 cbm \/ 26,200 kg, 40' DC 57.4 cbm \/ 26,500 kg/);
  });
});

// Test Council W17a: the fill bar's tooltip rounded the capacity to whole cbm (65 where the tile says 64.9).
describe("the fill bar's tooltip", () => {
  it("gives the capacity in cbm to one decimal, as the tile does", () => {
    const tip = fillTip({ cbm: 32.45, kg: 13_100, capacityCbm: 64.9, capacityKg: 26_200, fillCbmPct: 50, fillKgPct: 50, overCapacity: false });
    expect(tip).toContain("of 64.9 cbm (50 %)");
    expect(tip).not.toContain("of 65 cbm");
  });
});
