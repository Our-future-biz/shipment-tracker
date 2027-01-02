import { isCancelled } from "@/lib/enums";

// The figures of the shipments on a master job, and their totals.

// A number at the start of a text: "1,234.5" as the API writes it, "1 200", "1 200,5" and "1,5" as typed by hand.
// A comma or a space before three digits splits thousands (never after a 0: "0,333"); any other comma is a decimal one.
const FIGURE = /^(?:([1-9]\d{0,2}(?:(?:,\d{3})+(?!\d)(?:\.\d+)?|(?: \d{3})+(?!\d)(?:[.,]\d+)?))|(\d+(?:[.,]\d+)?))(?![\d.,])/;

/** A figure as a number, also with words after it ("12 palet"); null for a text that names none, or several. */
export function figure(text: string): number | null {
  const plain = text.replace(/\s+/g, " ").trim();
  const m = FIGURE.exec(plain);
  if (!m || /\d/.test(plain.slice(m[0].length))) return null;
  // With thousands split by commas a comma is never the decimal one; otherwise it is.
  return Number(m[1]?.includes(" ") || m[2] ? m[0].replace(/ /g, "").replace(",", ".") : m[0].replace(/,/g, ""));
}

interface House {
  status: string;
  /** Not in the master job's box (Short-shipped). */
  leftBehind?: boolean;
  pieces: string;
  weightKg: string;
  volumeM3: string;
  /** The same not rounded, where the server gives them. */
  weightKgExact?: number;
  volumeM3Exact?: number;
}

const EXACT = { pieces: null, weightKg: "weightKgExact", volumeM3: "volumeM3Exact" } as const;

export interface FigureTotal {
  total: number;
  /** How many of the counted shipments have the figure, of how many. */
  have: number;
  of: number;
  /** Some have a text that is no number. */
  unread: boolean;
}

/** The total of one figure over the shipments that count: a cancelled one does not, nor one that was not in the box. */
export function houseTotal(houses: readonly House[], key: keyof typeof EXACT): FigureTotal {
  const counted = houses.filter((h) => !isCancelled(h.status) && !h.leftBehind);
  const exact = EXACT[key];
  const values = counted.map((h) => (exact ? h[exact] : undefined) ?? figure(h[key]));
  // A 0 is a figure too: only one not filled in leaves a gap.
  const given = values.filter((v): v is number => v !== null);
  return {
    // Rounded off its binary dust before it is shown to two decimals.
    total: Number(given.reduce((sum, v) => sum + v, 0).toFixed(6)),
    have: given.length,
    of: counted.length,
    unread: counted.some((h, i) => h[key].trim() !== "" && values[i] === null),
  };
}

/** What the total leaves out: "Total without cancelled and Short-shipped". */
export function totalLabel(houses: readonly Pick<House, "status" | "leftBehind">[]): string {
  const out = [houses.some((h) => isCancelled(h.status)) && "cancelled", houses.some((h) => h.leftBehind && !isCancelled(h.status)) && "Short-shipped"].filter(Boolean);
  return out.length > 0 ? `Total without ${out.join(" and ")}` : "Total";
}

/** How wide a table has to be so that a column dragged wider takes nothing from the others, down to 0 px for those with no width of their own. */
export function tableMinWidth(base: number, columns: Readonly<Record<string, number>>, widthOf: (key: string) => number | undefined): number {
  return Object.entries(columns).reduce((sum, [key, own]) => sum + Math.max(0, (widthOf(key) ?? own) - own), base);
}
