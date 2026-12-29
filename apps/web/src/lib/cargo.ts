import type { interfaces } from "@/lib/api/client";
import { isAirFreight } from "./chargeBasis";

// ── Dictionaries (mirrored 1:1 from the agreed spec; the backend derives TEU
// with the same 20'→1 / 40'→2 rule) ──

export const CONTAINER_SIZES = ["20'", "40'", "45'"] as const;
export const CONTAINER_KINDS = ["DC", "HC", "RF", "HRF", "OT", "HOT", "FR"] as const;
// The equipment offered per size. A 20' comes without a high cube; the high-cube reefer (HRF) and
// flat rack (HFR) only as a 40', which has no standard-height reefer; 45-foot only as a high cube.
export const CONTAINER_KINDS_BY_SIZE: Record<string, readonly string[]> = {
  "20'": ["DC", "RF", "OT", "HOT", "FR"],
  "40'": ["DC", "HC", "HRF", "OT", "HOT", "FR", "HFR"],
  "45'": ["HQ"],
};
export const CONTAINER_TYPES = CONTAINER_SIZES.flatMap((s) => (CONTAINER_KINDS_BY_SIZE[s] ?? CONTAINER_KINDS).map((k) => `${s} ${k}`));

/**
 * A container type as the dictionary names it today: the dry box was "GP" before it was "DC", and
 * quotes and shipments saved before keep "20' GP" / "40' GP" - read as "20' DC" / "40' DC".
 */
export function containerType(type: string | null | undefined): string {
  return (type ?? "").trim().replace(/^(\d\d')\s*GP$/i, "$1 DC");
}

export function teuForType(type: string): number {
  const t = (type ?? "").trim();
  // A 45' box occupies two 40' slots' worth of TEU, same as a 40'.
  if (t.startsWith("45") || t.startsWith("40")) return 2;
  if (t.startsWith("20")) return 1;
  return 0;
}

// Grouped "20' DC … 40' FR" options, filtered the way the reference UI does:
// compare with apostrophes/spaces stripped, and "2"/"20"/"4"/"40" narrows to
// that size group. Container Details and the master job's containers both pick from it.
export function containerTypeOptions(query: string) {
  const q = query.toLowerCase().replace(/['’\s]/g, "");
  return CONTAINER_SIZES.map((size) => {
    const sizeKey = size.replace("'", "");
    const options = (CONTAINER_KINDS_BY_SIZE[size] ?? CONTAINER_KINDS).map((k) => `${size} ${k}`).filter((o) =>
      o.toLowerCase().replace(/['’\s]/g, "").includes(q),
    );
    if (q && ["2", "20", "4", "40", "45"].includes(q) && !sizeKey.startsWith(q)) return null;
    if (options.length === 0) return null;
    return {
      label: `${size} containers · ${teuForType(size)} TEU`,
      options: options.map((o) => ({ value: o, label: o })),
    };
  }).filter((g): g is NonNullable<typeof g> => g !== null);
}

// What a container number field says about a wrong one (Container Details, the master job's containers).
/** The example the app shows: its check digit fits (MJ30-0992). */
export const CONTAINER_NUMBER_EXAMPLE = "MSKU1234565";
export const CONTAINER_NUMBER_HINT = `4 letters + 7 digits, e.g. ${CONTAINER_NUMBER_EXAMPLE}`;
// A warning, not a refusal: the number stays as typed, because a wrong-looking one can still be real.
export const CHECK_DIGIT_HINT = "The last digit doesn't fit this number's check digit: a typing mistake? Check it against the booking.";

export const PACK_TYPES = ["Pallet(s)", "Cartons", "Colli", "Boxes", "Wooden boxes", "Drums"];

/** The package types as the options of a package-type Select (picked from the list only). */
export const PACK_TYPE_OPTIONS = PACK_TYPES.map((p) => ({ value: p }));

// A dimension row is either both stackable and overstowable, or neither.
export const STACKABLE = "Stackable / Overstowable";
export const NOT_STACKABLE = "Not stackable / Not overstowable";
export const STACKABLE_OPTIONS = [STACKABLE, NOT_STACKABLE];

/**
 * A shipment's stackability from its dimension rows: one row that is not stackable makes the
 * whole shipment not stackable; otherwise one stackable row makes it stackable; "" when no
 * row says either.
 */
export function shipmentStackability(rows: { stackable: string }[]): string {
  if (rows.some((r) => r.stackable === NOT_STACKABLE)) return NOT_STACKABLE;
  if (rows.some((r) => r.stackable === STACKABLE)) return STACKABLE;
  return "";
}

/**
 * The dimension rows with a stackability picked for the whole shipment: every row takes it.
 * A shipment without rows gets one holding only the stackability (on `containerId`), so the
 * rows stay the one place it is kept. Clearing it ("") on a shipment without rows adds none.
 */
export function withShipmentStackability(
  rows: CargoDimensionLine[],
  stackable: string,
  containerId: string | null = null,
): CargoDimensionLine[] {
  if (rows.length > 0) return rows.map((r) => ({ ...r, stackable }));
  if (!stackable) return [];
  return [{ containerId, pieces: "", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", packageType: "", stackable }];
}

// Road freight: the ADR (dangerous goods) details of a dimension line.
export const ADR_PACKING_GROUPS: interfaces.AdrPackingGroup[] = ["I", "II", "III"];

/**
 * Whether a dimension line carries any ADR detail. A UN number or class of blanks is none, as the
 * server reads it (lib/remeasureAccept carriesAdr): the page then never asks for a by-hand update
 * the server would not ask for, nor the other way round.
 */
export const hasAdr = (l: interfaces.CargoDimensionLine): boolean =>
  !!(l.adrUn?.trim() || l.adrClass?.trim() || l.adrPackingGroup || l.adrLimitedQuantity);

/** Whether a shipment carries dangerous goods: marked so, or a cargo line with ADR details. */
export const isDangerousShipment = (shipment: { dangerous?: string | null; cargoDimensions?: interfaces.CargoDimensionLine[] | null }): boolean =>
  shipment.dangerous?.trim().toLowerCase() === "yes" || (shipment.cargoDimensions ?? []).some(hasAdr);

/** A line's UN number as shown, "UN 1203", however it was typed; "" without one. */
export const adrUnText = (l: Pick<interfaces.CargoDimensionLine, "adrUn">): string => {
  const un = l.adrUn?.trim().replace(/^UN\s*/i, "");
  return un ? `UN ${un}` : "";
};

/**
 * The ADR details of a line in one short text, e.g. "UN 1203 / Cls: 3 / PG II / LQ". A UN
 * number typed with its prefix ("UN2382", "un 2382") shows the prefix once: "UN 2382".
 */
export const adrSummary = (l: interfaces.CargoDimensionLine): string =>
  [adrUnText(l), l.adrClass?.trim() && `Cls: ${l.adrClass.trim()}`, l.adrPackingGroup && `PG ${l.adrPackingGroup}`, l.adrLimitedQuantity && "LQ"]
    .filter(Boolean)
    .join(" / ");

// The home currency first: the lists (Costs Breakdown, Cargo Details, Claims) had it eighth, after
// INR, CNY and JPY (user council O25).
export const CURRENCIES: { code: string; name: string }[] = [
  { code: "CZK", name: "Czech Koruna" },
  { code: "USD", name: "US Dollar" },
  { code: "EUR", name: "Euro" },
  { code: "INR", name: "Indian Rupee" },
  { code: "CNY", name: "Chinese Yuan Renminbi" },
  { code: "GBP", name: "British Pound" },
  { code: "JPY", name: "Japanese Yen" },
  { code: "CHF", name: "Swiss Franc" },
  { code: "PLN", name: "Polish Zloty" },
  { code: "HUF", name: "Hungarian Forint" },
  { code: "SEK", name: "Swedish Krona" },
  { code: "NOK", name: "Norwegian Krone" },
  { code: "DKK", name: "Danish Krone" },
  { code: "CAD", name: "Canadian Dollar" },
  { code: "AUD", name: "Australian Dollar" },
  { code: "NZD", name: "New Zealand Dollar" },
  { code: "SGD", name: "Singapore Dollar" },
  { code: "HKD", name: "Hong Kong Dollar" },
  { code: "KRW", name: "South Korean Won" },
  { code: "TWD", name: "New Taiwan Dollar" },
  { code: "THB", name: "Thai Baht" },
  { code: "VND", name: "Vietnamese Dong" },
  { code: "MYR", name: "Malaysian Ringgit" },
  { code: "IDR", name: "Indonesian Rupiah" },
  { code: "PHP", name: "Philippine Peso" },
  { code: "AED", name: "UAE Dirham" },
  { code: "SAR", name: "Saudi Riyal" },
  { code: "TRY", name: "Turkish Lira" },
  { code: "ZAR", name: "South African Rand" },
  { code: "BRL", name: "Brazilian Real" },
  { code: "MXN", name: "Mexican Peso" },
  { code: "RUB", name: "Russian Ruble" },
];

// ── Shared parsing / formatting (same rules as the backend projection) ──

export function num(v: string | null | undefined): number {
  const n = parseFloat(
    String(v ?? "")
      .replace(/[^0-9.,-]/g, "")
      .replace(",", "."),
  );
  return Number.isFinite(n) ? n : 0;
}

/**
 * "1.234,5" and "1,234.5" are 1234.5: a separator typed after a group of three digits is the decimal one, and
 * those before it only grouped thousands. Read as two decimal marks, such a figure was saved a thousand times
 * too small without a word (SHP-0906). Three groups with one and the same separator ("1.234.567") are a whole number.
 */
function withoutThousands(v: string): string {
  const s = v.replace(/[^\d.,]/g, "");
  if (/^[1-9]\d{0,2}(?:(?:\.\d{3}){2,}|(?:,\d{3}){2,})$/.test(s)) return s.replace(/[.,]/g, "");
  // Key by key the box already holds "1.234.567" as 1234.567, so the separator typed next is judged after that too.
  const grouped = /^([1-9]\d{0,2}(?:[.,]\d{3})+|[1-9]\d{3,}\.\d{3})[.,](\d*)$/.exec(s);
  return grouped ? `${(grouped[1] ?? "").replace(/[.,]/g, "")}.${grouped[2] ?? ""}` : v;
}

/** A whole number typed "1,234" or "1.234" is 1234; any other separator ends it, and `rest` is what stood behind it. */
function wholePart(v: string): { whole: string; rest: string } {
  const s = v.replace(/[^\d.,]/g, "");
  if (/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(s)) return { whole: s.replace(/[.,]/g, ""), rest: "" };
  const [whole = "", ...rest] = withoutThousands(s).split(/[.,]/);
  return { whole, rest: rest.join("") };
}

// What a number field accepts while typing: digits only, plus — when decimals are allowed —
// one decimal point (a typed comma becomes a point). Letters and other characters are dropped,
// and the whole-number part keeps at most maxDigits digits (extra ones are cut off). Without
// decimals "12,5" is 12, never 125.
export function numberInput(v: string, decimals = true, maxDigits = Infinity): string {
  if (!decimals) return wholePart(v).whole.slice(0, maxDigits);
  const s = withoutThousands(v).replace(",", ".");
  const [whole = "", ...rest] = s.replace(/[^\d.]/g, "").split(".");
  const w = whole.slice(0, maxDigits);
  return rest.length ? `${w}.${rest.join("")}` : w;
}

/** A number field being typed into: the text as typed, and what the field shows of it. */
export interface NumberTyping {
  field: string;
  typed: string;
  shown: string;
  decimals: boolean;
}

/**
 * The next step of typing into a number field that showed `shown` and now holds `next`. The field shows the number read
 * so far, without the separators typed, so a key is read with the text as typed (`last`): "1,234,567" typed key by key
 * is then the 1234567 it is when pasted, not 1234.567 (SH31-1343).
 */
export function typeNumber(last: NumberTyping | null, field: string, shown: string, next: string, decimals = true, maxDigits = Infinity): NumberTyping {
  const read = (typed: string): NumberTyping => ({ field, typed, shown: numberInput(typed, decimals, maxDigits), decimals });
  if (last?.field !== field || last.shown !== shown) return read(next);
  if (next.length > shown.length && next.startsWith(shown)) return read(last.typed + next.slice(shown.length));
  // The last key taken back: the same of the text typed, while it reads as the field shows.
  const shorter = read(last.typed.slice(0, -1));
  return next === shown.slice(0, -1) && shorter.shown === next ? shorter : read(next);
}

/** What to say once a field for whole numbers is left with a decimal typed into it; null for a whole number. */
export function wholeRead(what: string, t: NumberTyping | null): string | null {
  if (!t || t.decimals || !/[1-9]/.test(wholePart(t.typed).rest)) return null;
  return `${what} takes whole numbers only: ${t.typed.trim()} was read as ${t.shown || "nothing"}`;
}

/**
 * A weight typed as up to three digits, one separator and three more ("24,500"; the box shows 24.500) says
 * two things: 24 500 kg, as a Bill of Lading and the app's own totals write it, or 24.5 kg. Returns both as
 * plain numbers, null for a weight that reads one way only. Asked once the field is left, never key by key.
 */
export function twoWayWeight(typed: string): { thousands: string; decimal: string } | null {
  if (!/^[1-9]\d{0,2}\.\d{3}$/.test(typed)) return null;
  const decimal = String(Number(typed));
  // Three real decimals would read as thousands again: one more digit makes them plain.
  return { thousands: typed.replace(".", ""), decimal: /\.\d{3}$/.test(decimal) ? `${decimal}0` : decimal };
}

/** One message on screen for all of these: the newest takes the last one's place, so a table of weights typed one after another does not pile them up. */
export const WEIGHT_READ_KEY = "weight-read";

/** Said when a number that reads two ways is left as decimals: what it is, and how to type the other one. */
export const readAsDecimal = (what: string, w: { thousands: string; decimal: string }, unit = "kg"): string => {
  const inUnit = unit && ` ${unit}`;
  return `${what} read as ${Number(w.decimal)}${inUnit}. If you meant ${withThousands(w.thousands)}${inUnit}, type ${w.thousands}`;
};

/** A figure typed into a field that stays the decimal number it reads as: what it is, what the field held before, and its unit. */
export interface TypedFigure {
  what: "Length" | "Width" | "Height" | "Line value" | "Volume";
  before: string;
  text: string;
  unit: string;
}

/** The most digits a size takes before the point. */
export const SIZE_DIGITS = 4;

/**
 * What to say of a figure once its field is left (28 Dec 2026, no. 10): a size or a line value typed "1,234" may be
 * meant as thousands, so it is a warning with how to type that; not for a size the field has no room for ("120,500"
 * cm). A volume is only told as read: three decimals are its usual form, and thousands of m³ are no box. Null for one
 * that reads one way only, or was put back as it was.
 */
export function figureRead({ what, before, text, unit }: TypedFigure): { type: "warning" | "info"; said: string } | null {
  const w = text === before ? null : twoWayWeight(text);
  if (!w) return null;
  if (what === "Volume") return { type: "info", said: `Volume read as ${Number(w.decimal)} ${unit}` };
  if (what !== "Line value" && w.thousands.length > SIZE_DIGITS) return null;
  return { type: "warning", said: readAsDecimal(what, w, unit) };
}

/** One message per kind of figure: a length typed after a width does not take the width's place, the next line's length takes this one's. */
export const figureReadKey = (what: TypedFigure["what"]) => `figure-read:${what}`;

/**
 * A gross weight once its field is left: what it is saved as and what to tell the user, null when it reads one
 * way only. `before` is what the field held when typing began: the same text put back is the weight that was
 * there (850.125 opened and left as it was), so it stays and is only said; any other is read as thousands.
 */
export function settledGrossWeight(typed: string, before: string | undefined): { weight: string; said: string } | null {
  const w = twoWayWeight(typed);
  if (!w) return null;
  if (typed === before) return { weight: typed, said: readAsDecimal("Gross weight", w) };
  return { weight: w.thousands, said: `Gross weight read as ${withThousands(w.thousands)} kg. If you meant ${Number(w.decimal)} kg, type ${w.decimal}` };
}

// "All pieces" in Cargo Details: weight and volume typed for all the pieces of a dimension line are
// stored per piece. A line without pieces has no totals - there is nothing to share one over - so
// its pieces count 0, as the totals row and the server count them.
export const piecesOf = (l: { pieces?: string | null }) => Math.max(0, Math.floor(num(l.pieces)));

/** The most m³ one piece may hold (the server refuses more: a slip of the keyboard, not a piece). */
export const MAX_VOLUME_PER_PIECE_M3 = 1000;

/**
 * A number as a plain decimal with `significant` digits and no trailing zeros ("150", "0.5",
 * "0.000000333333333333") - never "3.3e-7", which the server does not take; "" for none.
 */
export function plainDecimal(n: number, significant = 12): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const decimals = Math.min(100, Math.max(0, significant - 1 - Math.floor(Math.log10(n))));
  const fixed = n.toFixed(decimals);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/**
 * One piece's share of a total, as stored: 12 significant digits, so pieces × share gives the total
 * back as typed even over thousands of pieces (7 m³ over 3,000 pieces is 0.00233333333333, not
 * 0.002333 = 6.999 m³); "" for none or without pieces.
 */
export const perPieceText = (total: number, pieces: number) => (total > 0 && pieces > 0 ? plainDecimal(total / pieces) : "");

/** A line's total from its per-piece value, rounded as shown (weight 2 decimals, volume 3); "" for none or without pieces. */
export const totalText = (perPiece: number, pieces: number, decimals: number) =>
  perPiece > 0 && pieces > 0 ? String(Number((perPiece * pieces).toFixed(decimals))) : "";

/**
 * The total a line's per-piece share was made from: pieces × share to 10 significant digits, which
 * undoes the share's own rounding - so sharing it out again over other pieces, keystroke after
 * keystroke, never drifts away from what was typed. 0 for none.
 */
export const lineTotal = (perPiece: number, pieces: number) => (perPiece > 0 && pieces > 0 ? Number((perPiece * pieces).toPrecision(10)) : 0);

// en-US thousands separators; integers plain, otherwise at most 2 decimals.
export function fmtNum(n: number): string {
  return n % 1 === 0
    ? n.toLocaleString("en-US")
    : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** A number kept as text with thousands separators, its own decimals left as they are ("1152.125" → "1,152.125"); any other text as it is. */
export function withThousands(value: string): string {
  const [whole = "", decimals] = value.split(".");
  if (!/^\d+(\.\d+)?$/.test(value)) return value;
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (decimals === undefined ? "" : `.${decimals}`);
}

/**
 * A figure rounded to `decimals` as the server rounds what it stores and compares (remeasureAccept
 * acceptedTotals, roundedFigures: Math.round of x · 10ⁿ) - not as the browser formats a number, which
 * rounds its exact binary value: 3 × 1.15 kg (3.4499…) is stored 3.5 kg and 56×125×72.5 cm (0.5075
 * m³) 0.507 m³, and read the browser's way the pills turned red right after an Accept.
 */
export const roundFigure = (n: number, decimals: number): number => Math.round(n * 10 ** decimals) / 10 ** decimals;

// Fixed-decimal variant for the TOTAL comparison rows (weights 2, volumes 3), rounded as the
// figures are compared (roundFigure).
export function fmtFixed(n: number, decimals: number): string {
  return roundFigure(n, decimals).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// ── Dimension math + the Matched/Mismatch check ──

export type CargoDimensionLine = interfaces.CargoDimensionLine;
export type CargoItemLine = interfaces.CargoItemLine;
export type ContainerLine = interfaces.ContainerLine;

// The sizes of a piece (in cm) and the volume typed for it: what its volume is worked out from.
type VolumeSource = Pick<CargoDimensionLine, "lengthCm" | "widthCm" | "heightCm" | "volumePerPcM3">;

/** Whether all three sizes of a piece are known (each above 0): then its volume is worked out from them. */
export const hasAllSizes = (d: VolumeSource): boolean => num(d.lengthCm) > 0 && num(d.widthCm) > 0 && num(d.heightCm) > 0;

// Volume of one piece in m³: from its sizes in cm (cm³ → m³) when all three are known, else the
// volume typed for it, as the sizes are not always known. The same rule as the server's.
export function dimensionVolumePerPiece(d: VolumeSource): number {
  return hasAllSizes(d) ? (num(d.lengthCm) * num(d.widthCm) * num(d.heightCm)) / 1e6 : num(d.volumePerPcM3);
}

/** The m³ of a whole dimension line: its pieces × the volume of one (sizes in cm). */
export const dimensionLineVolume = (d: VolumeSource & Pick<CargoDimensionLine, "pieces">): number => num(d.pieces) * dimensionVolumePerPiece(d);

/**
 * An edited line once a change gave it all three sizes: without the volume typed for it, as the
 * server keeps none beside them - so a hidden old value cannot come back when a size is cleared
 * again. Either unit: a size above 0 is above 0 in both.
 */
export function withoutTypedVolumeWhenSized<L extends VolumeSource>(l: L): L {
  return hasAllSizes(l) && l.volumePerPcM3 ? { ...l, volumePerPcM3: "" } : l;
}

export interface DimensionTotals {
  pcs: number;
  kg: number;
  m3: number;
}

// ── Dimension units ──
// The server stores the sizes of a dimension line in cm; dimensionUnit says whether the line
// was typed in cm or inches. The editor (Cargo Details) holds a line in
// its own unit and convert at the edges: lineInUnit when it comes from the server,
// lineInCm when it is sent or measured. 1 in = 2.54 cm exactly, rounded to 4 decimals, so an
// inch value with up to 4 decimals goes there and back unchanged (44 in -> 111.76 cm -> 44 in).
export const INCH_CM = 2.54;
export type DimensionUnit = interfaces.DimensionUnit;
export const DIMENSION_UNITS: { value: DimensionUnit; label: string }[] = [
  { value: "cm", label: "CM" },
  { value: "in", label: "INCH" },
];
// What the conversion needs of a line: its three sizes and their unit. A full dimension line
// has them, and so has a row of the grid's Dimensions column (columnConfig).
type SizedLine = Pick<CargoDimensionLine, "lengthCm" | "widthCm" | "heightCm" | "dimensionUnit">;
const round4 = (n: number) => String(Math.round(n * 1e4) / 1e4);
// An empty or non-numeric size is left as it is.
const convertSizes = <L extends SizedLine>(l: L, f: (n: number) => number): L => {
  const size = (v: string) => {
    const t = (v ?? "").trim();
    return t === "" || Number.isNaN(Number(t)) ? v : round4(f(Number(t)));
  };
  return { ...l, lengthCm: size(l.lengthCm), widthCm: size(l.widthCm), heightCm: size(l.heightCm) };
};
/** A line from the server (sizes in cm) shown in its own unit. */
export const lineInUnit = <L extends SizedLine>(l: L): L =>
  l.dimensionUnit === "in" ? convertSizes(l, (cm) => cm / INCH_CM) : l;
/** A line held in its own unit, with its sizes in cm (to send, or to measure volume). */
export const lineInCm = <L extends SizedLine>(l: L): L =>
  l.dimensionUnit === "in" ? convertSizes(l, (inch) => inch * INCH_CM) : l;
/** The short unit written after a line's sizes: "in" or "cm". */
export const unitLabel = (u?: DimensionUnit | null) => (u === "in" ? "in" : "cm");

// A dimension line with nothing in it: never saved. The pallet type and ADR count, so
// a line holding only those (typed in Cargo Details) is saved as any other.
export function dimensionLineIsEmpty(l: CargoDimensionLine): boolean {
  return (
    !l.pieces && !l.lengthCm && !l.widthCm && !l.heightCm && !l.weightPerPcKg && !l.volumePerPcM3?.trim() && !l.packageType && !l.stackable &&
    !l.palletType?.trim() && !l.adrUn?.trim() && !l.adrClass?.trim() && !l.adrPackingGroup?.trim() && !l.adrLimitedQuantity
  );
}

export function dimensionTotals(dims: CargoDimensionLine[]): DimensionTotals {
  return dims.reduce(
    (t, d) => {
      const q = num(d.pieces);
      t.pcs += q;
      t.kg += q * num(d.weightPerPcKg);
      t.m3 += dimensionLineVolume(d);
      return t;
    },
    { pcs: 0, kg: 0, m3: 0 },
  );
}

/**
 * A shipment's total weight in kg, as Total Weight In Tons is worked out: the sum of its dimension
 * lines when they carry a weight, else its stored tons × 1000 (free text: a comma is a decimal
 * point). Summed straight from the lines, so it agrees with the Cargo Details total to 0.01 kg -
 * the tons figure is rounded to whole kg. Null when there is neither.
 */
export function shipmentWeightKg(s: { cargoDimensions?: CargoDimensionLine[] | null; totalWeightTons?: string | null }): number | null {
  const fromLines = dimensionTotals(s.cargoDimensions ?? []).kg;
  if (fromLines > 0) return fromLines;
  return s.totalWeightTons?.trim() ? Math.round(num(s.totalWeightTons) * 1_000_000) / 1000 : null;
}

// Compare a container's declared Pieces/Gross Weight/Volume against the sums of
// its dimension lines, at the precision the totals are shown in (pcs 0, kg 2, m³ 3
// decimals) and rounded as they are shown and the server stores them (roundFigure), so
// the colour always agrees with the figures on screen. A metric
// where both sides are empty doesn't participate (ok stays true).
export interface FigureCheck {
  sum: number;
  declared: number;
  empty: boolean;
  ok: boolean;
  /** The decimals the two were compared at, which the pill shows them in. */
  decimals: number;
  /** They differ, but by no more than FIGURE_TOLERANCE: a match, said so on hover. */
  near?: boolean;
}

/**
 * How far the lines' volume may be from what is declared and still match: 1 %. Lines of 58.080 m³
 * against a declared 58.000 m³ are the same cargo, measured or rounded apart, not a mistake (user
 * council O22) - a tolerance as the remeasurement rules keep one (Warehouse's 5 %), smaller
 * here, as both figures come from paperwork. The gross weight has none: it goes into the VGM and the
 * B/L, so it matches at its declared decimals - a 28 t box 270 kg off is no match (mock council S9-Q2 /
 * R19). Pieces are counted, so they must agree.
 */
export const FIGURE_TOLERANCE = 0.01;

export interface ConsistencyCheck {
  matched: boolean;
  pcs: FigureCheck;
  kg: FigureCheck;
  m3: FigureCheck;
}

/** `tolerance`: the share of the declared figure the lines may be off by (FIGURE_TOLERANCE for m³; none for kg and pieces). */
export function compareFigure(sum: number, declared: number, decimals: number, tolerance = 0): FigureCheck {
  const empty = !sum && !declared;
  const [a, b] = [roundFigure(sum, decimals), roundFigure(declared, decimals)];
  const equal = empty || a === b;
  const near = !equal && b > 0 && a > 0 && Math.abs(a - b) <= b * tolerance + 1e-9;
  return { sum, declared, empty, ok: equal || near, decimals, ...(near ? { near } : {}) };
}

/** A container's figures, or a shipment's own as one (shipmentDeclaredFigures), with the decimals its weight is known to. */
export type DeclaredFigures = ContainerLine & { kgDecimals?: number };

/**
 * The decimals a shipment's own Total Weight is known to: it is stored in tons to 4 decimals, so
 * to 0.1 kg - lines of 92.75 kg and a Total Weight of 92.8 kg agree (council finding X10).
 */
export const SHIPMENT_KG_DECIMALS = 1;

/**
 * The containers a shipment's cargo lines are grouped and checked by (Cargo Details): its saved ones (with an id) - none on an air job (owner decision, 18 Nov 2026).
 * Air cargo does not travel in the shipment's sea containers, so a container row an air job carries
 * (copied or read in) neither splits its lines nor declares their figures: they are checked against
 * the shipment's own Pcs, Total Weight and Total Volume. The rows stay on Container Details, and a
 * line keeps the container it names when saved.
 */
export function cargoContainers<C extends { id?: string | null }>(s: { freightMode?: string | null; containers?: C[] | null }): (C & { id: string })[] {
  if (isAirFreight(s.freightMode)) return [];
  return (s.containers ?? []).filter((c): c is C & { id: string } => !!c.id);
}

/**
 * What a shipment with no container declares for its cargo - its Pcs, Total Weight (tons) and Total
 * Volume - as a container's figures, so its cargo lines are checked against them the way a
 * container's are. Pcs may carry thousands separators ("1,200"), read as the server reads them
 * (remeasureNotice.declaredFigures); the weight in kg is kept to grams, so 2.345 t is 2345 kg -
 * and is checked to the 0.1 kg it is stored to (SHIPMENT_KG_DECIMALS).
 */
export function shipmentDeclaredFigures(s: { pcs?: string | null; totalWeightTons?: string | null; totalVolumeCbm?: string | null }): DeclaredFigures {
  const tons = num(s.totalWeightTons);
  return {
    packages: (s.pcs ?? "").replace(/,/g, ""),
    grossWeight: tons ? String(Math.round(tons * 1_000_000) / 1000) : "",
    volume: s.totalVolumeCbm ?? "",
    kgDecimals: SHIPMENT_KG_DECIMALS,
  } as DeclaredFigures;
}

/**
 * What a shipment booked (Booked Dimensions, the lines of the quote it was made from - owner's answer
 * 22 Nov) as the figures its Dimensions lines are checked against: the booked lines' colli, kg and m³
 * (kg to 0.01, as the lines' own). Null when nothing was booked: the lines are then checked as before.
 */
export function bookedDeclaredFigures(booked: readonly CargoDimensionLine[] | null | undefined): DeclaredFigures | null {
  const lines = (booked ?? []).filter((l) => num(l.pieces) > 0);
  if (!lines.length) return null;
  const t = dimensionTotals(lines);
  const text = (n: number) => (n > 0 ? String(n) : "");
  return { packages: text(t.pcs), grossWeight: text(t.kg), volume: text(Math.round(t.m3 * 1000) / 1000), kgDecimals: 2 } as DeclaredFigures;
}

export function checkConsistency(container: DeclaredFigures, dims: CargoDimensionLine[]): ConsistencyCheck {
  const t = dimensionTotals(dims);
  const pcs = compareFigure(t.pcs, num(container.packages), 0);
  const kg = compareFigure(t.kg, num(container.grossWeight), container.kgDecimals ?? 2);
  const m3 = compareFigure(t.m3, num(container.volume), 3, FIGURE_TOLERANCE);
  return { matched: pcs.ok && kg.ok && m3.ok, pcs, kg, m3 };
}

// Commercial invoice value summed per currency: "12 500 USD, 3 000 EUR".
// An empty currency counts as USD.
export function civByCurrency(items: CargoItemLine[]): string {
  const byCurrency = new Map<string, number>();
  for (const item of items) {
    const value = num(item.commercialInvoiceValue);
    if (!value) continue;
    const currency = (item.currency ?? "").trim().toUpperCase() || "USD";
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + value);
  }
  return [...byCurrency.entries()].map(([c, v]) => `${fmtNum(v)} ${c}`).join(", ");
}

/** A description line with nothing in it (its currency alone, which defaults, is nothing). */
export const cargoItemIsEmpty = (l: CargoItemLine): boolean =>
  !l.cargoDescription && !l.hsCode && !l.pieces && !l.packageType && !l.grossWeight && !l.commercialInvoiceValue;

/** A tab's cargo lines, or every line of the shipment. */
export interface CargoLines {
  dims: CargoDimensionLine[];
  items: CargoItemLine[];
}

/** What a tab of Cargo Details shows of its lines against what they are held to (cargoPanelCheck). */
export interface CargoPanelCheck {
  /** The Dimensions lines' Colli, kg and m³. */
  check: ConsistencyCheck;
  /** The Description lines' Colli and kg. */
  descCheck: { pcs: FigureCheck; kg: FigureCheck };
  /** The same Description lines' own values ("12 500 USD"), which nothing declares. */
  descCiv: string;
  /** The tab's dot: Matched / Mismatch, or null for none. */
  matched: boolean | null;
}

/**
 * How one tab of Cargo Details checks its lines. The tab's own (`panel`) against `declared` - its container's
 * figures, or a container-less shipment's own - or, held to a sea consolidation's House B/L (`houseBl`, owner's
 * answer 22 Nov), every line of the shipment (`all`), of every container, against the B/L's. One set of lines under
 * every pill of both tables, the Line value too (review of system-23).
 *
 * The dot is what the pills say (CargoCheck): against a container every figure counts - lines with one the
 * container does not declare are a mismatch, as their pill is red; against the House B/L a figure it does not
 * declare is grey on its pill and not counted, and with none declared (no B/L read) there is no dot. No dot either
 * while the tab has no line of its own, and the Description counts once it has description lines. Dimension lines
 * in cm or inches, as held.
 */
export function cargoPanelCheck(p: { panel: CargoLines; all: CargoLines; declared: DeclaredFigures; houseBl: DeclaredFigures | null }): CargoPanelCheck {
  const against = p.houseBl ?? p.declared;
  const lines = p.houseBl ? p.all : p.panel;
  const check = checkConsistency(against, lines.dims.filter((l) => !dimensionLineIsEmpty(l)).map(lineInCm));
  const descCheck = {
    pcs: compareFigure(lines.items.reduce((s, l) => s + num(l.pieces), 0), num(against.packages), 0),
    kg: compareFigure(lines.items.reduce((s, l) => s + num(l.grossWeight), 0), num(against.grossWeight), against.kgDecimals ?? 2),
  };
  const hasDesc = p.panel.items.some((l) => !cargoItemIsEmpty(l));
  const hasLines = hasDesc || p.panel.dims.some((l) => !dimensionLineIsEmpty(l));
  const counted = [check.pcs, check.kg, check.m3, ...(hasDesc ? [descCheck.pcs, descCheck.kg] : [])].filter((m) => !p.houseBl || !!m.declared);
  const matched = hasLines && counted.length > 0 ? counted.every((m) => m.ok) : null;
  return { check, descCheck, descCiv: civByCurrency(lines.items), matched };
}

/**
 * The job's Invoice Value as its cards show it (Cargo / Commercial, Customs), with where it comes
 * from: its commercial invoices' total (civByCurrency), else the value stored on the job - both
 * "invoices" - else, with neither, the total of the Cargo Details lines' own values ("lines"). The
 * two were unlinked figures under one name (user council c4), so the card says which it shows.
 */
export function jobInvoiceValue(s: {
  civByCurrency?: string | null;
  commercialInvoiceValue?: string | null;
  cargoItems?: CargoItemLine[] | null;
}): { value: string; from: "invoices" | "lines" | null } {
  const own = (s.civByCurrency || s.commercialInvoiceValue || "").trim();
  if (own) return { value: own, from: "invoices" };
  const lines = civByCurrency(s.cargoItems ?? []);
  return lines ? { value: lines, from: "lines" } : { value: "", from: null };
}
