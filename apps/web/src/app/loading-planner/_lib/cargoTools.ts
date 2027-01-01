// Tools of the cargo table (Council Outlay 14, P3 and P5): standard units that fill a line's sizes,
// rows pasted straight from a spreadsheet, a line copied or moved, and whether a plan's cargo still
// is the linked job's. Pure, so they are tested without React.

import { isBlank, missingFigures, newDraftLine, type DraftLine } from "./cargoForm";
import { colliCell, decimalMark, figureText, sheetNumber, sizeCell, sizeReading, splitUnit, weightCell, weightReading } from "./cargoNumber";
import { CONTAINERS } from "./containers";
import { sameJobNumber } from "./jobCargo";
import type { DimUnit } from "./units";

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

/**
 * The rows of a table as text, blank ones left out. A cell in quotes is one cell even with a line break
 * inside, as spreadsheets write it; a quote in it is doubled.
 */
function splitCells(text: string, mark: "\t" | ";"): string[][] {
  const rows: string[][] = [[]];
  // A cell in quotes that ends where a cell may end, or else everything up to the next mark or line break.
  const cell = mark === "\t" ? /(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))([\t\n]|$)/y : /(?:"((?:[^"]|"")*)"(?=[;\n]|$)|([^;\n]*))([;\n]|$)/y;
  for (let end = false; !end; ) {
    const [, quoted, plain, after] = cell.exec(text)!;
    rows.at(-1)!.push(quoted === undefined ? plain! : quoted.replace(/""/g, '"').replace(/\s+/g, " "));
    if (after === "\n") rows.push([]);
    end = after === "";
  }
  return rows.filter((cells) => cells.some((c) => c.trim()));
}

/** Whether a cell holds a figure, with its unit or without. */
const holdsFigure = (cell: string) => sheetNumber(splitUnit(cell).figure) !== null;

/** Pasted text as rows of cells: a spreadsheet's, or a list parted by semicolons (a .csv open in an editor). */
function tableRows(pasted: string): string[][] {
  const text = pasted.replace(/\r\n?/g, "\n");
  if (!text.includes("\t") && text.includes(";")) {
    const list = splitCells(text, ";");
    // Every row in cells, and one at least with a piece's sizes: else it is a text with semicolons in it.
    if (list.every((cells) => cells.length >= 3) && list.some((cells) => cells.filter(holdsFigure).length >= 3)) return list;
  }
  return splitCells(text, "\t");
}

/** A row that sums the others up. */
const TOTAL_ROW = /^(?:grand total|totals?|sum|suma|summe|gesamt|insgesamt|celkem|celkov[ýáé]|součet)(?!\p{L})/iu;

/** The most characters of a line's name. */
export const NAME_MAX = 120;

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
  // "1200 mm" in front is a length only where a size with its unit follows; else it may be a name ("6 m | 1200 | 800").
  const firstOf = (cells: string[]) => (["mm", "cm", "m"].includes(splitUnit(cells[1] ?? "").unit) ? splitUnit(cells[0]!).figure : cells[0]!).trim();
  // Headings and empty rows tell nothing; "1." counts as 1.
  const rows = table.filter((cells) => cells.some(holdsFigure)).map((cells) => [firstOf(cells).replace(NUMBERED, "$1"), ...cells.slice(1).map((cell) => splitUnit(cell).figure)]);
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
    const first = firstOf(cells);
    const isNumber = isFigure(first) || NUMBERED.test(first);
    if (first && !isNumber) return 1;
    if (namedSecond || (first && numberedSecond)) return 2;
    return isFigure(first) && !firstIsName ? 0 : 1;
  };
}

/** What a paste brought in, and what of it was left out: said under the table. */
export interface PastedRows {
  lines: DraftLine[];
  /** Rows that sum the others up ("Celkem"): no cargo. */
  totals: number;
  /** Names cut to the most a line holds. */
  cutNames: number;
}

/**
 * Rows copied from a spreadsheet as cargo lines, or null when the text is no table (so a plain
 * paste into a cell stays a plain paste). The columns are read in the table's own order: an
 * optional name first, then length, width, height (in `unit`, or the unit a cell names), weight per
 * piece (kg) and colli. A row with fewer figures keeps what it has and shows as a line to finish; a
 * heading row, a row of totals and empty rows are left out. An empty colli means 1; one that cannot be
 * read is left to be filled in. A column of row numbers before the name is left out.
 */
export function pastedLines(text: string, unit: DimUnit, newId: () => string): PastedRows | null {
  const rows = tableRows(text);
  // A table: more than one row, or one row of several cells.
  if (rows.length === 0 || (rows.length === 1 && rows[0]!.length < 3)) return null;
  const startOf = figuresStart(rows, unit);
  const read = rows.map((cells) => {
    const start = startOf(cells);
    return { name: start > 0 ? (cells[start - 1] ?? "").trim() : "", figures: cells.slice(start, start + 5), rest: cells.slice(start) };
  });
  // A list written to three decimals ("1200.000 | 25.000 | 2.000") says so in one of its figures. Sizes in metres always have them, and say nothing of the weights.
  const inUnits = (cells: string[], units: string[]) => cells.map(splitUnit).flatMap((cell) => (cell.unit === "" || units.includes(cell.unit) ? cell.figure : []));
  const sizeDecimals = decimalMark(inUnits(read.flatMap((row) => row.figures.slice(0, 3)), [unit]), sizeReading(unit));
  const decimals = decimalMark(inUnits(read.map((row) => row.figures[3] ?? ""), ["kg", "kgs"]), weightReading()) || (unit === "m" ? "" : sizeDecimals);
  const pasted: PastedRows = { lines: [], totals: 0, cutNames: 0 };
  for (const { name, figures, rest } of read) {
    // A heading row, or a row of words: no figure in it.
    if (!rest.some(holdsFigure)) continue;
    const [length = "", width = "", height = "", weight = "", colli = ""] = figures;
    const line: DraftLine = {
      ...newDraftLine(newId()),
      name: name.slice(0, NAME_MAX),
      lengthMm: sizeCell(length, unit, sizeDecimals),
      widthMm: sizeCell(width, unit, sizeDecimals),
      heightMm: sizeCell(height, unit, sizeDecimals),
      weightKg: weightCell(weight, decimals),
      colli: colli.trim() ? colliCell(colli, decimals) : 1,
    };
    // A piece named "Total ..." has its sizes; a sum has none.
    if (TOTAL_ROW.test(name) && line.lengthMm === null && line.widthMm === null && line.heightMm === null) {
      pasted.totals++;
      continue;
    }
    if (name.length > NAME_MAX) pasted.cutNames++;
    pasted.lines.push(line);
  }
  return pasted.lines.length > 0 ? pasted : null;
}

/** What a paste brought in, in a sentence, judged by the lines as they are now: a figure filled in since is no longer missed. */
export function pastedWords(pasted: PastedRows, unit: DimUnit, lines: readonly DraftLine[]): string {
  const ids = new Set(pasted.lines.map((line) => line.id));
  const unfinished = lines.filter((line) => ids.has(line.id) && missingFigures(line).length > 0).length;
  const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  return `${[
    `${count(pasted.lines.length, "line", "lines")} pasted, sizes without a unit read in ${unit}`,
    unfinished > 0 ? `${unfinished} still ${unfinished === 1 ? "lacks" : "lack"} a figure` : "",
    pasted.totals > 0 ? `${count(pasted.totals, "row", "rows")} of totals left out` : "",
    pasted.cutNames > 0 ? `${count(pasted.cutNames, "name", "names")} cut to ${NAME_MAX} characters` : "",
  ].filter(Boolean).join("; ")}.`;
}

/** The figure columns of the cargo table, in their order. */
export const FIGURE_FIELDS = ["lengthMm", "widthMm", "heightMm", "weightKg", "colli"] as const;
export type FigureField = (typeof FIGURE_FIELDS)[number];

const readCell = (field: FigureField, cell: string, unit: DimUnit) => (field === "colli" ? colliCell(cell) : field === "weightKg" ? weightCell(cell) : sizeCell(cell, unit));

/**
 * What a paste into the figure `field` of a line fills in: two cells side by side go into it and the
 * figure right of it, and a figure with its unit is read in that unit. Null for anything else.
 */
export function pastedFigures(text: string, field: FigureField, unit: DimUnit): Partial<DraftLine> | null {
  const [cells = [], ...more] = tableRows(text);
  const fields = FIGURE_FIELDS.slice(FIGURE_FIELDS.indexOf(field)).slice(0, cells.length);
  if (more.length > 0 || cells.length > 2 || fields.length < cells.length) return null;
  if (cells.length === 1 && splitUnit(cells[0]!).unit === "") return null;
  const figures = cells.map((cell, i) => [fields[i]!, readCell(fields[i]!, cell, unit)] as const);
  return figures.length > 0 && figures.every(([, value]) => value !== null) ? Object.fromEntries(figures) : null;
}

/**
 * Why a text that is neither rows nor figures cannot be pasted into a cell of the table, or null when
 * it can, as it stands: one figure into a figure's field, one line of words into the name.
 */
export function pasteProblem(text: string, field: FigureField | "name"): string | null {
  const said = text.trim().replace(/\s+/g, " ");
  if (!said) return null;
  const quoted = `“${said.length > 40 ? `${said.slice(0, 40)}…` : said}”`;
  if (field === "name") return /[\t\r\n]/.test(text.trim()) ? `${quoted} was not pasted: it is several cells, and they do not read as cargo lines (name, length, width, height, weight per piece, colli).` : null;
  return /^-?[\d.,]+$/.test(figureText(text)) ? null : `${quoted} was not pasted: it does not read as one figure.`;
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
  return [result.equipment.map((e) => `${e.count} × ${e.name}`).join(" + "), result.notLoaded > 0 ? `${result.notLoaded.toLocaleString("en-US")} colli not loaded` : ""].filter(Boolean).join(" · ");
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

const colliOf = (lines: readonly DraftLine[]): number => lines.reduce((sum, l) => sum + (l.colli ?? 0), 0);

/**
 * Whether a plan of a sailing's box no longer holds the box's cargo (Council Outlay 14, C1): a
 * shipment joined or left the sailing, or the lines of a shipment that has its sizes changed. A
 * shipment with no sizes on its job is judged by its being there and by its colli: its sizes are typed in the
 * plan, which is no difference.
 */
export function boxCargoDiffers(planLines: readonly DraftLine[], jobLines: readonly DraftLine[]): boolean {
  const plan = planLines.filter((l) => !isBlank(l));
  const jobs = shipmentsOf(jobLines);
  const inPlan = shipmentsOf(plan);
  // A job number changes its letters with the Freight Mode: it is the same shipment.
  if (jobs.length !== inPlan.length || jobs.some((job) => !inPlan.some((have) => sameJobNumber(have, job)))) return true;
  return jobs.some((job) => {
    const ofJob = jobLines.filter((l) => l.group === job);
    const ofPlan = plan.filter((l) => l.group && sameJobNumber(l.group, job));
    const sized = ofJob.every((l) => l.lengthMm !== null && l.widthMm !== null && l.heightMm !== null && l.weightKg !== null && l.colli !== null);
    if (sized) return cargoDiffers(ofPlan, ofJob);
    const counted = [...ofPlan, ...ofJob].every((l) => l.colli !== null);
    return counted && colliOf(ofPlan) !== colliOf(ofJob);
  });
}
