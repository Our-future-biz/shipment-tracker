import type { FuelIndexMonth, PriceLine, TariffVersionInput } from "../interfaces/interfaces";
import { fuelIndexFor, roundToStep } from "./rateEngine";

// The fuel surcharge of a quote booked later (Owl Council 3, D23 (b)): a quote's fuel line is the index of the month
// it was priced for; the booking sets it again by the index of the month of loading, when the quote's tariff prices
// fuel by the index. The quote says so in its fuel clause. Pure.

const isFuelLine = (l: PriceLine) => l.code === "road_fuel" || l.code === "FUEL" || /^fuel surcharge/i.test(l.label);

/**
 * The quote's lines with its fuel line set by the loading month's index: same base (the line's quantity), the
 * month's % and the tariff's money step. Unchanged when the tariff's fuel is not by the index, the line is not a
 * percentage, or the month has no index yet (then `note` says so).
 */
export function fuelRepriced(
  lines: readonly PriceLine[],
  version: Pick<TariffVersionInput, "surcharges" | "rounding"> | null,
  months: FuelIndexMonth[],
  pickupDate: string,
): { lines: PriceLine[]; changed: boolean; note: string | null } {
  const byIndex = !!version?.surcharges.some((x) => x.code === "FUEL" && x.calc === "FUEL_INDEX");
  if (!byIndex) return { lines: [...lines], changed: false, note: null };
  const idx = fuelIndexFor(months, pickupDate);
  if (!idx) return { lines: [...lines], changed: false, note: "No fuel index is set for the month of loading: the quote's fuel surcharge stays" };
  let changed = false;
  const out = lines.map((l) => {
    if (!isFuelLine(l) || l.unit !== "base" || !(l.qty > 0)) return l;
    const rate = idx.percent / 100;
    const amount = roundToStep(l.qty * rate, version!.rounding.moneyStep);
    if (Math.abs(amount - l.amount) < 0.005 && Math.abs(rate - l.unitPrice) < 1e-9) return l;
    changed = true;
    return { ...l, unitPrice: rate, amount, label: `Fuel surcharge ${Math.round(idx.percent * 100) / 100} %` };
  });
  return { lines: out, changed, note: idx.note.includes("not set") ? `The fuel index of the loading month is not set: the latest earlier one (${idx.note}) is used` : null };
}
