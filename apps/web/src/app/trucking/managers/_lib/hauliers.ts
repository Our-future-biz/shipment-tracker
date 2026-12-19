import type { CockpitSignalFamily } from "@/components/cockpit/signals";
import type { TruckingHaulierSignal, TruckingManagersHauliers } from "@/hooks/useTruckingManagersHauliers";

// What Trucking → Managers → Hauliers and prices says (Council Outlay 16, step 6). Which haulier or price needs someone,
// and how urgently, is the server's to say (apps/api trucking/lib/managersHauliers); this names it.

export type HaulierFamily = CockpitSignalFamily & { key: TruckingHaulierSignal };

const family = (key: TruckingHaulierSignal, label: string, hint: string): HaulierFamily => ({ key, kinds: [key], label, hint });

/** The signal tiles: the hauliers, then the prices. */
export const HAULIER_SIGNALS: readonly HaulierFamily[] = [
  family("blocked", "Blocked with work open", "A manager blocked the haulier and it still has trips or partner deliveries to finish: they run on unless the haulier is swapped"),
  family("sanctions", "Sanctions match", "The sanctions screening found the haulier, or someone who may be it. It is cleared in the Customer Database. Beside it, the hauliers in use never screened, or not for a year: no match is known of them"),
  family("vat", "VAT register", "An unreliable VAT payer; a haulier with an unpaid invoice and no check for 30 days; or the daily check failed"),
  family("papers", "Insurance or licence", "Ended, or ends before a trip the haulier already has: urgent. Ends within 30 days, and urgent within 7"),
  family("scorecard", "Poor scorecard", "In the last 30 days: did not come, let us down twice, accepted under 80 % of its orders or was on time with under 90 % of its deliveries (a percentage of three or more)"),
  family("lists", "Buy lists ending", "A haulier's buy list ends within 30 days, urgent within 7, and no next version follows the day after"),
  family("fuel", "Fuel index", "A price list charges fuel by the monthly index, and this month's is not set; from 5 working days before a month, the next one's"),
  family("gaps", "Lanes nobody prices", "3 bookings and quotes or more in 7 days, and no haulier's buy list has a price. Each booking and each quote counts once; the rate calculator does not"),
];

/** The tile ?signal= names; null for none, or an unknown one. */
export const haulierSignalOf = (param: string | null): HaulierFamily | null => HAULIER_SIGNALS.find((f) => f.key === param) ?? null;

/** A tile's figure; the sanctions one says who was never asked about, so that its 0 is not read as "all clear" (Owl Council 4, F11). */
export function haulierFigure(key: TruckingHaulierSignal, { signals, notScreened }: Pick<TruckingManagersHauliers, "signals" | "notScreened">): string {
  const count = String(signals[key] ?? "–");
  return key === "sanctions" && notScreened ? `${count} · ${notScreened} not screened` : count;
}

export const NOT_SCREENED_HREF = "/trucking?tab=hauliers&view=notScreened";

/** The Trips list narrowed to one haulier. */
export const haulierTripsHref = (haulierId: string): string => `/trucking?tab=trips&haulier=${haulierId}`;
