import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lineInUnit, type CargoDimensionLine } from "@/lib/cargo";
import { rowKey } from "@/lib/rowKey";
import { dimsTyped, heldLines, keptRows, redrawsLines, refusedAfterRedraw } from "./CargoDetailsTab";

// After a "changed meanwhile" refusal, Cargo Details' next save of its dimension lines is held to
// the lines the table was drawn from - never to fresher lines it did not show (round-4 review: an
// open row's save would then write the old lines over a colleague's save, unasked).

const line = (pieces: string): CargoDimensionLine => ({ containerId: null, pieces, lengthCm: "100", widthCm: "100", heightCm: "50", weightPerPcKg: "120", volumePerPcM3: "", packageType: "", stackable: "" });
const base = [line("10")];
const server = [line("12")];

describe("heldLines", () => {
  it("takes the server's lines when the table is redrawn with them", () => {
    expect(heldLines(base, server, { redraw: true })).toBe(server);
  });

  it("keeps the lines drawn while the table is not redrawn (a row open)", () => {
    expect(heldLines(base, server, { redraw: false })).toBe(base);
  });
});

describe("redrawsLines", () => {
  const at = { differs: true, forced: false, openRows: 1, refusedSinceSave: false };
  it("does not redraw over an open row normally", () => {
    expect(redrawsLines(at)).toBe(false);
  });
  it("redraws the lines read again after a refusal, also with a row open", () => {
    expect(redrawsLines({ ...at, refusedSinceSave: true })).toBe(true);
    expect(redrawsLines({ ...at, forced: true })).toBe(true);
  });
  it("redraws with no row open, never when nothing differs", () => {
    expect(redrawsLines({ ...at, openRows: 0 })).toBe(true);
    expect(redrawsLines({ ...at, differs: false, refusedSinceSave: true })).toBe(false);
  });
});

// A new line typed while an earlier save was on its way and was then refused: it stays under the lines read
// again, through both redraws - the rollback to the lines from before, then the fresh ones.
describe("a new row being typed through a refused save", () => {
  const isEmpty = (l: CargoDimensionLine) => !l.lengthCm;
  const [saved, typed, untouched] = [line("11"), { ...line("1"), lengthCm: "77" }, { ...line(""), lengthCm: "" }];
  const refused = { held: "before", gone: new Set([rowKey(saved)]) };

  it("is kept, and what the refused save carried, a closed row and an empty one are not", () => {
    const rows = [saved, typed, untouched];
    expect(keptRows(rows, { open: new Set([0, 1, 2]), gone: refused.gone, isEmpty })).toEqual([typed]);
    expect(keptRows(rows, { open: new Set([0]), gone: refused.gone, isEmpty })).toEqual([]);
  });

  it("is kept by no other redraw: the rows are then all the server's", () => {
    expect(keptRows([saved, typed], { open: new Set([1]), gone: undefined, isEmpty })).toEqual([]);
  });

  it("is told from the server's lines drawn since, so none of them is shown twice", () => {
    // The rollback drew the line from before; opened meanwhile, it is not a new one.
    const before = line("10");
    const after = refusedAfterRedraw(refused, "before", [before]);
    expect(keptRows([before, typed], { open: new Set([0, 1]), gone: after?.gone, isEmpty })).toEqual([typed]);
  });

  it("ends with the lines read again: the refusal is over once other lines than before it are drawn", () => {
    expect(refusedAfterRedraw(refused, "before", [line("10")])).not.toBeNull();
    expect(refusedAfterRedraw(refused, "read again", [line("12")])).toBeNull();
    expect(refusedAfterRedraw(null, "before", [])).toBeNull();
  });
});

describe("dimsTyped", () => {
  it("is true once a figure is typed, and false for lines only drawn", () => {
    const at = { sent: "", base };
    expect(dimsTyped(base.map(lineInUnit), at)).toBe(false);
    expect(dimsTyped([line("7")], at)).toBe(true);
  });

  it("takes the rounding of a line in inches for no change", () => {
    const inches: CargoDimensionLine = { ...line("4"), dimensionUnit: "in", lengthCm: "121.92", widthCm: "101.6", heightCm: "33.33" };
    const drawn = lineInUnit(inches);
    expect(dimsTyped([drawn], { sent: "", base: [inches] })).toBe(false);
    expect(dimsTyped([{ ...drawn, pieces: "5" }], { sent: "", base: [inches] })).toBe(true);
  });
});

// The browser's Back took the tab away with the field never left, and a reload dropped it: the figure was gone unsaid.
it("keeps what is typed in either table when the page is left without leaving the field", () => {
  const tab = readFileSync(join(__dirname, "CargoDetailsTab.tsx"), "utf8");
  expect(tab).toMatch(/useKeepTyped\(\s*\(\) => typedInItems\(\) \|\| typedInDims\(\),\s*\(\) => \{\s*if \(typedInItems\(\)\) persistItems\(\);\s*if \(typedInDims\(\)\) persistDims\(\);/);
});
