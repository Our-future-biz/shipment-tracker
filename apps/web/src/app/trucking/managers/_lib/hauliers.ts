import type { CockpitSignalFamily } from "@/components/cockpit/signals";
import type { TruckingHaulierDependence, TruckingHaulierSignal, TruckingManagersHauliers } from "@/hooks/useTruckingManagersHauliers";
import { limitText, workingDays, type Limits, type LimitText } from "./limits";

// What Trucking → Managers → Hauliers and prices says (Council Outlay 16, step 6). Which haulier or price needs someone,
// and how urgently, is the server's to say (apps/api trucking/lib/managersHauliers); this names it.

export type HaulierFamily = CockpitSignalFamily & { key: TruckingHaulierSignal };

interface Family {
  key: TruckingHaulierSignal;
  label: string;
  hint: LimitText;
}
const family = (key: TruckingHaulierSignal, label: string, hint: LimitText): Family => ({ key, label, hint });

const PAPERS = "Ended, or ends before a trip the haulier already has: urgent";
const FUEL = "A price list charges fuel by the monthly index, and this month's is not set";

/** The signal tiles: the hauliers, then the prices. */
const FAMILIES: readonly Family[] = [
  family("blocked", "Blocked with work open", "A manager blocked the haulier and it still has trips or partner deliveries to finish: they run on unless the haulier is swapped"),
  family("sanctions", "Sanctions match", "The sanctions screening found the haulier, or someone who may be it. It is cleared in the Customer Database. Beside it, the hauliers in use never screened, or not for a year: no match is known of them"),
  family("vat", "VAT register", {
    soon: "An unreliable VAT payer; a haulier with an unpaid invoice and no recent check; or the daily check failed",
    text: (l) => `An unreliable VAT payer; a haulier with an unpaid invoice and no check for ${l.vatCheckDays} days; or the daily check failed`,
  }),
  family("papers", "Insurance or licence", { soon: PAPERS, text: (l) => `${PAPERS}. Ends within ${l.endsSoonDays} days, and urgent within ${l.endsUrgentDays}` }),
  family("scorecard", "Poor scorecard", {
    soon: "Did not come, let us down, accepted too few of its orders or was late with too many",
    text: (l) =>
      `In the last ${l.scoreDays} days: did not come, let us down ${l.scoreLetDown} times, accepted under ${l.scoreAccepted} % of its orders or was on time with under ${l.scoreOnTime} % of its deliveries (a percentage of ${l.scoreLeast} or more)`,
  }),
  family("lists", "Buy lists ending", { soon: "A haulier's buy list ends soon, and no next version follows the day after", text: (l) => `A haulier's buy list ends within ${l.endsSoonDays} days, urgent within ${l.endsUrgentDays}, and no next version follows the day after` }),
  family("fuel", "Fuel index", { soon: FUEL, text: (l) => `${FUEL}; from ${workingDays(l.fuelDays)} before a month, the next one's` }),
  family("gaps", "Lanes nobody prices", {
    soon: "Booked and quoted again and again, and no haulier's buy list has a price",
    text: (l) => `${l.gapTimes} bookings and quotes or more in ${l.gapDays} days, and no haulier's buy list has a price. Each booking and each quote counts once; the rate calculator does not`,
  }),
];

export const haulierSignals = (limits?: Limits | null): HaulierFamily[] => FAMILIES.map(({ key, label, hint }) => ({ key, kinds: [key], label, hint: limitText(hint, limits) }));

/** The tile ?signal= names; null for none, or an unknown one. */
export const haulierSignalOf = (param: string | null): HaulierFamily | null => haulierSignals().find((f) => f.key === param) ?? null;

/** A tile's figure; the sanctions one says who was never asked about, so that its 0 is not read as "all clear" (Owl Council 4, F11). */
export function haulierFigure(key: TruckingHaulierSignal, { signals, notScreened }: Pick<TruckingManagersHauliers, "signals" | "notScreened">): string {
  const count = String(signals[key] ?? "–");
  return key === "sanctions" && notScreened ? `${count} · ${notScreened} not screened` : count;
}

export const dependenceLabel = (l: Limits): string => `Biggest haulier · share of what hauliers cost in ${l.spendDays} days`;
export const lanesHint = (l: Limits): string => `Destinations with ${l.laneLeast} deliveries or more in ${l.spendDays} days, every one by the same haulier`;
/** "LTL to 602 00, 5 deliveries" */
export const laneText = (l: Pick<TruckingHaulierDependence["lanes"][number], "scope" | "postcode" | "deliveries">): string =>
  `${l.scope} to ${/^\d{5}$/.test(l.postcode) ? `${l.postcode.slice(0, 3)} ${l.postcode.slice(3)}` : l.postcode}, ${l.deliveries} deliveries`;

export const NOT_SCREENED_HREF = "/trucking?tab=hauliers&view=notScreened";

/** The Trips list narrowed to one haulier. */
export const haulierTripsHref = (haulierId: string): string => `/trucking?tab=trips&haulier=${haulierId}`;
