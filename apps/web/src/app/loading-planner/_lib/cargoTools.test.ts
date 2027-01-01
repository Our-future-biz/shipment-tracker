import { describe, expect, it } from "vitest";
import { newDraftLine, type DraftLine } from "./cargoForm";
import { boxCargoDiffers, boxVerdict, cargoDiffers, colourIndexes, duplicateLine, moveLine, pastedFigures, pastedLines, pastedWords, pasteProblem, resultWords, shipmentsOf, STANDARD_UNITS, withStandardUnit } from "./cargoTools";

let n = 0;
const newId = () => `id${++n}`;
const line = (more: Partial<DraftLine> = {}): DraftLine => ({ ...newDraftLine(newId()), name: "Crate", lengthMm: 2000, widthMm: 1000, heightMm: 1000, weightKg: 500, colli: 2, ...more });

describe("standard units (Council Outlay 14, P5)", () => {
  it("fill a line's sizes, and its name only while it has none", () => {
    const eur = STANDARD_UNITS.find((u) => u.key === "eur")!;
    expect(withStandardUnit(newDraftLine("a"), eur)).toMatchObject({ name: "EUR pallet", lengthMm: 1200, widthMm: 800, heightMm: null, weightKg: null, colli: 1 });
    expect(withStandardUnit(line({ name: "Tools", heightMm: 1500 }), eur)).toMatchObject({ name: "Tools", lengthMm: 1200, widthMm: 800, heightMm: 1500, weightKg: 500 });
  });

  it("give a height only where the unit has one", () => {
    expect(withStandardUnit(newDraftLine("a"), STANDARD_UNITS.find((u) => u.key === "ibc")!)).toMatchObject({ name: "IBC", lengthMm: 1200, widthMm: 1000, heightMm: 1160 });
    expect(withStandardUnit(newDraftLine("a"), STANDARD_UNITS.find((u) => u.key === "drum")!)).toMatchObject({ name: "Drum 200 l", lengthMm: 585, widthMm: 585, heightMm: 880 });
  });
});

describe("copying and moving a line", () => {
  const [a, b, c] = [line({ id: "a" }), line({ id: "b", name: "B" }), line({ id: "c" })];
  it("copies a line right under it, with an id of its own", () => {
    const out = duplicateLine([a, b, c], "b", () => "new");
    expect(out.map((l) => l.id)).toEqual(["a", "b", "new", "c"]);
    expect(out[2]).toMatchObject({ name: "B", lengthMm: 2000 });
  });
  it("moves a line one place, and leaves the list alone at its ends", () => {
    expect(moveLine([a, b, c], "b", -1).map((l) => l.id)).toEqual(["b", "a", "c"]);
    expect(moveLine([a, b, c], "b", 1).map((l) => l.id)).toEqual(["a", "c", "b"]);
    expect(moveLine([a, b, c], "a", -1)).toEqual([a, b, c]);
    expect(moveLine([a, b, c], "c", 1)).toEqual([a, b, c]);
  });
});

describe("rows pasted from a spreadsheet", () => {
  it("takes name, length, width, height, weight and colli, in the unit of the table", () => {
    const lines = pastedLines("Cargo\tL\tW\tH\tkg\tColli\nPallet\t120\t80\t150\t450\t12\nCrate\t2,5\t1\t1\t1 200\t", "cm", newId)!.lines;
    expect(lines.map((l) => [l.name, l.lengthMm, l.widthMm, l.heightMm, l.weightKg, l.colli])).toEqual([
      ["Pallet", 1200, 800, 1500, 450, 12],
      ["Crate", 25, 10, 10, 1200, 1],
    ]);
  });

  it("reads rows with no name, and keeps a row with figures missing as a line to finish", () => {
    const lines = pastedLines("1200\t800\t1500\t450\t4\r\n1200\t800\n", "mm", newId)!.lines;
    expect(lines.map((l) => [l.name, l.lengthMm, l.widthMm, l.heightMm, l.weightKg, l.colli])).toEqual([
      ["", 1200, 800, 1500, 450, 4],
      ["", 1200, 800, null, null, 1],
    ]);
  });

  const figures = (text: string, unit: "mm" | "cm" | "m" = "mm") =>
    pastedLines(text, unit, newId)!.lines.map((l) => [l.name, l.lengthMm, l.widthMm, l.heightMm, l.weightKg, l.colli]);

  it("takes a dot before three digits for thousands, as a comma", () => {
    expect(figures("A\t2.400\t1.200\t1.500\t1.250\t1.200")).toEqual([["A", 2400, 1200, 1500, 1250, 1200]]);
    expect(figures("A\t2,400\t1,200\t1,500\t1,250\t1,200")).toEqual([["A", 2400, 1200, 1500, 1250, 1200]]);
  });

  it("takes sizes in metres as metres, whatever the mark", () => {
    expect(figures("A\t1,200\t0,800\t2,535\t400\t2", "m")).toEqual([["A", 1200, 800, 2535, 400, 2]]);
    expect(figures("A\t1.200\t0.800\t2.535\t1.250\t2", "m")).toEqual([["A", 1200, 800, 2535, 1250, 2]]);
  });

  it("takes weights as decimals where their own column plainly writes three of them", () => {
    expect(figures("A\t1200\t800\t1000\t0,500\t2")).toEqual([["A", 1200, 800, 1000, 0.5, 2]]);
    expect(figures("A\t1200\t800\t1000\t0,500\t2\nB\t1200\t800\t1000\t1,250\t2").map((l) => l[4])).toEqual([0.5, 1.25]);
    expect(figures("A\t1200\t800\t1000\t400,5\t2\nB\t1200\t800\t1000\t1,250\t2").map((l) => l[4])).toEqual([400.5, 1250]);
  });

  it("reads a list written to three decimals throughout", () => {
    expect(figures("A\t1200.000\t800.000\t1000.000\t450.000\t2.000")).toEqual([["A", 1200, 800, 1000, 450, 2]]);
    expect(figures("A\t800,000\t600,000\t40,000\t25,000\t2,000")).toEqual([["A", 800, 600, 40, 25, 2]]);
    expect(figures("A\t120.500\t80.000\t100.000\t450.000\t2.000", "cm")).toEqual([["A", 1205, 800, 1000, 450, 2]]);
    expect(figures("A\t1.200\t0.800\t1.000\t450.000\t2.000", "m")).toEqual([["A", 1200, 800, 1000, 450, 2]]);
  });

  it("reads metres pasted into a table in mm", () => {
    expect(figures("A\t1,200\t0,800\t1,000\t400\t2")).toEqual([["A", 1200, 800, 1000, 400, 2]]);
  });

  it("takes a number before the figures for the name, not for the length", () => {
    expect(figures("4711\t1200\t800\t1000\t400\t2")).toEqual([["4711", 1200, 800, 1000, 400, 2]]);
    expect(figures("1\t1200\t800\t1000\t400\t2")).toEqual([["1", 1200, 800, 1000, 400, 2]]);
    expect(figures("Crate\t1200\t800\t1000\t400\t2\n4711\t1200\t800\t1000\t400")).toEqual([["Crate", 1200, 800, 1000, 400, 2], ["4711", 1200, 800, 1000, 400, 1]]);
  });

  it("leaves out a column of row numbers before the name", () => {
    expect(figures("No.\tCargo\tL\tW\tH\tkg\tColli\n1\tCrate\t1200\t800\t1000\t400\t2\n2\t4711\t1500\t1000\t1200\t650\t3")).toEqual([
      ["Crate", 1200, 800, 1000, 400, 2],
      ["4711", 1500, 1000, 1200, 650, 3],
    ]);
    expect(figures("1\t4711\t1200\t800\t1000\t400\t2")).toEqual([["4711", 1200, 800, 1000, 400, 2]]);
  });

  it("leaves the row numbers out when they are written 1. or are missing in a row", () => {
    const crate = ["Crate", 1200, 800, 1000, 400, 2];
    const box = ["#2 Box", 1500, 1000, 1200, 650, 3];
    expect(figures("1.\tCrate\t1200\t800\t1000\t400\t2\n2.\t#2 Box\t1500\t1000\t1200\t650\t3")).toEqual([crate, box]);
    expect(figures("1\tCrate\t1200\t800\t1000\t400\t2\n\t#2 Box\t1500\t1000\t1200\t650\t3")).toEqual([crate, box]);
    expect(figures("\tCrate\t1200\t800\t1000\t400\t2")).toEqual([crate]);
    expect(figures("1.\t4711\t1200\t800\t1000\t400\t2")).toEqual([["4711", 1200, 800, 1000, 400, 2]]);
    expect(figures("3.\t1200\t800\t1000\t400")).toEqual([["3.", 1200, 800, 1000, 400, 1]]);
    expect(figures("\t1200\t800\t1000\t400\t2")).toEqual([["", 1200, 800, 1000, 400, 2]]);
  });

  it("takes an unreadable size for a size to fill in, not for a name", () => {
    expect(figures("1200\tn/a\t1000\t400\t2\n1200\t800\t1000\t400\t2\n1300\t800\t1000\t400\t2")[0]).toEqual(["", 1200, null, 1000, 400, 2]);
    expect(figures("1200\t#REF!\t1000\t400\t2")).toEqual([["", 1200, null, 1000, 400, 2]]);
  });

  it("keeps the first figure as the length where a volume, a total weight or nothing follows the colli", () => {
    expect(figures("1200\t800\t1000\t400\t2\t0,96")).toEqual([["", 1200, 800, 1000, 400, 2]]);
    expect(figures("1200\t800\t1000\t400\t2\t800")).toEqual([["", 1200, 800, 1000, 400, 2]]);
    expect(figures("1200\t800\t1000\t400\t2")).toEqual([["", 1200, 800, 1000, 400, 2]]);
    expect(figures("1200\t800 mm\t1000\t400\t2")).toEqual([["", 1200, 800, 1000, 400, 2]]);
    expect(figures("1\t2\t1\t400\t2", "m")).toEqual([["", 1000, 2000, 1000, 400, 2]]);
  });

  it("reads cells with their units, each in its own", () => {
    expect(figures("A\t1200 mm\t800 mm\t1000 mm\t400 kg\t2 ks")).toEqual([["A", 1200, 800, 1000, 400, 2]]);
    expect(figures("A\t120 cm\t0,8 m\t1000\t0,4 t\t2 pcs\nB\t1.200 m\t80 cm\t100 cm\t1.250 kg\t1.200 ks")).toEqual([["A", 1200, 800, 1000, 400, 2], ["B", 1200, 800, 1000, 1250, 1200]]);
    expect(figures("1200 mm\t800 mm\t1000 mm\t400 kg\t2 ks")).toEqual([["", 1200, 800, 1000, 400, 2]]);
    expect(figures("6 m\t1200\t800\t1000\t400\t2")).toEqual([["6 m", 1200, 800, 1000, 400, 2]]);
    // A weight among the sizes is no size.
    expect(figures("A\t1200 kg\t800\t1000\t400\t2")[0]).toEqual(["A", null, 800, 1000, 400, 2]);
  });

  it("leaves a colli it cannot read to be filled in; an empty one is 1", () => {
    expect(figures("A\t1200\t800\t1000\t400\t0\nB\t1200\t800\t1000\t400\t-3\nC\t1200\t800\t1000\t400\tdva\nD\t1200\t800\t1000\t400\t2,7\nE\t1200\t800\t1000\t400\t").map((l) => l[5])).toEqual([null, null, null, null, 1]);
  });

  it("reads a list parted by semicolons, and no text that only has some in it", () => {
    expect(figures('Cargo;L;W;H;kg;Colli\nTEST A;1200;800;1000;400;2\r\n"B; big";1500;1000;1200;650,5;3\n')).toEqual([["TEST A", 1200, 800, 1000, 400, 2], ["B; big", 1500, 1000, 1200, 650.5, 3]]);
    expect(pastedLines("Pump; 2 spare parts; tools", "mm", newId)).toBeNull();
  });

  it("takes rows parted by a carriage return alone", () => {
    expect(figures("A\t1200\t800\t1000\t400\t2\rB\t1500\t1000\t1200\t650\t3")).toEqual([["A", 1200, 800, 1000, 400, 2], ["B", 1500, 1000, 1200, 650, 3]]);
  });

  it("keeps a name with a line break or quotes in its cell whole", () => {
    expect(figures('"TEST Bedna\nhorní"\t1200\t800\t1000\t400\t2\n"Pipe 5"" long"\t1500\t1000\t1200\t650\t3\n5" pipe\t1500\t1000\t1200\t650\t3').map((l) => l[0])).toEqual(["TEST Bedna horní", 'Pipe 5" long', '5" pipe']);
    expect(figures('"Pump" spare\t1200\t800\t1000\t400\t2')[0]![0]).toBe('"Pump" spare');
  });

  it("leaves out a row of totals, and says so with the names it cut", () => {
    const rows = pastedLines(`Bedna\t1200\t800\t1000\t400\t2\nCelkem\t\t\t\t400\t2\n${"A".repeat(130)}\t1200\t800\t1000\t\t2\nTotal station\t500\t500\t500\t20\t1`, "mm", newId)!;
    expect(rows.lines.map((l) => l.name.slice(0, 13))).toEqual(["Bedna", "AAAAAAAAAAAAA", "Total station"]);
    expect(pastedWords(rows, "mm", rows.lines)).toBe("3 lines pasted, sizes without a unit read in mm; 1 still lacks a figure; 1 row of totals left out; 1 name cut to 120 characters.");
    // The figure filled in since is no longer missed.
    expect(pastedWords(rows, "mm", rows.lines.map((l) => ({ ...l, weightKg: 10 })))).toBe("3 lines pasted, sizes without a unit read in mm; 1 row of totals left out; 1 name cut to 120 characters.");
    expect(pastedLines("Celkem\t\t\t\t400\t2", "mm", newId)).toBeNull();
  });

  it("is no table for a plain word or a single figure: a paste into a cell stays a paste", () => {
    expect(pastedLines("Pallet", "mm", newId)).toBeNull();
    expect(pastedLines("1200", "mm", newId)).toBeNull();
    expect(pastedLines("Name\tLength\tWidth", "mm", newId)).toBeNull();
    expect(pastedLines("", "mm", newId)).toBeNull();
  });
});

describe("a paste into one cell", () => {
  it("puts two cells into the figure and the one right of it", () => {
    expect(pastedFigures("1200\t800\n", "lengthMm", "mm")).toEqual({ lengthMm: 1200, widthMm: 800 });
    expect(pastedFigures("400\t2", "weightKg", "mm")).toEqual({ weightKg: 400, colli: 2 });
    expect(pastedFigures("100\t400", "heightMm", "cm")).toEqual({ heightMm: 1000, weightKg: 400 });
  });

  it("reads a figure in the unit written with it", () => {
    expect(pastedFigures("1200 mm", "lengthMm", "cm")).toEqual({ lengthMm: 1200 });
    expect(pastedFigures("0,4 t", "weightKg", "mm")).toEqual({ weightKg: 400 });
  });

  it("leaves everything else alone", () => {
    for (const text of ["1200", "Pallet", "1200\tPallet", "1200\t800\t1000", "400 kg", "1200\n800"]) expect(pastedFigures(text, "lengthMm", "mm")).toBeNull();
    expect(pastedFigures("2\t3", "colli", "mm")).toBeNull();
  });

  it("says what cannot be pasted instead of gluing it together", () => {
    expect(pasteProblem("1200 x 800", "lengthMm")).toBe("“1200 x 800” was not pasted: it does not read as one figure.");
    expect(pasteProblem("400\t2", "colli")).not.toBeNull();
    expect(pasteProblem("Pallet", "weightKg")).not.toBeNull();
    expect(pasteProblem("TEST A\nTEST B\nTEST C\n", "name")).toMatch(/^“TEST A TEST B TEST C” was not pasted: it is several cells/);
    for (const text of ["1200", "1 200,5", "1.200 mm", ""]) expect(pasteProblem(text, "lengthMm")).toBeNull();
    for (const text of ["Pallet 2 of 3\n", "Pump; spare parts"]) expect(pasteProblem(text, "name")).toBeNull();
  });
});

describe("whether a plan's cargo is still the job's (P3)", () => {
  it("is the same whatever the order, the names and the ids", () => {
    const job = [line({ name: "Pallet" }), line({ name: "Crate", lengthMm: 3000 })];
    const plan = [line({ name: "Big crate", lengthMm: 3000, canTurn: false }), line({ name: "Pallets" }), newDraftLine("blank")];
    expect(cargoDiffers(plan, job)).toBe(false);
  });

  it("differs when a size, a weight, the colli or a line changed", () => {
    const job = [line(), line({ lengthMm: 3000 })];
    expect(cargoDiffers([line(), line({ lengthMm: 3100 })], job)).toBe(true);
    expect(cargoDiffers([line({ weightKg: 600 }), line({ lengthMm: 3000 })], job)).toBe(true);
    expect(cargoDiffers([line({ colli: 3 }), line({ lengthMm: 3000 })], job)).toBe(true);
    expect(cargoDiffers([line()], job)).toBe(true);
    expect(cargoDiffers([], [])).toBe(false);
  });
});

describe("a plan of a sailing's box (Council Outlay 14, C1)", () => {
  const lines = [{ id: "a", group: "CZ1" }, { id: "b", group: "CZ2" }, { id: "c", group: "CZ1" }, { id: "d" }, { id: "e" }];

  it("colours a line by its row, or by its shipment so a shipment's pieces share one colour", () => {
    expect([...colourIndexes(lines, false).values()]).toEqual([0, 1, 2, 3, 4]);
    expect([...colourIndexes(lines, true).entries()]).toEqual([["a", 0], ["b", 1], ["c", 0], ["d", 2], ["e", 3]]);
    expect(shipmentsOf(lines)).toEqual(["CZ1", "CZ2"]);
  });

  it("says what a plan came to, for the lists", () => {
    expect(resultWords({ equipment: [{ name: "40' HC", count: 2 }, { name: "20' FR", count: 1 }], notLoaded: 3 })).toBe("2 × 40' HC + 1 × 20' FR · 3 colli not loaded");
    expect(resultWords({ equipment: [{ name: "40' HC", count: 1 }], notLoaded: 0 })).toBe("1 × 40' HC");
    expect(resultWords({ equipment: [], notLoaded: 0 })).toBe("");
    expect(resultWords(null)).toBe("");
  });

  it("says when the cargo needs more than the sailing has", () => {
    const hc = { container: { name: "40' HC" } };
    const sailing = { containerType: "40' HC", containerCount: 1 };
    expect(boxVerdict([hc], 0, sailing)).toBeNull();
    expect(boxVerdict([], 0, sailing)).toBeNull();
    expect(boxVerdict([hc, hc], 0, sailing)).toBe("The cargo needs 2 × 40' HC; the sailing has 1 × 40' HC.");
    expect(boxVerdict([hc], 4, sailing)).toBe("4 colli found no place in the sailing's 1 × 40' HC.");
    expect(boxVerdict([{ container: { name: "40' FR" } }], 0, sailing)).toMatch(/^This plan uses other equipment than the sailing's 1 × 40' HC/);
    expect(boxVerdict([hc, hc], 0, { containerType: "40' HC", containerCount: 2 })).toBeNull();
  });

  it("says plainly when the planner has no container of the sailing's type, instead of asking to nominate it (COL-2556)", () => {
    const hc = { container: { name: "40' HC" } };
    const words = boxVerdict([hc], 0, { containerType: "20' HOT", containerCount: 1 });
    expect(words).toBe("The Loading Planner has no 20' HOT container type, so it cannot judge the sailing's 1 × 20' HOT. This plan uses the equipment the planner has.");
    expect(words).not.toMatch(/nominate/);
    // Nothing planned: still nothing to say.
    expect(boxVerdict([], 0, { containerType: "20' RF", containerCount: 1 })).toBeNull();
  });
});

describe("a box plan against its sailing's cargo", () => {
  const draft = (id: string, group: string, over: Partial<DraftLine> = {}): DraftLine => ({ ...newDraftLine(id), name: group, lengthMm: 1200, widthMm: 800, heightMm: 1000, weightKg: 300, colli: 2, group, ...over });
  const job = [draft("a", "CZ1"), draft("b", "CZ2", { lengthMm: null, widthMm: null, heightMm: null })];

  it("does not mind sizes typed for a shipment that has none", () => {
    expect(boxCargoDiffers(job, job)).toBe(false);
    expect(boxCargoDiffers([job[0]!, draft("b", "CZ2", { lengthMm: 500, widthMm: 400, heightMm: 300 })], job)).toBe(false);
  });

  it("counts the colli of a shipment with no sizes, all its lines together", () => {
    const bare = { lengthMm: null, widthMm: null, heightMm: null };
    const now = [draft("a", "CZ2", { ...bare, colli: 2 }), draft("b", "CZ2", { ...bare, colli: 3 })];
    expect(boxCargoDiffers([draft("p", "CZ2", { colli: 5 })], now)).toBe(false);
    expect(boxCargoDiffers([draft("p", "CZ2", { colli: 2 })], now)).toBe(true);
    expect(boxCargoDiffers([draft("p", "CZ2", { colli: 2 })], [{ ...now[0]!, colli: null }, now[1]!])).toBe(false);
  });

  it("does not mind the letters of a job number, which follow the Freight Mode", () => {
    const [before, after] = ["CZLCL00000053", "CZFCL00000053"].map((group) => [draft("a", group)]) as [DraftLine[], DraftLine[]];
    expect(boxCargoDiffers(before, after)).toBe(false);
    expect(boxCargoDiffers([draft("a", "CZLCL00000053", { colli: 3 })], after)).toBe(true);
  });

  it("says when a shipment joined or left, or a sized shipment's lines changed", () => {
    expect(boxCargoDiffers([job[0]!], job)).toBe(true);
    expect(boxCargoDiffers([...job, draft("c", "CZ3")], job)).toBe(true);
    expect(boxCargoDiffers([draft("a", "CZ1", { colli: 3 }), job[1]!], job)).toBe(true);
  });
});
