import { isCancelled } from "@/lib/enums";

// The figures of the shipments on a master job, and their totals.

// A number at the start of a text: "1,234.5" as the API writes it, "1 200" and "1,5" as typed by hand.
// A comma or a space before three digits splits thousands (never after a 0: "0,333"); any other comma is a decimal one.
const FIGURE = /^(?:([1-9]\d{0,2}(?:[ ,]\d{3})+)(?!\d)(?:\.(\d+))?|(\d+)(?:[.,](\d+))?)(?![\d.,])/;

/** A figure as a number, also with words after it ("12 palet"); null for a text that names none, or several. */
export function figure(text: string): number | null {
  const plain = text.replace(/\s+/g, " ").trim();
  const m = FIGURE.exec(plain);
  if (!m || /\d/.test(plain.slice(m[0].length))) return null;
  return Number(`${(m[1] ?? m[3])!.replace(/[ ,]/g, "")}.${m[2] ?? m[4] ?? "0"}`);
}

interface House {
  status: string;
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

/** The total of one figure over the shipments that count: a cancelled one does not. */
export function houseTotal(houses: readonly House[], key: keyof typeof EXACT): FigureTotal {
  const counted = houses.filter((h) => !isCancelled(h.status));
  const exact = EXACT[key];
  const values = counted.map((h) => (exact ? h[exact] : undefined) ?? figure(h[key]));
  const given = values.filter((v): v is number => !!v);
  return {
    // Rounded off its binary dust before it is shown to two decimals.
    total: Number(given.reduce((sum, v) => sum + v, 0).toFixed(6)),
    have: given.length,
    of: counted.length,
    unread: counted.some((h, i) => h[key].trim() !== "" && values[i] === null),
  };
}

/** How wide a table has to be so that a column dragged wider takes nothing from the others, down to 0 px for those with no width of their own. */
export function tableMinWidth(base: number, columns: Readonly<Record<string, number>>, widthOf: (key: string) => number | undefined): number {
  return Object.entries(columns).reduce((sum, [key, own]) => sum + Math.max(0, (widthOf(key) ?? own) - own), base);
}
