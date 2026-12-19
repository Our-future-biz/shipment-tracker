import { holidays } from "~encore/clients";
import { statutoryHolidays } from "../../../lib/workingDays";
import type { Lane, StopDaysOff } from "./stopDays";

// Reads the days off where a stop abroad is (lib/stopDays): Slovakia's are known by law, any other
// country's from the holidays the company uploaded.

/** The days off of a country other than ours from `from` to `to`: by law and uploaded. */
export async function countryHolidays(companyId: string, country: string, from: string, to: string): Promise<string[]> {
  if (country === "CZ") return [];
  const authData = { userID: "", companyID: companyId, role: "user" };
  const { dates } = await holidays._internalHolidaysNational({ country, from, to }, { authData });
  return [...new Set([...statutoryHolidays(country, from, to), ...dates])].sort();
}

export async function stopDaysOff(companyId: string, lane: Lane, from: string, to: string): Promise<StopDaysOff> {
  const of = new Map<string, Promise<string[]>>();
  const read = (country: string) => {
    const known = of.get(country) ?? countryHolidays(companyId, country, from, to);
    of.set(country, known);
    return known;
  };
  const [pickup, delivery] = await Promise.all([read(lane.pickup.country), read(lane.delivery.country)]);
  return { pickup, delivery };
}
