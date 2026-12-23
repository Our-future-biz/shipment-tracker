import { describe, expect, it } from "vitest";
import { balanceOf } from "./balance";
import { DEFAULT_RULES } from "./containers";
import { findSpot, newFloor, occupy } from "./floor";
import { gaugeCheckOf, isOog, type CargoLine } from "./gauge";
import { pinnedWords, pinPlaceWords } from "./dangerous";
import { pinsNotKept, planLoad, type ContainerLoad } from "./plan";

const line = (id: string, l: number, w: number, h: number, kg: number, colli: number, more: Partial<CargoLine> = {}): CargoLine => ({ id, name: id, lengthMm: l, widthMm: w, heightMm: h, weightKg: kg, colli, canTurn: true, stackable: false, ...more });
const pallets = (id: string, colli: number, more: Partial<CargoLine> = {}) => line(id, 1200, 800, 1500, 400, colli, more);
const of = (load: ContainerLoad, id: string) => load.pieces.filter((p) => p.lineId === id);
const colliOf = (plan: { loads: ContainerLoad[] }, id: string) => plan.loads.map((load) => of(load, id).length);

describe("pins (Council Outlay 14, P8)", () => {
  it("leaves a plan without pins exactly as it was", () => {
    const cargo = [pallets("a", 12), line("b", 2000, 1200, 1800, 900, 3)];
    const plain = planLoad(cargo, undefined, DEFAULT_RULES);
    expect(plain.pinNotes).toBeUndefined();
    // The same cargo with the pin fields present but empty is planned the same.
    expect(planLoad(cargo.map((c) => ({ ...c, pinEnd: undefined, pinBox: undefined })), undefined, DEFAULT_RULES)).toEqual(plain);
  });

  it("finds the free place nearest the doors for a piece pinned there", () => {
    const floor = newFloor(12000, 2350);
    const spot = findSpot(floor, 1200, 800, "doors")!;
    expect(spot.z).toBe(10800);
    occupy(floor, spot, 1200, 800);
    // The next one stands beside it at the door end, not before it.
    expect(findSpot(floor, 1200, 800, "doors")!.z).toBe(10800);
  });

  it("puts a line pinned to the front wall before all other cargo, and one pinned to the doors behind it", () => {
    const cargo = [pallets("first-in", 4, { pinEnd: "front" }), pallets("any", 6), pallets("first-out", 4, { pinEnd: "doors" })];
    const plan = planLoad(cargo, ["40hc"], DEFAULT_RULES);
    expect(plan.notLoaded).toEqual([]);
    expect(plan.loads).toHaveLength(1);
    const [load] = plan.loads;
    const end = (id: string) => Math.max(...of(load!, id).map((p) => p.z + p.length));
    const start = (id: string) => Math.min(...of(load!, id).map((p) => p.z));
    // Along the container: the front-wall line ends where the others begin, the door line starts where they end.
    expect(end("first-in")).toBeLessThanOrEqual(start("any"));
    expect(end("any")).toBeLessThanOrEqual(start("first-out"));
    expect(plan.pinNotes).toBeUndefined();
  });

  it("keeps that order when the load is centred, whatever the weights", () => {
    // The heavy line is pinned to the doors: unpinned, the planner would bring it to the middle.
    const cargo = [line("light", 1200, 1000, 1000, 100, 6), line("heavy", 1200, 1000, 1000, 2000, 2, { pinEnd: "doors" })];
    const plan = planLoad(cargo, ["20dc"], DEFAULT_RULES);
    const [load] = plan.loads;
    expect(Math.min(...of(load!, "heavy").map((p) => p.z))).toBeGreaterThanOrEqual(Math.max(...of(load!, "light").map((p) => p.z + p.length)));
    // The plan says honestly when that leaves the container out of balance.
    expect(typeof balanceOf(load!.pieces, load!.container).ok).toBe("boolean");
    expect(pinsNotKept(plan.loads, cargo)).toEqual([]);
  });

  it("loads lines with one container number into one container, first in the plan, and fills it with other cargo", () => {
    const cargo = [pallets("any", 30), pallets("customer-a", 5, { pinBox: 1 }), line("crate-a", 2000, 1500, 1500, 800, 1, { pinBox: 1 })];
    const plan = planLoad(cargo, ["40hc"], DEFAULT_RULES);
    expect(plan.notLoaded).toEqual([]);
    // Container 1 holds all of the pinned cargo; the unpinned pallets fill it up and go on into the next.
    expect(colliOf(plan, "customer-a")[0]).toBe(5);
    expect(colliOf(plan, "crate-a")[0]).toBe(1);
    expect(colliOf(plan, "any")[0]).toBeGreaterThan(0);
    expect(colliOf(plan, "any").reduce((a, b) => a + b, 0)).toBe(30);
    expect(plan.pinNotes).toBeUndefined();
  });

  it("keeps lines with different container numbers apart, in the order of their numbers", () => {
    const cargo = [pallets("b", 3, { pinBox: 2 }), pallets("a", 3, { pinBox: 1 })];
    const plan = planLoad(cargo, ["20dc"], DEFAULT_RULES);
    expect(plan.loads).toHaveLength(2);
    expect(colliOf(plan, "a")).toEqual([3, 0]);
    expect(colliOf(plan, "b")).toEqual([0, 3]);
  });

  it("does not send pinned cargo to another container when its own has no room: it is not loaded, and says so", () => {
    // 14 pallets do not go on the floor of one 20' DC (11 do).
    const plan = planLoad([pallets("a", 14, { pinBox: 1 })], ["20dc"], DEFAULT_RULES);
    expect(plan.loads).toHaveLength(1);
    const loaded = colliOf(plan, "a")[0]!;
    expect(loaded).toBeLessThan(14);
    expect(plan.notLoaded).toEqual([{ lineId: "a", name: "a", colli: 14 - loaded, reason: "Pinned to container no. 1 (#1 of the plan), which has no room for it with the other cargo pinned there." }]);
  });

  it("takes the equipment the neediest pinned piece needs for the whole pinned container", () => {
    // 3 m high: an open top. The pallets pinned with it travel in the same one.
    const plan = planLoad([line("silo", 3000, 2000, 3000, 4000, 1, { pinBox: 1 }), pallets("with-it", 4, { pinBox: 1 })], undefined, DEFAULT_RULES);
    expect(plan.loads).toHaveLength(1);
    expect(plan.loads[0]!.container.group).toBe("open-top");
    expect(colliOf(plan, "with-it")).toEqual([4]);
  });

  it("says which pins a plan does not keep", () => {
    const container = planLoad([pallets("x", 1)], ["20dc"], DEFAULT_RULES).loads[0]!.container;
    const piece = (lineId: string, z: number, x = 0) => ({ lineId, name: lineId, x, y: 0, z, length: 1200, width: 800, height: 1500, weightKg: 400, crosswise: false });
    const lines = [pallets("front", 1, { pinEnd: "front" }), pallets("doors", 1, { pinEnd: "doors" }), pallets("other", 2), pallets("a", 1, { pinBox: 1 })];
    const load = (pieces: ReturnType<typeof piece>[]): ContainerLoad => ({ container, pieces, totalWeightKg: 0 });
    // Other cargo stands between the pinned piece and its end; cargo beside it does not count.
    // The plan's containers by their place ("#1"), a pinned number as "container no. 1".
    expect(pinsNotKept([load([piece("other", 0), piece("front", 1200)])], lines)).toEqual(["Container #1: front could not be kept at the front wall; other cargo stands before it."]);
    expect(pinsNotKept([load([piece("other", 0, 800), piece("front", 1200)])], lines)).toEqual([]);
    expect(pinsNotKept([load([piece("doors", 0), piece("other", 1200)])], lines)).toEqual(["Container #1: doors could not be kept at the doors; other cargo stands behind it."]);
    expect(pinsNotKept([load([piece("a", 0)]), load([piece("other", 0)]), load([piece("a", 0)])], lines)).toEqual(["The cargo pinned to container no. 1 is in 2 containers: #1, #3."]);
  });

  it("packs and centres the containers without an end-pinned line as if no end were pinned", () => {
    // A machine pinned to the front wall of its own container: the pallets do not go in with it.
    const machine = line("machine", 5700, 2200, 2000, 5000, 1, { pinEnd: "front", pinBox: 1, canTurn: false });
    const pallets = [line("pallet", 1200, 1000, 1000, 300, 40)];
    const alone = planLoad(pallets, ["20dc"], DEFAULT_RULES);
    expect(alone.loads).toHaveLength(4);
    const withMachine = planLoad([machine, ...pallets], ["20dc"], DEFAULT_RULES);
    expect(colliOf(withMachine, "machine")).toEqual([1, 0, 0, 0, 0]);
    expect(withMachine.loads.slice(1)).toEqual(alone.loads);
    // A heavy and a light line, centred around the heavy one as ever, though the plan has an end pin elsewhere.
    const rest = [line("light", 1200, 1000, 1000, 100, 6), line("heavy", 1200, 1000, 1000, 2000, 2)];
    const plain = planLoad(rest, ["20dc"], DEFAULT_RULES);
    const pinnedElsewhere = planLoad([machine, ...rest], ["20dc"], DEFAULT_RULES);
    expect(pinnedElsewhere.loads.slice(1)).toEqual(plain.loads);
    expect(balanceOf(pinnedElsewhere.loads[1]!.pieces, pinnedElsewhere.loads[1]!.container).ok).toBe(true);
  });

  it("packs a container that takes cargo pinned to an end by the end-pin rules, though its own cargo has none", () => {
    // A machine pinned to container no. 1 goes on a flat rack, which the crates pinned to the doors (its right end) fill
    // up. Packed for the machine alone, the rack had it in the middle, and one crate had to stand before it.
    const plan = planLoad([line("machine", 6000, 3000, 1000, 2000, 1, { pinBox: 1, canTurn: false }), line("crate", 2000, 1000, 1000, 10, 3, { pinEnd: "doors" })]);
    expect(plan.loads.map((load) => [load.container.group, load.pinBox])).toEqual([["flat-rack", 1]]);
    expect(colliOf(plan, "crate")).toEqual([3]);
    expect(plan.pinNotes).toBeUndefined();
    const [rack] = plan.loads;
    expect(Math.min(...of(rack!, "crate").map((p) => p.z))).toBeGreaterThanOrEqual(Math.max(...of(rack!, "machine").map((p) => p.z + p.length)));
    // So a flat rack opened for a wide machine, then filled up with blocks pinned to the doors.
    const filled = planLoad([line("machine", 5000, 3600, 500, 5000, 1), line("block", 2000, 1200, 1300, 12000, 2, { pinEnd: "doors", canTurn: false })]);
    expect(filled.loads.map((load) => load.container.group)).toEqual(["flat-rack"]);
    expect(colliOf(filled, "block")).toEqual([2]);
    expect(filled.pinNotes).toBeUndefined();
  });

  it("says which of the plan's containers each pinned number is: a number is a name, not a place", () => {
    const plan = planLoad([pallets("a", 3, { pinBox: 2 }), pallets("free", 20)], ["20dc"], DEFAULT_RULES);
    expect(plan.loads.map((load) => load.pinBox)).toEqual([2, undefined, undefined]);
    expect(colliOf(plan, "a")).toEqual([3, 0, 0]);
    expect(pinPlaceWords(plan, 2)).toBe(" (#1 of the plan)");
    expect(pinPlaceWords(plan, 3)).toBe(" (not loaded)");
    expect(pinPlaceWords(plan, undefined)).toBe("");
    // A line's pins, as the cargo list and the PDF say them.
    expect(pinnedWords({ pinEnd: "doors", pinBox: 2 }, plan)).toBe("at the doors · container no. 2 (#1 of the plan)");
    expect(pinnedWords({ pinBox: 3 }, plan)).toBe("container no. 3 (not loaded)");
    expect(pinnedWords({ pinEnd: "front" }, plan)).toBe("at the front wall");
    expect(pinnedWords({}, plan)).toBe("");
    // Two numbers: each its own container, by their order.
    const two = planLoad([pallets("b", 3, { pinBox: 5 }), pallets("a", 3, { pinBox: 2 })], ["20dc"], DEFAULT_RULES);
    expect(two.loads.map((load) => load.pinBox)).toEqual([2, 5]);
    expect(pinPlaceWords(two, 5)).toBe(" (#2 of the plan)");
  });
});

describe("a load with pinned cargo is balanced where its pins allow it (system-30 mock tests)", () => {
  const cabinet = line("cabinet", 3000, 1000, 2000, 2000, 1, { pinEnd: "doors" });
  const cubes = (colli: number) => line("cube", 2000, 1200, 1000, 6000, colli, { pinEnd: "front" });
  const apart = (load: ContainerLoad) =>
    load.pieces.every((a, i) => load.pieces.slice(i + 1).every((b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.z + a.length <= b.z || b.z + b.length <= a.z));

  it.each([2, 3])("keeps both pins on a flat rack and balances it: a cabinet at the right end, %i cubes at the left (LP30-1630)", (colli) => {
    const plan = planLoad([cabinet, cubes(colli)], ["20fr"], DEFAULT_RULES);
    expect(plan.notLoaded).toEqual([]);
    expect(plan.pinNotes).toBeUndefined();
    expect(plan.loads).toHaveLength(1);
    const [rack] = plan.loads;
    expect(balanceOf(rack!.pieces, rack!.container).ok).toBe(true);
    expect(apart(rack!)).toBe(true);
    for (const p of rack!.pieces) {
      expect(p.x >= 0 && p.z >= 0 && p.x + p.width <= rack!.container.internalW && p.z + p.length <= rack!.container.internalL).toBe(true);
    }
  });

  it("gives the same plan for the same cargo every time", () => {
    const cargo = [cubes(3), cabinet, pallets("pallet", 4)];
    expect(planLoad(cargo, ["40fr"], DEFAULT_RULES)).toEqual(planLoad(cargo, ["40fr"], DEFAULT_RULES));
  });

  it("keeps the pin where no balanced layout keeps it, and stays as near the middle as the pin allows (LP30-1627)", () => {
    // Six crates before a machine at the doors take 7,200 mm at least; beside it a crate would push the machine to a side wall.
    const plan = planLoad([line("crate", 2000, 1200, 1000, 100, 6), line("machine", 2000, 1000, 1000, 6000, 1, { pinEnd: "doors" })], undefined, DEFAULT_RULES);
    expect(plan.pinNotes).toBeUndefined();
    const [load] = plan.loads;
    expect(load!.container.id).toBe("40dc");
    expect(Math.round(balanceOf(load!.pieces, load!.container).cogZ - load!.container.internalL / 2)).toBe(1311);
  });
});

describe("a load without pins that came out of balance is looked at once more", () => {
  const rods = line("rod", 11000, 50, 50, 20, 5);

  it("balances pallets beside long rods, with every piece on the floor and none in another's place", () => {
    const plan = planLoad([rods, pallets("pallet", 14)], ["40dc"], DEFAULT_RULES);
    expect(plan.notLoaded).toEqual([]);
    expect(plan.loads).toHaveLength(1);
    const { pieces, container } = plan.loads[0]!;
    expect(pieces).toHaveLength(19);
    expect(balanceOf(pieces, container).ok).toBe(true);
    pieces.forEach((a, i) => {
      expect(a.x >= 0 && a.z >= 0 && a.x + a.width <= container.internalW && a.z + a.length <= container.internalL).toBe(true);
      for (const b of pieces.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.z + a.length <= b.z || b.z + b.length <= a.z).toBe(true);
    });
  });

  it("does so for a load of more than 60 places on the floor too", () => {
    const plan = planLoad([rods, line("carton", 600, 400, 400, 60, 60)], ["40dc"], DEFAULT_RULES);
    expect(plan.loads.map((load) => load.pieces.length)).toEqual([65]);
    expect(balanceOf(plan.loads[0]!.pieces, plan.loads[0]!.container).ok).toBe(true);
  });

  it("never puts a load in gauge out of gauge to balance it", () => {
    // Balanced soonest with a machine turned the other way, which stands out over the flat rack.
    const plan = planLoad([line("crate", 900, 830, 1170, 76, 7, { stackable: true, pinEnd: "front" }), line("machine", 3640, 2340, 1700, 10145, 2, { pinEnd: "front" })], ["40fr"], DEFAULT_RULES);
    expect(plan.notLoaded).toEqual([]);
    expect(plan.loads).toHaveLength(1);
    expect(isOog(gaugeCheckOf(plan.loads[0]!)!)).toBe(false);
    expect(balanceOf(plan.loads[0]!.pieces, plan.loads[0]!.container).ok).toBe(true);
  });

  it("leaves a load as it is where no layout balances it: two short heavy blocks beside a long one (LP30-1585)", () => {
    const plan = planLoad([line("long", 5000, 1100, 2000, 7000, 1), line("short", 1200, 1100, 1000, 9000, 2)], ["20dc"], DEFAULT_RULES);
    const { pieces, container } = plan.loads[0]!;
    expect(Math.abs(Math.round(balanceOf(pieces, container).cogX - container.internalW / 2))).toBe(166);
  });
});

describe("pins on the screen and in what is saved", () => {
  it("names a line's pins, and a change of them is something to save", async () => {
    const { pinWords } = await import("./dangerous");
    const { completeLine, newDraftLine, planFingerprint } = await import("./cargoForm");
    expect(pinWords({ pinEnd: "doors", pinBox: 2 })).toBe("at the doors · container no. 2");
    expect(pinWords({ pinEnd: "front" })).toBe("at the front wall");
    expect(pinWords({})).toBe("");
    const draft = { ...newDraftLine("a"), name: "Pallet", lengthMm: 1200, widthMm: 800, heightMm: 1000, weightKg: 300 };
    expect(completeLine({ ...draft, pinEnd: "doors", pinBox: 2 })).toMatchObject({ pinEnd: "doors", pinBox: 2 });
    expect(completeLine(draft)).not.toHaveProperty("pinEnd");
    expect(planFingerprint("P", [draft], null, null)).not.toBe(planFingerprint("P", [{ ...draft, pinEnd: "doors" }], null, null));
    expect(planFingerprint("P", [draft], null, null)).not.toBe(planFingerprint("P", [{ ...draft, pinBox: 1 }], null, null));
  });
});
