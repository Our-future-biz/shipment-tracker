import { describe, expect, it } from "vitest";
import { balanceOf, floorOverloads, loadBedding } from "./balance";
import { containersWith, DEFAULT_RULES } from "./containers";
import { fitIn, type CargoLine } from "./gauge";
import type { PlacedPiece } from "./plan";
import { rearranged } from "./rearrange";

const line = (id: string, l: number, w: number, h: number, kg: number, colli: number, more: Partial<CargoLine> = {}): CargoLine => ({ id, name: id, lengthMm: l, widthMm: w, heightMm: h, weightKg: kg, colli, canTurn: true, stackable: false, ...more });
const container = containersWith(DEFAULT_RULES).find((c) => c.id === "20dc")!;
const stretches = (pieces: PlacedPiece[]) => floorOverloads({ container, pieces, totalWeightKg: 0 }).length;
const bedding = (pieces: PlacedPiece[]) => loadBedding({ container, pieces }, true);

describe("a load brought into balance (rearranged)", () => {
  // Three 6 t machines pinned to the doors and three light cartons, as the packing put them in a 20'
  // (the random plans of the system-30 review): the machines together at the doors, far out of balance.
  const machine = line("machine", 1000, 1100, 500, 6000, 3, { stackable: true, topLoadKg: 1000, pinEnd: "doors" });
  const carton = line("carton", 400, 800, 1000, 100, 3, { canTurn: false });
  const lineOf = new Map([machine, carton].map((l) => [l.id, l]));
  const at = (l: CargoLine, x: number, z: number, length: number, width: number): PlacedPiece => ({ lineId: l.id, name: l.name, x, y: 0, z, length, width, height: l.heightMm, weightKg: l.weightKg, crosswise: false });
  const asLoaded = [at(carton, 576, 0, 800, 400), at(carton, 976, 0, 800, 400), at(carton, 1376, 0, 800, 400), at(machine, 176, 4698, 1100, 1000), at(machine, 1176, 4698, 1100, 1000), at(machine, 676, 3598, 1100, 1000)];

  it("does not turn its one stretch of floor to bed into several", () => {
    expect(balanceOf(asLoaded, container).ok).toBe(false);
    expect(stretches(asLoaded)).toBe(1);
    const moved = rearranged(asLoaded, container, (id) => (lineOf.get(id)!.pinEnd === "doors" ? 2 : 1), (id) => fitIn(container, lineOf.get(id)!), () => true);
    // The first layout in balance was taken before: the machines apart, three stretches to bed. One
    // with the machines end to end in the middle is in balance too, on a single stretch.
    expect(moved).not.toBeNull();
    expect(balanceOf(moved!, container).ok).toBe(true);
    expect(stretches(moved!)).toBe(1);
    expect(bedding(moved!)).toBeLessThanOrEqual(bedding(asLoaded));
  });
});
