import { containerType } from "@/lib/cargo";
import { chargeLabel } from "@/lib/chargeCodes";
import { counterpartIndex, newPairId, offerToSelling } from "./costPairs";
import { sellingAfterOceanPick } from "./oceanQuote";
import { lineRate } from "./salesQuote";
import { lineTariffKind } from "./tariffRecheck";
import type { TariffPick } from "./tariffQuote";
import type { CostLine, FclProfit } from "./types";

// What a pick of a tariff on a buying line means for its price to the customer: the text and the price
// of the selling line that sells it, and the profit set on the line it was picked on.

// A line's text as a tariff wrote it: "Rail Hamburg → Brno via Cetr", "Delivery Dobrovíz → Brno · 206 km".
const TARIFF_TEXT = /^(?:Rail|Ocean freight|Delivery|Collection) .*→ /;

// Whether a buying line's text is its tariff's or the charge's own name, not one typed by the user.
const isOwnText = (line: CostLine): boolean => {
  const text = line.description?.trim() ?? "";
  // A line from before the supplier left the text ends with its name in brackets.
  const named = !!line.supplier?.trim() && text.endsWith(` (${line.supplier.trim()})`);
  return (!!lineTariffKind(line) && (TARIFF_TEXT.test(text) || named)) || text === line.type || text === chargeLabel(line.chargeCode ?? "");
};

/**
 * The selling lines after a tariff was picked on buying line `before`, now `priced`: the line that sells
 * it names the new route, as long as its text was the tariff's own. Null when nothing changes.
 */
export const sellingAfterPick = (selling: readonly CostLine[], before: CostLine | undefined, priced: CostLine | undefined): CostLine[] | null =>
  before && isOwnText(before) ? sellingAfterOceanPick(selling, before, priced) : null;

// The line's text without the container size a pick for several types ends it with.
const withoutSize = (line: CostLine): CostLine => {
  const size = ` - ${line.containerType}`;
  return line.containerType && line.description?.endsWith(size) ? { ...line, description: line.description.slice(0, -size.length) } : line;
};

const hasOwnType = (line: CostLine) => line.basis === "container" && !!line.containerType;

/** Whether a pick made several freight lines, one per container type, of a line that was for all of them. */
const isSpread = (before: CostLine, pick: TariffPick) => !hasOwnType(before) && pick.lines.slice(pick.at, pick.at + pick.count).filter((l) => l.basis === "container").length > 1;

// "40' GP" and "40' DC" are one type.
const sameType = (a: CostLine, b: CostLine) => containerType(a.containerType) === containerType(b.containerType);

// Where the freight line for the containers of `line` is among `lines`: by the container lines both name
// (one type can have two, at two weights), else the first of its container type; -1 when there is none.
function sameContainersAt(line: CostLine, lines: readonly CostLine[]): number {
  const freight = (l: CostLine) => l.basis === "container" && sameType(l, line);
  const named = lines.findIndex((l) => freight(l) && !!l.containerLines?.some((id) => line.containerLines?.includes(id)));
  return named >= 0 ? named : lines.findIndex(freight);
}

/** Where the new line of `before` is among a pick's: the one that has its pairing, else its containers'; -1 when there is none. */
function newLineOf(before: CostLine, pick: TariffPick): number {
  const offered = pick.lines.slice(pick.at, pick.at + pick.count);
  const paired = before.pairId ? offered.findIndex((l) => l.pairId === before.pairId) : -1;
  const at = paired >= 0 || !before.containerType ? paired : sameContainersAt(before, offered);
  return at < 0 ? -1 : pick.at + at;
}

/** Where the line a tariff was picked on is now: its new line, else the first of the pick's. */
export function pickedLineAt(before: CostLine, pick: TariffPick): number {
  const at = newLineOf(before, pick);
  return at < 0 ? pick.at : at;
}

/**
 * The selling lines after a pick on line `index` of `before`: those that sell its freight - of the line
 * picked on, and of each other container type the earlier pick had - take their own new line's text
 * (sellingAfterPick). A line that sells all the types in one names no size. Null when nothing changes.
 */
export function sellingAfterOffer(selling: readonly CostLine[], before: readonly CostLine[], index: number, pick: TariffPick): CostLine[] | null {
  const picked = before[index];
  if (!picked) return null;
  const priced = pick.lines[pickedLineAt(picked, pick)];
  let changed = sellingAfterPick(selling, picked, priced && isSpread(picked, pick) ? withoutSize(priced) : priced);
  for (const i of pick.removed) {
    const old = before[i]!;
    const at = hasOwnType(old) ? newLineOf(old, pick) : -1;
    if (at >= 0) changed = sellingAfterPick(changed ?? selling, old, pick.lines[at]) ?? changed;
  }
  return changed;
}

/** What a pick leaves to ask of selling, by the places of the lines: to sell the buying lines at `add` too, or to change the price of the selling line at `change` to follow the buying line at `line`. */
export type PickQuestion = { add: number[] } | { change: number; line: number };

/**
 * The question a pick on `before` leaves for selling (sellingQuestion); null when there is none. A line
 * not sold yet is asked about with all the pick made of it - a line per container type, the surcharges -
 * at once. A selling line for all of them is not asked to change once the buying is one per type: their
 * prices can't be compared. `byLayout`: the selling lines were made by the FCL layout, from the buying as
 * it was and its profit, and the pick ended the layout: all its lines are asked about at once, those sold
 * already too (withSold puts their new price in the place of the old).
 */
export function sellingQuestionOf(before: CostLine | undefined, pick: TariffPick, selling: readonly CostLine[], byLayout = false): PickQuestion | null {
  if (!before) return null;
  const made = Array.from({ length: pick.count }, (_, k) => pick.at + k);
  if (byLayout && made.length > 1) {
    const add = made.filter((i) => offerToSelling(pick.lines[i]!, []));
    return add.length ? { add } : null;
  }
  const line = pickedLineAt(before, pick);
  const question = sellingQuestion(before, pick.lines[line], selling);
  if (!question) return null;
  if (question.ask === "change") return isSpread(before, pick) ? null : { change: question.index, line };
  return { add: made.filter((i) => offerToSelling(pick.lines[i]!, selling)) };
}

/** The selling lines that sell the buying lines at `indexes` already, by their pairing. */
export const soldOf = (buying: readonly CostLine[], selling: readonly CostLine[], indexes: readonly number[]): CostLine[] =>
  selling.filter((s) => s.pairId && indexes.some((i) => buying[i]?.pairId === s.pairId));

/** The lines with `sold` added to selling, each for the buying line at its place in `indexes`: the two share a pairId, so removing one later offers to remove the other. One that sells the line already is replaced, never doubled. */
export function withSold(buying: readonly CostLine[], selling: readonly CostLine[], indexes: readonly number[], sold: readonly CostLine[]): { buyingLines: CostLine[]; sellingLines: CostLine[] } {
  const buyingLines = buying.map((l, i) => (indexes.includes(i) ? { ...l, pairId: l.pairId ?? newPairId() } : l));
  const sellingLines = [...selling];
  sold.forEach((l, k) => {
    const pairId = buyingLines[indexes[k]!]?.pairId;
    const at = pairId ? sellingLines.findIndex((s) => s.pairId === pairId) : -1;
    if (at < 0) return sellingLines.push({ ...l, pairId });
    const { inAllIn } = sellingLines[at]!;
    sellingLines[at] = { ...l, pairId, ...(inAllIn !== undefined ? { inAllIn } : {}) };
  });
  return { buyingLines, sellingLines };
}

/** What is asked of selling after a pick: to add the line, or to change the price of the selling line at `index`. */
export type SellingQuestion = { ask: "add" } | { ask: "change"; index: number };

/** The question a pick on `before` (now `priced`) leaves for selling, as it was before the pick; null when there is none. */
export function sellingQuestion(before: CostLine | undefined, priced: CostLine | undefined, selling: readonly CostLine[]): SellingQuestion | null {
  if (!before || !priced) return null;
  const index = counterpartIndex(before, selling);
  if (index >= 0) {
    const same = lineRate(before) === lineRate(priced) && before.currency === priced.currency && (before.basis ?? "lumpsum") === (priced.basis ?? "lumpsum") && sameType(before, priced);
    return same ? null : { ask: "change", index };
  }
  return !(Number(before.amount) > 0) && offerToSelling(priced, selling) ? { ask: "add" } : null;
}

/** The markup % a selling line has on its buying line; null when they can't be compared (another currency or basis, or bought at nothing). */
export function markupOf(buying: CostLine, selling: CostLine): number | null {
  const comparable = buying.currency === selling.currency && (buying.basis ?? "lumpsum") === (selling.basis ?? "lumpsum") && lineRate(buying) > 0;
  return comparable ? (lineRate(selling) / lineRate(buying) - 1) * 100 : null;
}

/** The selling line `line` at the price of `sold`, made of its new buying line; its text, pairing and ticks stay. */
export function sellingRepriced(line: CostLine, sold: CostLine): CostLine {
  const { currency, amount, value, basis, qty, unit, unitPrice, containerType, containerLines } = sold;
  const next: CostLine = { ...line, currency, amount, value, basis, qty, unit, unitPrice, containerType, containerLines };
  for (const key of ["value", "basis", "qty", "unit", "unitPrice", "containerType", "containerLines"] as const) if (next[key] === undefined) delete next[key];
  return next;
}

/**
 * A sum of profit for the whole shipment as one per container of each line, `counts` containers each: to
 * the cent, the odd cents on the lines that can take them, so together they stay the sum (or a cent or
 * two under it, when no line can).
 */
export function profitPerContainer(total: number, counts: readonly number[]): number[] {
  const units = counts.reduce((sum, n) => sum + n, 0);
  if (units <= 0) return counts.map(() => 0);
  const cents = Math.round(Math.abs(total) * 100);
  const each = counts.map(() => Math.floor(cents / units));
  let left = cents - Math.floor(cents / units) * units;
  const mostFirst = counts.map((n, i) => ({ n, i })).sort((a, b) => b.n - a.n);
  for (const { n, i } of mostFirst) {
    if (n > 0 && n <= left) {
      each[i]! += 1;
      left -= n;
    }
  }
  return each.map((c) => (Math.sign(total) * c) / 100);
}

/**
 * A pick on line `index` of `before`, its freight lines with the profit, "All in" tick and pairing that
 * go with them. A sum set for the whole shipment stays that sum, shared out per container (it became so
 * much on every container). Picked again on lines per container, the containers of each keep their own; a type
 * priced for the first time takes those of the line it was picked on.
 */
export function withPickSettings(pick: TariffPick, before: readonly CostLine[], index: number): TariffPick {
  const picked = before[index];
  if (!picked) return pick;
  const offered = pick.lines.slice(pick.at, pick.at + pick.count);
  const settled = picked.basis === "container" ? withOwnSettings(offered, before.filter((_, i) => i === index || pick.removed.includes(i))) : withSharedProfit(offered, picked.chargeProfit);
  return { ...pick, lines: [...pick.lines.slice(0, pick.at), ...settled, ...pick.lines.slice(pick.at + pick.count)] };
}

function withSharedProfit(offered: CostLine[], profit: FclProfit | undefined): CostLine[] {
  const freight = offered.filter((l) => l.basis === "container");
  if (profit?.mode !== "sum" || !freight.length) return offered;
  const each = profitPerContainer(Number(profit.value) || 0, freight.map((l) => Number(l.qty) || 0));
  return offered.map((l) => (freight.includes(l) ? { ...l, chargeProfit: { mode: "sum", value: each[freight.indexOf(l)]! } } : l));
}

function withOwnSettings(offered: CostLine[], replaced: readonly CostLine[]): CostLine[] {
  const unused = replaced.filter((l) => l.basis === "container");
  const take = (l: CostLine, named: boolean) => {
    const at = l.basis === "container" ? sameContainersAt(l, unused) : -1;
    if (at < 0 || (named && !unused[at]!.containerLines?.some((id) => l.containerLines?.includes(id)))) return undefined;
    return unused.splice(at, 1)[0];
  };
  // Those that name the same container lines first, so that none is taken by another of its type.
  const byName = offered.map((l) => take(l, true));
  const from = offered.map((l, i) => byName[i] ?? take(l, false));
  const paired = new Set(from.flatMap((o) => (o?.pairId ? [o.pairId] : [])));
  return offered.map((l, i) => {
    if (l.basis !== "container") return l;
    const old = from[i];
    const next: CostLine = { ...l };
    // The pairing of the line picked on goes with its own container type.
    if (!old) {
      if (next.pairId && paired.has(next.pairId)) delete next.pairId;
      return next;
    }
    for (const key of ["chargeProfit", "inAllIn", "pairId"] as const) delete next[key];
    return { ...next, ...(old.chargeProfit ? { chargeProfit: old.chargeProfit } : {}), ...(old.inAllIn !== undefined ? { inAllIn: old.inAllIn } : {}), ...(old.pairId ? { pairId: old.pairId } : {}) };
  });
}
