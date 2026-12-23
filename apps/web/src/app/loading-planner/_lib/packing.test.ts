import { describe, expect, it } from "vitest";
import { balanceOf, floorOverloads } from "./balance";
import { CONTAINERS, DEFAULT_RULES } from "./containers";
import { pinnedWords } from "./dangerous";
import { twoColumns } from "./floor";
import type { CargoLine } from "./gauge";
import { END_WALLS_NOTE, floorOverloadText, loadStats, planTotals, ruleWarnings } from "./loadStats";
import { oogRequestOf } from "./oogRequest";
import { planLoad, type ContainerLoad, type LoadPlan, type PlacedPiece } from "./plan";
import { loadingRuns, whereText } from "./stuffing";

// What the system-30 mock tests of the Loading Planner found: cargo planned into more or bigger
// containers than it needs, pins given up that could be kept, and sentences that said it wrong.

let nextId = 0;
const line = (lengthMm: number, widthMm: number, heightMm: number, weightKg: number, colli = 1, extra: Partial<CargoLine> = {}): CargoLine => {
  nextId += 1;
  return { id: `line-${nextId}`, name: `Cargo ${nextId}`, lengthMm, widthMm, heightMm, weightKg, colli, canTurn: true, stackable: false, ...extra };
};
const plan = (lines: CargoLine[], nominated?: string[]) => planLoad(lines, nominated, DEFAULT_RULES);
const equipment = (p: LoadPlan) => planTotals(p).equipment.map((e) => `${e.count} × ${e.name}`).join(" + ");
const perLoad = (p: LoadPlan) => p.loads.map((load) => `${load.container.name}: ${load.pieces.length}`);
const reasonOf = (lines: CargoLine[], nominated: string[]) => plan(lines, nominated).notLoaded.map((n) => n.reason);
const balanced = (p: LoadPlan) => p.loads.every((load) => balanceOf(load.pieces, load.container).ok);
const loadOf = (containerId: string, pieces: Partial<PlacedPiece>[]): ContainerLoad => ({
  container: CONTAINERS.find((c) => c.id === containerId)!,
  pieces: pieces.map((p) => ({ lineId: "a", name: "Beam", x: 0, y: 0, z: 0, length: 1000, width: 1000, height: 1000, weightKg: 1000, crosswise: false, ...p })),
  totalWeightKg: pieces.reduce((total, p) => total + (p.weightKg ?? 1000), 0),
});

const eur = (colli: number, extra: Partial<CargoLine> = {}, weightKg = 400) => line(1200, 800, 1000, weightKg, colli, extra);
const industrial = (colli: number, weightKg = 500) => line(1200, 1000, 1000, weightKg, colli);

describe("the fewest and smallest containers", () => {
  it("lays pieces of several kinds out in two columns, in any order", () => {
    const kind = (length: number, width: number, count: number, rank = 1) => ({ ways: [{ length, width, crosswise: false }, { length: width, width: length, crosswise: true }], count, rank });
    const fullest = (length: number, kinds: Parameters<typeof twoColumns>[1]) => twoColumns({ length, width: 2352 }, kinds)[0]!;
    expect(fullest(11932, [kind(1200, 1000, 30)])).toHaveLength(21);
    expect(fullest(5798, [kind(1200, 1000, 7), kind(1200, 800, 4)])).toHaveLength(11);
    // Nothing that belongs at the front wall stands behind what belongs at the doors.
    const ranked = fullest(5798, [kind(1200, 1000, 5, 2), kind(1200, 800, 4, 0)]);
    const [front, doors] = [ranked.filter((s) => s.kind === 1), ranked.filter((s) => s.kind === 0)];
    expect(front.length * doors.length).toBeGreaterThan(0);
    for (const f of front) for (const d of doors) expect(d.z + d.length <= f.z && d.x < f.x + f.width && f.x < d.x + d.width).toBe(false);
  });

  it("needs no more room for the same pallets written in two lines", () => {
    expect(equipment(plan([eur(24)]))).toBe("1 × 40' DC");
    for (const first of [1, 8, 15]) expect(equipment(plan([eur(first), eur(24 - first)]))).toBe("1 × 40' DC");
    expect(equipment(plan([industrial(3), industrial(7)]))).toBe("1 × 20' DC");
    // Nor when the lines weigh differently.
    expect(equipment(plan([industrial(7, 400), industrial(3, 500)]))).toBe("1 × 20' DC");
  });

  it("puts 21 industrial pallets into a 40', in balance", () => {
    const one = plan([industrial(21, 300)], ["40dc"]);
    expect(perLoad(one)).toEqual(["40' DC: 21"]);
    expect(balanced(one)).toBe(true);
    for (const colli of [41, 42]) expect(equipment(plan([industrial(colli)]))).toBe("2 × 40' DC");
  });

  it("fills the 40' to the last place where a 20' then takes the rest", () => {
    expect(perLoad(plan([eur(35)]))).toEqual(["40' DC: 24", "20' DC: 11"]);
    for (const colli of [58, 59]) expect(equipment(plan([eur(colli)]))).toBe("2 × 40' DC + 1 × 20' DC");
    for (const colli of [81, 83]) expect(equipment(plan([eur(colli, {}, 300)]))).toBe("3 × 40' DC + 1 × 20' DC");
  });

  it("finds the 20' a small mixed cargo fits in", () => {
    expect(equipment(plan([line(3000, 1100, 1000, 500, 2), line(2400, 1200, 1000, 500, 2)]))).toBe("1 × 20' DC");
    expect(equipment(plan([industrial(7), eur(4)]))).toBe("1 × 20' DC");
  });

  it("plans the same whichever of two alike lines is written first", () => {
    const [slats, pallets] = [line(2400, 400, 1000, 300, 17), eur(5, {}, 300)];
    expect(equipment(plan([slats, pallets]))).toBe("1 × 40' DC");
    expect(equipment(plan([pallets, slats]))).toBe("1 × 40' DC");
  });

  it("adds decimal weights up without a residue", () => {
    const [load, ...others] = plan([line(600, 400, 300, 376.4, 75, { stackable: true })], ["20dc"]).loads;
    expect(others).toEqual([]);
    expect(load!.totalWeightKg).toBe(28230);
  });
});

describe("out of gauge by the one table", () => {
  it("makes the last flat rack a 20' where the cargo stands out no more there", () => {
    expect(perLoad(plan([line(5000, 2500, 2000, 8000, 3)]))).toEqual(["40' HFR: 2", "20' FR: 1"]);
    // Cabinets would stand 46 cm out of a 20' open top against 16 cm: the 40' stays.
    expect(equipment(plan([line(4000, 2000, 2800, 4000, 4)]))).toBe("2 × 40' HOT");
  });

  it("takes the type of a length the cargo is in gauge on", () => {
    const only = (cargo: CargoLine) => {
      const { loads } = plan([cargo]);
      const stats = loadStats(loads[0]!);
      return [loads[0]!.container.name, stats.outOfGauge, stats.linerConfirm];
    };
    for (const height of [1941, 1981, 1986]) expect(only(line(8000, 2400, height, 5000))).toEqual(["40' HFR", false, false]);
    expect(only(line(8000, 2400, 1940, 5000))).toEqual(["40' FR", false, false]);
    for (const height of [2341, 2380]) expect(only(line(8000, 2000, height, 12000))).toEqual(["40' HOT", false, false]);
  });

  it("does not fill a load in gauge with cargo that makes it stand out", () => {
    const outOfGauge = (p: LoadPlan) => p.loads.filter((load) => loadStats(load).outOfGauge).length;
    const rack = [line(3000, 2400, 1500, 8000), line(1200, 1000, 2232, 600, 2)];
    const openTop = [line(3000, 2200, 2100, 12000), line(1200, 800, 2360, 300, 4)];
    for (const cargo of [rack, openTop]) {
      const p = plan(cargo);
      expect(p.notLoaded).toEqual([]);
      expect(outOfGauge(p)).toBe(0);
    }
    // Where it stands within the table's height, it still goes along.
    expect(perLoad(plan([line(3000, 2200, 2100, 12000), line(1200, 800, 2340, 300, 4)]))).toEqual(["20' OT: 5"]);
    // Stacked cargo counts by its top.
    expect(outOfGauge(plan([line(3000, 2200, 2100, 12000), line(1200, 800, 1180, 100, 12, { stackable: true })], ["20ot", "20dc"]))).toBe(0);
  });

  it("requests what the card says stands out, alike on both sides", () => {
    const requested = (type: string, piece: Partial<PlacedPiece>) => oogRequestOf(loadOf(type, [piece]), 1)!;
    // 2,441 mm wide on a 244 cm rack, centred to the millimetre.
    expect(requested("40hfr", { x: -47, z: 4000, length: 3000, width: 2441 }).overWidth).toEqual({ left: 1, right: 1 });
    expect(requested("40hfr", { x: -101, z: 4000, length: 3000, width: 2550 }).overWidth).toEqual({ left: 6, right: 6 });
    expect(requested("40fr", { x: 600, z: 4000, length: 3000, height: 1981 }).overHeight).toBe(5);
    expect(requested("20ot", { x: 600, z: 1000, length: 3000, height: 2341 }).overHeight).toBe(1);
    // A load standing out on one side only is measured there.
    const { left, right } = requested("40fr", { x: -400, z: 4000, length: 3000, width: 2500 }).overWidth;
    expect([left, right]).toEqual([37, 0]);
  });
});

describe("heavy cargo", () => {
  it("stands a small heavy piece in the middle of the one under it", () => {
    const deck = plan([line(5700, 2200, 1000, 5000, 1, { topLoadKg: 5000 }), line(1000, 1000, 500, 3000)], ["20dc"]);
    expect(deck.loads[0]!.pieces).toHaveLength(2);
    expect(balanced(deck)).toBe(true);
    const rack = plan([line(5500, 3000, 1000, 8000, 1, { topLoadKg: 6000 }), line(1000, 1000, 800, 4000)], ["20fr"]).loads[0]!;
    const box = rack.pieces.find((p) => p.y > 0)!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(rack.container.internalW);
  });

  it("lays a lone heavy block the way that needs no beams", () => {
    const [load] = plan([line(2200, 1000, 1000, 9000)], ["20dc"]).loads;
    expect(load!.pieces[0]!.crosswise).toBe(false);
    expect(floorOverloads(load!)).toEqual([]);
  });

  it("stands two short heavy pieces at the two ends of a long one, where beams save the floor", () => {
    const [load] = plan([line(5000, 1100, 2000, 7000), line(1200, 1100, 1000, 9000, 2)], ["20dc"]).loads;
    const overloads = floorOverloads(load!);
    for (const o of overloads) expect(floorOverloadText(o, load!.container, "mm")).not.toContain("cannot be bedded");
    expect(balanceOf(load!.pieces, load!.container).alongPct).toBeGreaterThan(-10);
  });

  it("names what stands on an overloaded floor, not only the piece at the bottom", () => {
    const load = loadOf("20dc", [{ lineId: "a", name: "Deck", length: 2000 }, { lineId: "b", name: "Casting", y: 1000, onBase: { x: 0, z: 200 }, z: 200, weightKg: 12800 }]);
    expect(floorOverloads(load)[0]!.names).toEqual(["Deck", "Casting"]);
  });

  it("tells a load just over the floor's limit from the limit", () => {
    const [overload] = floorOverloads(loadOf("20dc", [{ weightKg: 4820 }]));
    expect(floorOverloadText(overload!, CONTAINERS[0]!, "mm")).toContain("4.82 t per metre on 1,000 mm of floor (the floor's limit is 4.80 t per metre)");
  });

  it("gives each heavy line its own weight", () => {
    const [load] = plan([line(4000, 1100, 1000, 7000, 1, { name: "Long" }), line(3000, 1100, 1000, 9000, 1, { name: "Short" })], ["40dc"]).loads;
    const warning = ruleWarnings(load!, "mm").find((w) => w.includes("over the 5,000 kg"));
    expect(warning).toContain("Long: 7,000 kg a piece");
    expect(warning).toContain("Short: 9,000 kg a piece");
  });
});

describe("pins that can be kept", () => {
  const front = { pinEnd: "front" } as const;
  const doors = { pinEnd: "doors" } as const;

  it.each([
    ["two machines at the front wall", [line(3000, 1200, 2000, 2000, 2, front), line(2000, 800, 1000, 2000)], undefined],
    ["a heavy machine at the doors", [line(2000, 1200, 1000, 100, 6), line(2000, 1000, 1000, 6000, 1, doors)], undefined],
    ["cubes at the right end of a rack", [line(3000, 2600, 2000, 2000), line(1200, 2200, 2000, 6000, 2, doors)], undefined],
    ["beams at the left end of a rack", [line(5500, 1200, 1000, 6000, 2, front), line(3000, 1000, 2000, 2000)], ["40fr"]],
    ["pins to both ends", [line(3000, 1000, 2000, 2000, 1, doors), line(2000, 1200, 1000, 6000, 3, front)], ["20fr"]],
    ["two lines at the front wall", [line(3000, 1200, 2000, 2000, 2, front), line(2900, 1200, 2000, 1900, 2, front), line(2000, 800, 1000, 2000)], ["40dc"]],
    ["machines on the second rack", [line(13000, 2200, 3000, 2000, 1, front), line(1000, 1000, 1000, 2000), line(1200, 2600, 3000, 12000, 2, front)], ["20fr", "40fr"]],
  ])("keeps %s", (_, cargo, nominated) => {
    const p = plan(cargo, nominated);
    expect(p.pinNotes).toBeUndefined();
    expect(p.notLoaded).toEqual([]);
  });

  it("puts as much into a numbered container as goes in", () => {
    expect(perLoad(plan([line(1200, 1000, 1000, 500, 11, { pinBox: 1 })], ["20dc"]))).toEqual(["20' DC: 10"]);
    expect(perLoad(plan([line(1200, 800, 1500, 400, 25, { pinBox: 1 })], ["40dc"]))).toEqual(["40' DC: 24"]);
  });

  it("lays cargo with an end pin out as well as any other", () => {
    expect(perLoad(plan([eur(22, { stackable: true, ...doors })], ["20dc"]))).toEqual(["20' DC: 22"]);
    const numbered = plan([line(1200, 800, 1500, 400, 8, { pinBox: 1 }), line(1200, 800, 1500, 400, 3, { pinBox: 1, ...doors })], ["20dc"]);
    expect([perLoad(numbered), numbered.pinNotes]).toEqual([["20' DC: 11"], undefined]);
  });

  it("loads a crate at the doors of a numbered container that has room for it", () => {
    const p = plan([line(1200, 800, 1500, 400, 18, { pinBox: 1 }), line(1500, 1200, 1100, 400, 1, { pinBox: 1, ...doors })], ["40dc"]);
    expect([perLoad(p), p.notLoaded, p.pinNotes]).toEqual([["40' DC: 19"], [], undefined]);
  });

  it("says when a numbered container is full by weight", () => {
    expect(reasonOf([line(1200, 1000, 800, 4000, 8, { pinBox: 1 })], ["20dc"])).toEqual([
      "Pinned to container no. 1 (#1 of the plan), which cannot carry its 4,000 kg as well: 28,000 kg of the 28,230 kg it carries are taken by the other cargo pinned there.",
    ]);
  });

  it("calls the ends of a flat rack its left and right end", () => {
    const pinned = line(1200, 1000, 1000, 500, 1, doors);
    const on = (type: string) => pinnedWords(pinned, { loads: [loadOf(type, [{ lineId: pinned.id }])] });
    expect(on("40fr")).toBe("at the right end");
    expect(on("40dc")).toBe("at the doors");
    expect(pinnedWords(pinned, { loads: ["40fr", "40dc"].map((type) => loadOf(type, [{ lineId: pinned.id }])) })).toBe("at the doors (the right end of a flat rack)");
  });
});

describe("why a piece is not loaded, and other sentences", () => {
  it("names the types that take a piece where not every one of their kind does", () => {
    expect(reasonOf([line(13000, 1000, 1000, 2000)], ["20ot", "40ot"])).toEqual(["Does not fit the nominated equipment. It needs a standard container: a 45' HQ."]);
    expect(reasonOf([line(4000, 2338, 2700, 1000, 1, { canTurn: false })], ["20dc"])).toEqual(["Does not fit the nominated equipment. It needs an open top: a 20' Hard-Top or a 40' Hard-Top."]);
  });

  it("says when the weight set for a heavy piece stops it", () => {
    const press = (weightKg: number) => reasonOf([line(3000, 2000, 2000, weightKg)], ["20dc"])[0];
    expect(press(12000)).toBe("Weighs 12,000 kg a piece, over the 10,000 kg set in Settings as the most for a heavy piece in a standard container. It needs an open top.");
    // No promise of 24,000 kg to a piece of 24,001 kg when 10,000 kg is the most planned.
    expect(press(24000)).toContain("over the 10,000 kg set in Settings");
    expect(press(24001)).toContain("The most on that length is 10,000 kg, on a 20' DC.");
  });

  it("promises no more on a length than the planner puts there", () => {
    const coil = (weightKg: number) => reasonOf([line(1000, 1000, 1000, weightKg)], ["20dc"]);
    expect(coil(14401)[0]).toContain("The most on that length is 9,600 kg, on a 20' DC.");
    expect(coil(9601)[0]).toContain("The most on that length is 9,600 kg, on a 20' DC.");
    expect(coil(9600)).toEqual([]);
  });

  it("says what of a piece loaded through the doors is too much for the roof", () => {
    const warning = (length: number, width: number) => ruleWarnings(loadOf("20ot", [{ length, width, height: 2000 }]), "mm")[0];
    expect(warning(5000, 2294)).toBe("Too wide for the roof opening: loaded through the doors.");
    expect(warning(5800, 2000)).toBe("Too long for the roof opening: loaded through the doors.");
    expect(warning(5800, 2294)).toBe("Too long and wide for the roof opening: loaded through the doors.");
  });

  it("does not say a long piece is alone where there are two", () => {
    expect(perLoad(plan([line(13000, 1000, 1000, 3000, 2)]))).toEqual(["40' FR: 2"]);
    expect(END_WALLS_NOTE).not.toContain("Nothing else");
  });

  it("gives the whole stretch of a piece hanging over a flat rack's ends", () => {
    const [run] = loadingRuns(loadOf("40fr", [{ length: 13000, z: -674 }]));
    expect(whereText(run!, "left end wall", (mm) => `${mm} mm`)).toBe("674 mm over the left end wall to 12326 mm from it");
  });
});
