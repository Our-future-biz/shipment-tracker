// Several sailings of a service made at once (Council Outlay 19, K9): the next 4, 8 or 12. Pure.

import { checkSailingInput, type SailingInput, type SailingValues } from "./coLoadingSailing";

/** The most sailings made in one go. */
export const SEVERAL_MAX = 12;

/** The sailing in words for a message: its vessel and voyage. */
const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");

type Known = Pick<SailingValues, "vessel" | "voyage" | "departureDate" | "cutoffDate">;
/** Half a year apart, a week's name is another year's week. */
const HALF_YEAR_MS = 183 * 86_400_000;

/** Two sailings of one service are the same one: they leave on the same day, or have one name - the vessel and voyage, or the week - within half a year. */
export function sameSailing(a: Known, b: Known): boolean {
  if (a.departureDate !== null && a.departureDate === b.departureDate) return true;
  if (nameOf(a).toLowerCase() !== nameOf(b).toLowerCase()) return false;
  const [dayA, dayB] = [a.departureDate ?? a.cutoffDate, b.departureDate ?? b.cutoffDate];
  return dayA === null || dayB === null || Math.abs(Date.parse(dayA) - Date.parse(dayB)) < HALF_YEAR_MS;
}

/** The sailings as they are saved, or the first thing wrong with one of them, naming it. Each has a name and a day of its own. */
export function checkSeveral(inputs: readonly SailingInput[], today: string): { values: SailingValues[] } | { error: string } {
  if (inputs.length === 0) return { error: "Pick the sailings to create." };
  if (inputs.length > SEVERAL_MAX) return { error: `Create at most ${SEVERAL_MAX} sailings at once.` };
  const values: SailingValues[] = [];
  for (const [i, input] of inputs.entries()) {
    const checked = checkSailingInput(input, today);
    const name = input.vessel.trim() || `Row ${i + 1}`;
    if ("error" in checked) return { error: `${name}: ${checked.error}` };
    if (!checked.values.departureDate) return { error: `${name}: give the departure date.` };
    if (values.some((v) => sameSailing(v, checked.values))) return { error: `${name}: another of these sailings has the same name or leaves on the same day.` };
    values.push(checked.values);
  }
  return { values };
}
