import type { FuelIndexMonth, PriceLine, TariffVersionInput } from "../interfaces/interfaces";
import { fuelIndexFor, roundToStep } from "./rateEngine";

// The fuel surcharge of a quote booked later (Owl Council 3, D23 (b)): a quote's fuel line is the index of the month
// it was priced for; the booking sets it again by the index of the month of loading, when the quote's tariff prices
// fuel by the index. The quote says so in its fuel clause. Pure.

// The Czech half of a bilingual label comes first (lib/roadLines, Test Council S12-Q4), so the words are looked for anywhere.
const isFuelLine = (l: PriceLine) => l.code === "road_fuel" || l.code === "FUEL" || /fuel surcharge/i.test(l.label);
/** A customer's percentage discount on a quote: the engine's DISCOUNT line (a share of the subtotal, below 0) as lib/roadLines words it. */
const isDiscountLine = (l: PriceLine) => l.unit === "base" && l.unitPrice < 0 && (l.code === "DISCOUNT" || /discount/i.test(l.label));

/**
 * What the consignment's Needs attention says of a quote price as it is (lib/consignmentRules attentionReasons):
 * a finding that starts with these words is shown as written, not as "Priced on a fallback".
 */
export const QUOTE_PRICE_NOTE = "Quote price: ";

/**
 * A percentage line still as the pricing wrote it: its amount is its base × its rate, within the tariff's money
 * step. Sales may change a line by hand - a fuel surcharge set to 0 for an all-in price, say - and the amount
 * then no longer follows the rate (the Sales editor's "Override" tag reads the same way).
 */
const asPriced = (l: PriceLine, moneyStep: number) => Math.abs(l.amount - l.qty * l.unitPrice) <= Math.max(moneyStep, 0.01) / 2 + 0.005;

const pct = (rate: number) => `${Math.round(rate * 10000) / 100}`;

/** A line's words without its rate ("Fuel surcharge 8 %" → "Fuel surcharge"): a minimum line says no rate (lib/roadLines customerLabel). */
const withoutRate = (label: string) => label.replace(/\s*\d+(?:[.,]\d+)?\s*%/g, "").trim();

/**
 * The quote's lines with its fuel line set by the loading month's index: same base (the line's quantity), the
 * month's % and the tariff's money step; a customer's percentage discount is then counted again on the new
 * subtotal (Test Council S12-11). Unchanged when the tariff's fuel is not by the index or the line is not a
 * percentage. `notes` say what the user should know and no state shows: a fuel line Sales changed by hand is
 * kept as the customer was told (Test Council S12-Q1, answer (b)); the loading month has no index (an earlier
 * one is used, or none at all); a fuel line at the tariff's minimum stays as quoted, and one the month's index
 * takes below the tariff's minimum becomes that minimum, as the rate engine charges it (the discount counted again
 * on it too). `relabel` words the new fuel line the way the quote's lines are worded (lib/roadLines).
 */
export function fuelRepriced(
  lines: readonly PriceLine[],
  version: Pick<TariffVersionInput, "surcharges" | "rounding"> | null,
  months: FuelIndexMonth[],
  pickupDate: string,
  relabel: (percentText: string, before: PriceLine) => string = (p) => `Fuel surcharge ${p} %`,
): { lines: PriceLine[]; changed: boolean; notes: string[] } {
  const indexed = version?.surcharges.find((x) => x.code === "FUEL" && x.calc === "FUEL_INDEX");
  if (!indexed) return { lines: [...lines], changed: false, notes: [] };
  const step = version!.rounding.moneyStep;
  const fuel = lines.filter(isFuelLine);
  const notes: string[] = [];
  // Sales changed the fuel by hand (0 for an all-in price, a fixed %): that is what the customer was told.
  const byHand = fuel.filter((l) => l.unit === "base" && l.qty > 0 && !asPriced(l, step));
  if (byHand.length) notes.push(`${QUOTE_PRICE_NOTE}the fuel surcharge was changed by hand on the quote and is kept as quoted, not set by the fuel index of the month of loading`);
  if (fuel.some((l) => l.unit !== "base")) notes.push(`${QUOTE_PRICE_NOTE}the fuel surcharge is the price list's minimum and is kept as quoted, not set by the fuel index of the month of loading`);
  const open = fuel.filter((l) => l.unit === "base" && l.qty > 0 && !byHand.includes(l));
  if (!open.length) return { lines: [...lines], changed: false, notes };
  const idx = fuelIndexFor(months, pickupDate);
  if (!idx) return { lines: [...lines], changed: false, notes: [...notes, "No fuel index is set for the month of loading: the quote's fuel surcharge stays"] };
  if (idx.note.includes("not set")) notes.push(`The fuel index of the loading month is not set: the latest earlier one (${idx.note}) is used`);
  let delta = 0;
  const refuelled = lines.map((l) => {
    if (!open.includes(l)) return l;
    const rate = idx.percent / 100;
    // The tariff's minimum, as the rate engine charges it (rateEngine surchargeLine): a month's lower index never takes
    // the fuel below it - 12 % of 5,000 was 600, at 8 % it is the minimum 500, not 400.
    if (indexed.min !== null && indexed.min > l.qty * rate) {
      const amount = roundToStep(indexed.min, step);
      delta += amount - l.amount;
      return { ...l, label: withoutRate(relabel(pct(rate), l)), qty: 1, unit: "shipment", unitPrice: indexed.min, amount };
    }
    const amount = roundToStep(l.qty * rate, step);
    if (Math.abs(amount - l.amount) < 0.005 && Math.abs(rate - l.unitPrice) < 1e-9) return l;
    delta += amount - l.amount;
    return { ...l, unitPrice: rate, amount, label: relabel(pct(rate), l) };
  });
  const changed = refuelled.some((l, i) => l !== lines[i]);
  if (Math.abs(delta) < 0.005) return { lines: refuelled, changed, notes };
  // The discount is a share of the freight and surcharges: with another fuel amount it is another discount.
  // One Sales changed by hand stays, like the fuel.
  const out = refuelled.map((l) => {
    if (!isDiscountLine(l) || !asPriced(l, step)) return l;
    const base = Math.round((l.qty + delta) * 100) / 100;
    return { ...l, qty: base, amount: roundToStep(base * l.unitPrice, step) };
  });
  return { lines: out, changed: true, notes };
}
