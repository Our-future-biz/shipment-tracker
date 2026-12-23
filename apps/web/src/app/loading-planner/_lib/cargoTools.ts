// Tools of the cargo table (Council Outlay 14, P3 and P5): standard units that fill a line's sizes,
// rows pasted straight from a spreadsheet, a line copied or moved, and whether a plan's cargo still
// is the linked job's. Pure, so they are tested without React.

import { isBlank, newDraftLine, type DraftLine } from "./cargoForm";
import { decimalMark, sheetColli, sheetNumber, sizeReading, weightReading } from "./cargoNumber";
import { CONTAINERS } from "./containers";
import { toMm, type DimUnit } from "./units";

/** A unit load of a usual size: picking it fills a line's name and sizes; the weight and the colli stay the user's. */
export interface StandardUnit {
  key: string;
  /** As the menu offers it, with its sizes. */
  label: string;
  /** What a line with no name is called after it. */
  name: string;
  lengthMm: number;
  widthMm: number;
  /** Only where the unit itself has a height: a pallet's height is its cargo's. */
  heightMm?: number;
}

export const STANDARD_UNITS: StandardUnit[] = [
  { key: "eur", name: "EUR pallet", label: "EUR pallet 1200 × 800", lengthMm: 1200, widthMm: 800 },
  { key: "industrial", name: "Industrial pallet", label: "Industrial pallet 1200 × 1000", lengthMm: 1200, widthMm: 1000 },
  { key: "half", name: "Half pallet", label: "Half pallet 800 × 600", lengthMm: 800, widthMm: 600 },
  { key: "ibc", name: "IBC", label: "IBC 1200 × 1000 × 1160", lengthMm: 1200, widthMm: 1000, heightMm: 1160 },
  { key: "drum", name: "Drum 200 l", label: "Drum 200 l, 585 × 585 × 880", lengthMm: 585, widthMm: 585, heightMm: 880 },
];

/** The line with a standard unit's sizes; its name is filled only while it has none. */
export function withStandardUnit(line: DraftLine, unit: StandardUnit): DraftLine {
  return { ...line, name: line.name.trim() ? line.name : unit.name, lengthMm: unit.lengthMm, widthMm: unit.widthMm, ...(unit.heightMm ? { heightMm: unit.heightMm } : {}) };
}

/** A copy of a line right under it, to change one figure of. */
export function duplicateLine(lines: DraftLine[], id: string, newId: () => string): DraftLine[] {
  const at = lines.findIndex((l) => l.id === id);
  if (at < 0) return lines;
  return [...lines.slice(0, at + 1), { ...lines[at]!, id: newId() }, ...lines.slice(at + 1)];
}

/** A line moved one place up (-1) or down (+1); the list as it is when it cannot move. */
export function moveLine(lines: DraftLine[], id: string, by: -1 | 1): DraftLine[] {
  const at = lines.findIndex((l) => l.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= lines.length) return lines;
  const next = [...lines];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/** Words, so a name: not a figure with its unit or a size ("1200 mm", "1200x800"), nor a formula's error ("#REF!"). */
const isWords = (cell: string) =>
  /\p{L}/u.test(cell) && !/^-?\d[\d.,\sx×*]*(?:mm|cm|m|kg|t|ks|pcs)?$/i.test(cell.trim()) && !/^#(?:.*[!?]|N\/?A|NENÍ_K_DISPOZICI)$/iu.test(cell.trim());

/** A row number with its mark: "1." or "1)". */
const NUMBERED = /^(\d+)[.)]$/;

/** Whether the first column counts the rows: 1, 2, 3… */
const countsRows = (rows: readonly string[][]) => rows.length > 0 && rows.every((cells, i) => sheetNumber(cells[0]!) === i + 1);

/** Whether column `i` holds the colli of these rows: whole numbers, and not the weight of all the colli (weight × colli before it). */
function holdsColli(rows: readonly string[][], i: number): boolean {
  const at = (cells: string[], k: number) => sheetNumber(cells[k] ?? "");
  const filled = rows.filter((cells) => (cells[i] ?? "").trim() !== "");
  const whole = filled.every((cells) => Number.isInteger(at(cells, i)) && at(cells, i)! >= 1);
  const totals = filled.every((cells) => Math.abs(at(cells, i)! - (at(cells, i - 2) ?? 0) * (at(cells, i - 1) ?? 0)) < 0.5);
  return filled.length > 0 && whole && !totals;
}

/**
 * In which column the figures of each row start: 0 for a row with no name, 1 after a name, 2 after a
 * row number and a name. A first cell of words is a name. One that is a number may be a length, an
 * article number ("4711") or the row's number, and the rest of the table tells which (LP30-0720 to 0722).
 */
function figuresStart(table: readonly string[][], unit: DimUnit): (cells: string[]) => number {
  const isFigure = (cell: string | undefined) => sheetNumber(cell ?? "") !== null;
  const plain = (cell: string | undefined) => /^\d+$/.test((cell ?? "").trim());
  // Headings and empty rows tell nothing; "1." counts as 1.
  const rows = table.filter((cells) => cells.some(isFigure)).map((cells) => [cells[0]!.trim().replace(NUMBERED, "$1"), ...cells.slice(1)]);
  const numbered = rows.filter((cells) => isFigure(cells[0]));
  const counted = countsRows(numbered);
  // "1 | Pallet | 1200 | …": most rows without a name in front have it in the second cell. One cell of words among sizes is no name.
  const nameless = rows.filter((cells) => !cells[0] || isFigure(cells[0]));
  const wordsSecond = nameless.filter((cells) => isWords(cells[1] ?? "")).length;
  const namedSecond = wordsSecond > 0 && wordsSecond * 2 >= nameless.length;
  // "1 | 4711 | 1200 | 800 | 1000 | 400 | 2": a row number, an article number and five figures.
  const numberedSecond = counted && numbered.every((cells) => plain(cells[1])) && holdsColli(numbered, 6);
  // Another row of the table has its name in the first cell.
  const namedFirst = rows.some((cells) => isWords(cells[0]!) && cells.slice(1, 6).filter(isFigure).length >= 3);
  // Six figures: the colli stand where they do after a name. A row number is never a size in mm or cm.
  const sixFigures = numbered.every((cells) => plain(cells[0])) && holdsColli(numbered, 5);
  const firstIsName = namedFirst || sixFigures || (counted && unit !== "m");
  return (cells) => {
    const first = cells[0]!.trim();
    const isNumber = isFigure(first) || NUMBERED.test(first);
    if (first && !isNumber) return 1;
    if (namedSecond || (first && numberedSecond)) return 2;
    return isFigure(first) && !firstIsName ? 0 : 1;
  };
}

/**
 * Rows copied from a spreadsheet as cargo lines, or null when the text is no table (so a plain
 * paste into a cell stays a plain paste). The columns are read in the table's own order: an
 * optional name first, then length, width, height (in `unit`), weight per piece (kg) and colli. A
 * row with fewer figures keeps what it has and shows as a line to finish; a heading row and empty
 * rows are left out. Colli missing means 1. A column of row numbers before
 * the name is left out.
 */
export function pastedLines(text: string, unit: DimUnit, newId: () => string): DraftLine[] | null {
  const rows = text
    .replace(/\r/g, "")
    .split("\n")
    .map((row) => row.split("\t"))
    .filter((cells) => cells.some((c) => c.trim()));
  // A table: more than one row, or one row of several cells.
  if (rows.length === 0 || (rows.length === 1 && rows[0]!.length < 3)) return null;
  const startOf = figuresStart(rows, unit);
  const read = rows.map((cells) => {
    const start = startOf(cells);
    return { name: start > 0 ? cells[start - 1]!.trim() : "", figures: cells.slice(start, start + 5), rest: cells.slice(start) };
  });
  // A list written to three decimals ("1200.000 | 25.000 | 2.000") says so in one of its figures. Sizes in metres always have them, and say nothing of the weights.
  const sizeDecimals = decimalMark(read.flatMap((row) => row.figures.slice(0, 3)), sizeReading(unit));
  const decimals = decimalMark(read.map((row) => row.figures[3] ?? ""), weightReading()) || (unit === "m" ? "" : sizeDecimals);
  const lines: DraftLine[] = [];
  for (const { name, figures, rest } of read) {
    // A heading row, or a row of words: no figure in it.
    if (rest.every((cell) => sheetNumber(cell) === null)) continue;
    const size = (cell: string | undefined) => {
      const v = sheetNumber(cell ?? "", sizeReading(unit, sizeDecimals));
      return v !== null && v > 0 ? toMm(v, unit) : null;
    };
    const kg = sheetNumber(figures[3] ?? "", weightReading(decimals));
    const colli = sheetColli(figures[4] ?? "", decimals);
    lines.push({
      ...newDraftLine(newId()),
      name: name.slice(0, 120),
      lengthMm: size(figures[0]),
      widthMm: size(figures[1]),
      heightMm: size(figures[2]),
      weightKg: kg !== null && kg > 0 ? kg : null,
      colli: colli !== null && colli >= 1 ? Math.floor(colli) : 1,
    });
  }
  return lines.length > 0 ? lines : null;
}

/** A line as it is compared: its figures only. A name, an id and "may turn" are the plan's own. */
const figuresOf = (l: DraftLine) => [l.lengthMm, l.widthMm, l.heightMm, l.weightKg, l.colli, l.stackable].join("|");

/**
 * Whether a plan's cargo is no longer the linked job's cargo: the two lists do not hold the same
 * lines by size, weight, colli and stackability, in any order. Blank lines do not count. It cannot
 * tell a change of the job from a change made in the plan on purpose: it says they differ.
 */
export function cargoDiffers(planLines: readonly DraftLine[], jobLines: readonly DraftLine[]): boolean {
  const key = (lines: readonly DraftLine[]) => lines.filter((l) => !isBlank(l)).map(figuresOf).sort().join("\n");
  return key(planLines) !== key(jobLines);
}

/**
 * The colour each cargo line is drawn in, as a place in the palette (Council Outlay 14, C1): by its
 * row in the cargo table, or - `byShipment`, in a plan of a sailing's box - by the shipment it
 * belongs to, so all of a shipment's pieces share one colour. A line with no shipment keeps a
 * colour of its own after the shipments'.
 */
export function colourIndexes(lines: readonly { id: string; group?: string }[], byShipment: boolean): Map<string, number> {
  if (!byShipment) return new Map(lines.map((line, index) => [line.id, index]));
  const groups: string[] = [];
  for (const line of lines) if (line.group && !groups.includes(line.group)) groups.push(line.group);
  let loose = groups.length;
  return new Map(lines.map((line) => [line.id, line.group ? groups.indexOf(line.group) : loose++]));
}

/** The shipments a box plan holds, in the order of the cargo table: what "Colour by shipment" colours by. */
export const shipmentsOf = (lines: readonly { group?: string }[]): string[] => [...new Set(lines.flatMap((line) => line.group ?? []))];

/** What a plan came to, for the lists: "2 × 40' HC · 3 colli not loaded"; "" when nothing is loaded and nothing left out. */
export function resultWords(result: { equipment: { name: string; count: number }[]; notLoaded: number } | null | undefined): string {
  if (!result) return "";
  return [result.equipment.map((e) => `${e.count} × ${e.name}`).join(" + "), result.notLoaded > 0 ? `${result.notLoaded} colli not loaded` : ""].filter(Boolean).join(" · ");
}

/**
 * What a plan of a sailing's box says about the sailing's containers: null while the plan needs no
 * more than the sailing has (or holds no cargo), else the sentence. A sailing whose container type
 * the planner does not have (a 20' HOT, a 20' RF) is said to be so plainly: nominating it could not
 * judge the box (COL-2556).
 */
export function boxVerdict(loads: readonly { container: { name: string } }[], notLoaded: number, sailing: { containerType: string; containerCount: number }): string | null {
  const has = `${sailing.containerCount} × ${sailing.containerType}`;
  const needs = loads.length;
  if (needs === 0 && notLoaded === 0) return null;
  if (!CONTAINERS.some((c) => c.name === sailing.containerType))
    return `The Loading Planner has no ${sailing.containerType} container type, so it cannot judge the sailing's ${has}. This plan uses the equipment the planner has.`;
  const other = loads.filter((l) => l.container.name !== sailing.containerType).length;
  if (other > 0) return `This plan uses other equipment than the sailing's ${has}: nominate the sailing's container type to judge its box.`;
  if (needs > sailing.containerCount) return `The cargo needs ${needs} × ${sailing.containerType}; the sailing has ${has}.`;
  if (notLoaded > 0) return `${notLoaded} colli found no place in the sailing's ${has}.`;
  return null;
}

/**
 * Whether a plan of a sailing's box no longer holds the box's cargo (Council Outlay 14, C1): a
 * shipment joined or left the sailing, or the lines of a shipment that has its sizes changed. A
 * shipment with no sizes on its job is judged by its being there only: its sizes are typed in the
 * plan, which is no difference.
 */
export function boxCargoDiffers(planLines: readonly DraftLine[], jobLines: readonly DraftLine[]): boolean {
  const plan = planLines.filter((l) => !isBlank(l));
  const jobs = shipmentsOf(jobLines);
  const inPlan = shipmentsOf(plan);
  if (jobs.length !== inPlan.length || jobs.some((job) => !inPlan.includes(job))) return true;
  return jobs.some((job) => {
    const ofJob = jobLines.filter((l) => l.group === job);
    const sized = ofJob.every((l) => l.lengthMm !== null && l.widthMm !== null && l.heightMm !== null && l.weightKg !== null && l.colli !== null);
    return sized && cargoDiffers(plan.filter((l) => l.group === job), ofJob);
  });
}
