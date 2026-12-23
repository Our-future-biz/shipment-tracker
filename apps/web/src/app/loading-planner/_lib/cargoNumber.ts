// How a figure of the cargo is read, typed or pasted alike: a size, a weight, a number of colli. People
// write them the Czech, the German and the English way: "1 200,5", "1.200,5", "1,200.5".

import { normalizeMoneyInput } from "@/lib/money";
import { toMm, type DimUnit } from "./units";

export interface FigureReading {
  /** The figure is at least this much, and less than `most`: of the two ways to read "0,800" or "450.000", the one that fits. */
  least?: number;
  most?: number;
  /** The mark this table writes three decimals with (decimalMark): "1200.000" next to "25.000". */
  decimals?: string;
}

/** A size is between 1 mm and 100 m, as the API has it, so in metres "2,535" is never 2,535 of them. */
const SIZE: Record<DimUnit, FigureReading> = {
  mm: { least: 1, most: 100_000 },
  cm: { least: 0.1, most: 10_000 },
  m: { least: 0.001, most: 100 },
};
/** A piece under 100 t: no container carries a third of that. */
const WEIGHT: FigureReading = { most: 100_000 };

export const sizeReading = (unit: DimUnit, decimals = ""): FigureReading => ({ ...SIZE[unit], decimals });
export const weightReading = (decimals = ""): FigureReading => ({ ...WEIGHT, decimals });

/** Up to three digits, one mark, exactly three digits: thousands or three decimals ("1,250", "1.250", "0,500"). */
const ONE_MARK = /^-?(\d{1,3})([.,])(\d{3})$/;
const MANY_THOUSANDS = /^-?[1-9]\d{0,2}(?:\.\d{3}){2,}$/;

/** Digits parted by spaces are one figure only in groups of three: "1 200", "1 200 000,5". */
const SPACED_THOUSANDS = /^\d{1,3}(?:\s+\d{3})+(?:[.,]\d*)?$/;

/** Whether the text holds two figures: "1200 x 800", "400 2". Without what parts them they would read as 1,200,800 and 4,002. */
function holdsTwoFigures(text: string): boolean {
  const figure = /\d[\s\S]*\d/.exec(text)?.[0] ?? "";
  return /[^\d.,\s'’]/.test(figure) || (/\d\s+\d/.test(figure) && !SPACED_THOUSANDS.test(figure));
}

/**
 * The figure as text a number field parses, "1200.5". A dot before three digits separates thousands as
 * a comma there does (LP30-0520, LP30-0546, LP30-0684), unless it starts with a zero, does not fit the
 * figure's range, or the table is known to write three decimals. Two figures in one text are none:
 * "NaN", at which the field keeps the figure it had.
 */
export function figureText(text: string | undefined, { least = 0, most = Infinity, decimals = "" }: FigureReading = {}): string {
  if (holdsTwoFigures(text ?? "")) return "NaN";
  const cleaned = (text ?? "").replace(/[^\d.,-]+/g, "");
  const parts = ONE_MARK.exec(cleaned);
  if (parts) {
    const [, whole, mark, rest] = parts as unknown as [string, string, string, string];
    const asDecimals = Number(`${whole}.${rest}`);
    const isDecimal = decimals.includes(mark) || (whole.startsWith("0") ? asDecimals >= least : Number(whole + rest) >= most);
    return cleaned.replace(mark, isDecimal ? "." : "");
  }
  if (MANY_THOUSANDS.test(cleaned)) return cleaned.replace(/\./g, "");
  return normalizeMoneyInput(cleaned);
}

/** For antd InputNumber's `parser`: typed as returning the value, but the component parses the text itself (lib/money moneyInputParser). */
const parserFor = (reading: FigureReading) => (text: string | undefined) => figureText(text, reading) as unknown as number;
export const SIZE_PARSER: Record<DimUnit, (text: string | undefined) => number> = { mm: parserFor(SIZE.mm), cm: parserFor(SIZE.cm), m: parserFor(SIZE.m) };
export const weightParser = parserFor(WEIGHT);
/**
 * A weight in full, so nothing is counted that is not seen. One that would be read back as thousands
 * takes a fourth decimal: 12.345 kg shows as "12.3450".
 */
const shownWeight = (kg: string): string => (kg !== "" && Number(figureText(kg, WEIGHT)) !== Number(kg) ? `${kg}0` : kg);
/** For antd InputNumber's `formatter`, which gets the value as text: what is being typed stays as typed, for as long as it is that weight. */
export const weightFormatter = (value: number | string | undefined, { userTyping, input }: { userTyping: boolean; input: string }): string =>
  userTyping && Number(figureText(input, WEIGHT)) === Number(value) ? input : shownWeight(String(value ?? ""));
export const colliParser = parserFor({});

/** A number as a spreadsheet writes it: "1 200", "1,200.5", "1200,5", "1.200,5". Null for anything else. */
export function sheetNumber(cell: string, reading?: FigureReading): number | null {
  if (!/^-?[\d.,]+$/.test(cell.replace(/\s/g, ""))) return null;
  const text = figureText(cell, reading);
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

/** Colli as pasted. Three decimals of a piece are always zeros, so "1.200" is 1,200 even where "2.000" is two. */
export function sheetColli(cell: string, decimals = ""): number | null {
  const colli = sheetNumber(cell, { decimals });
  return colli !== null && Number.isInteger(colli) ? colli : sheetNumber(cell);
}

/**
 * The mark these cells write three decimals with, "" when nothing says so. "0,500" kg or "1200.000" mm
 * cannot be thousands, so neither can "1,250" or "25.000" next to them; alone those are thousands.
 */
export function decimalMark(cells: readonly string[], reading: FigureReading): string {
  for (const cell of cells) {
    const bare = cell.replace(/\s/g, "");
    if (/^-?\d+[.,]\d{3}$/.test(bare) && figureText(bare, reading).includes(".")) return bare.at(-4)!;
  }
  return "";
}

/** A figure with the unit written behind it: "1200 mm", "0,4 t", "2 ks". */
const WITH_UNIT = /^\s*(-?\d[\d.,\s]*?)\s*(mm|cm|m|kgs?|t|ks|kus|kusy|kusů|pcs?|pce|colli|stk)\.?\s*$/i;
const COLLI_UNITS = ["", "ks", "kus", "kusy", "kusů", "pc", "pcs", "pce", "colli", "stk"];

/** A cell as its figure and its unit in small letters, "" for none; a cell that is no figure comes back whole. */
export function splitUnit(cell: string): { figure: string; unit: string } {
  const [, figure, unit] = WITH_UNIT.exec(cell) ?? [];
  return figure && unit ? { figure, unit: unit.toLowerCase() } : { figure: cell, unit: "" };
}

/** A size cell in mm, read in its own unit where it names one, else in the table's; null for none. */
export function sizeCell(cell: string, tableUnit: DimUnit, decimals = ""): number | null {
  const { figure, unit } = splitUnit(cell);
  if (unit !== "" && unit !== "mm" && unit !== "cm" && unit !== "m") return null;
  const size = sheetNumber(figure, sizeReading(unit || tableUnit, decimals));
  return size !== null && size > 0 ? toMm(size, unit || tableUnit) : null;
}

/** A weight cell in kg, to the gram; tonnes where it says so; null for none. */
export function weightCell(cell: string, decimals = ""): number | null {
  const { figure, unit } = splitUnit(cell);
  if (!["", "kg", "kgs", "t"].includes(unit)) return null;
  const weight = sheetNumber(figure, unit === "t" ? { most: 100, decimals } : weightReading(decimals));
  return weight !== null && weight > 0 ? Math.round(weight * (unit === "t" ? 1_000_000 : 1000)) / 1000 : null;
}

/** A colli cell: a whole number of pieces, 1 or more; null for anything else. */
export function colliCell(cell: string, decimals = ""): number | null {
  const { figure, unit } = splitUnit(cell);
  const colli = COLLI_UNITS.includes(unit) ? sheetColli(figure, decimals) : null;
  return colli !== null && Number.isInteger(colli) && colli >= 1 ? colli : null;
}
