// The writer of the app's CSV files, so how a file is written - its encoding, its escaping, what
// protects whoever opens it - is decided in one place.

import { saveBlob } from "./files";
import { roundCents } from "./money";

// What stands between the cells of a row: a Czech Excel parts the columns of a file it opens by a semicolon, and reads
// a comma as the decimal sign (owner's decision, 29 Dec 2026).
export const CSV_SEPARATOR = ";";

// A spreadsheet runs a cell that starts with one of these as a formula, and a formula can open a
// link or start a program: a customer's name of "=HYPERLINK(…)" would be run, not read.
const RUN_AS_FORMULA = /^[=+\-@\t\r]/;

// A number below zero starts like a formula and is none: "-5,00" has to stay a number the
// spreadsheet can add up. Only a minus counts as a sign, so "+420777123456" stays the text it is.
const PLAIN_NUMBER = /^-?\d+([.,]\d+)?$/;

// Digits that are no number: a booking or a company number starting with 0 (an HS code "0101.21" too), or one longer than
// a spreadsheet shows whole. Read as a number, 0012345678 becomes 12345678 and 123456789012 becomes 1,23E+11.
const DIGITS_AS_TEXT = /^(0\d+(\.\d+)?|\d{12,})$/;

// One cell as the file holds it: text that would run as a formula gets an apostrophe in front,
// which makes the spreadsheet read it as text; digits that are no number are given as a formula of
// that very text (="0012345678"), as an opened CSV file would show an apostrophe (owner's decision,
// 30 Dec 2026); every cell is quoted, its own quotes doubled.
// Whatever a cell turns out to hold is written as text: what is exported is often loose stored
// data, and one number where a name should be must not cost the whole file.
function csvCell(value: string): string {
  const raw = String(value ?? "");
  if (DIGITS_AS_TEXT.test(raw)) return `"=""${raw}"""`;
  const text = RUN_AS_FORMULA.test(raw) && !PLAIN_NUMBER.test(raw) ? `'${raw}` : raw;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * A number as a CSV cell holds it, with a decimal comma: 1210.5 -> "1210,5", "-5.00" -> "-5,00". Said by whoever writes
 * the cell, as only it knows a number from a text that looks like one: an HS code "8471.30" keeps its point. A text
 * that is no plain number stays as it is.
 */
export function csvNumber(value: number | string): string {
  const text = String(value);
  return PLAIN_NUMBER.test(text) ? text.replace(".", ",") : text;
}

/** An amount and its currency, for a file that has them in two columns. */
export interface CsvMoney {
  amount: number;
  currency: string;
}

/** What a file needs of a table's column. */
export interface CsvColumn<T> {
  title: string;
  /** A column set to the right holds figures: they are written with the decimal comma, every other one as the text it is. */
  align?: string;
  text: (row: T) => string;
  /**
   * The amount of a money column: written as a plain number ("12500,00") with its currency in the next column, as a
   * spreadsheet cannot add up "12,500 EUR". Null when the row has none: its text is written instead.
   */
  money?: (row: T) => CsvMoney | null;
}

/** A table's rows as a CSV file has them: the headings, then a line per row. */
export function csvTable<T>(rows: readonly T[], cols: readonly CsvColumn<T>[]): string[][] {
  const cells = (row: T, col: CsvColumn<T>): string[] => {
    if (!col.money) return [col.align === "right" ? csvNumber(col.text(row)) : String(col.text(row))];
    const money = col.money(row);
    return money ? [csvNumber(roundCents(money.amount).toFixed(2)), money.currency] : [col.text(row), ""];
  };
  return [cols.flatMap((c) => (c.money ? [c.title, `Currency (${c.title})`] : [c.title])), ...rows.map((row) => cols.flatMap((c) => cells(row, c)))];
}

/** The text of a CSV file: one line per row, the headings being the first. */
export function csvText(rows: string[][]): string {
  return rows.map((row) => row.map(csvCell).join(CSV_SEPARATOR)).join("\n");
}

/** Hands the rows to the browser as a CSV file to save. */
export function downloadCsv(fileName: string, rows: string[][]): void {
  // The UTF-8 mark in front, so Excel reads the diacritics correctly. Handed over as every download
  // of the app is (lib/files), its link kept until the browser has the file.
  saveBlob(new Blob(["\uFEFF" + csvText(rows)], { type: "text/csv;charset=utf-8;" }), fileName);
}
