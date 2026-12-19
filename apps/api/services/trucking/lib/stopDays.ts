import type { TruckingConsignmentRecord } from "../schemas/truckingConsignment.schema";
import { weekdayDate } from "../../../lib/roadWork";

// The days off where a stop is (Owl Council 4, K38). Our working days are counted on the Czech calendar
// (lib/czHolidays); a pick-up or a delivery abroad also waits for a day its own country works. Pure:
// lib/stopHolidays reads them.

/** A booking's two places, as far as the days off need them. */
export interface Lane {
  pickup: { country: string };
  delivery: { country: string };
}

/** The days off at the two stops beside the Czech ones; empty for a stop in Czechia. */
export interface StopDaysOff {
  pickup: readonly string[];
  delivery: readonly string[];
}

export const NO_STOP_DAYS_OFF: StopDaysOff = { pickup: [], delivery: [] };

/** "Slovakia" of "SK"; the code itself when it names no country. */
export const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

type Planned = Pick<TruckingConsignmentRecord, "pickupDate" | "promisedDate" | "pickedUpAt" | "gateInAt" | "deliveredAt" | "cancelledAt" | "selfDelivered"> & Lane;

/** The stops abroad still ahead, each with its country and day: what closedStopTexts judges. */
function stopsAhead(c: Planned, today: string): { place: "Pick-up" | "Delivery"; country: string; day: string }[] {
  if (c.cancelledAt || c.deliveredAt) return [];
  const pickup = !c.pickedUpAt && !c.gateInAt && !c.selfDelivered ? [{ place: "Pick-up" as const, country: c.pickup.country, day: c.pickupDate }] : [];
  const delivery = c.promisedDate ? [{ place: "Delivery" as const, country: c.delivery.country, day: c.promisedDate }] : [];
  return [...pickup, ...delivery].filter((s) => !!s.country && s.country !== "CZ" && s.day >= today);
}

/** The countries whose days off are asked for these consignments. */
export const countriesAhead = (rows: readonly Planned[], today: string): string[] => [...new Set(rows.flatMap((c) => stopsAhead(c, today).map((s) => s.country)))];

/** "Delivery on Wed 6.1. is a public holiday in Slovakia": a day agreed or moved by hand, or a pick-up, on a day off there. */
export function closedStopTexts(c: Planned, today: string, daysOff: ReadonlyMap<string, readonly string[]>): string[] {
  return stopsAhead(c, today)
    .filter((s) => daysOff.get(s.country)?.includes(s.day))
    .map((s) => `${s.place} on ${weekdayDate(s.day)} is a public holiday in ${countryName(s.country)}: check that somebody is there`);
}
