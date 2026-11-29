import type { TripDetail } from "@/hooks/useTruckingConsignments";
import { formatDate } from "@/lib/date";
import { formatAmount } from "@/lib/money";

type TripCover = NonNullable<TripDetail["cover"]>;

// In whole crowns: a goods value given in EUR is turned into CZK at the ČNB rate, and its haléře say nothing here.
const czk = (n: number) => formatAmount(Math.round(n), "CZK");

/**
 * What the trip panel says of the truck's goods against the haulier's approved cargo cover
 * (Owl Council 3, D25); "" when there is nothing to say (no goods value given, no cover approved).
 */
export function coverText(c: TripCover): string {
  const missing = c.missing ? ` · ${c.missing} load${c.missing === 1 ? "" : "s"} without a goods value, not checked` : "";
  if (c.unknown) return `Goods value cannot be compared with the haulier's cover: no ČNB rate yet — the order is held, try again later${missing}`;
  if (c.goodsCzk === null || (c.goodsCzk === 0 && !c.missing)) return "";
  if (c.goodsCzk === 0) return `No goods value given: the haulier's cover is not checked${missing.replace(/^ · \d+ loads? without a goods value, not checked$/, "")}`;
  if (c.limitCzk === null) return `Goods ${czk(c.goodsCzk)} · the haulier has no approved cargo cover${missing}`;
  // Test Council S10-05: the insurance must still run on the pick-up day, not only today.
  if (c.over && c.insuranceEnds) return `Goods ${czk(c.goodsCzk)} · the haulier's insurance ends ${formatDate(c.insuranceEnds)}, before the pick-up: no cover on the day${c.released ? "" : " — the order is held"}${missing}`;
  if (c.over) return `Goods ${czk(c.goodsCzk)} are worth more than the haulier's cover of ${czk(c.limitCzk)}${c.released ? "" : " — the order is held"}${missing}`;
  return `Goods ${czk(c.goodsCzk)} within the haulier's cover of ${czk(c.limitCzk)}${missing}`;
}
