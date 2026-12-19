import type { interfaces } from "@/lib/api";

// The numbers in the hints of Trucking → Managers come from the server, with the figures they explain (apps/api
// trucking/lib/managersLimits; Owl Council 4, step 7): changed there, the hints say the new number at once.

export type Limits = interfaces.TruckingManagersLimits;

/** A label or hint made of the limits; until the first answer is in, the words without the numbers. */
export type LimitText = string | { soon: string; text: (l: Limits) => string };
export const limitText = (t: LimitText, limits: Limits | null | undefined): string => (typeof t === "string" ? t : limits ? t.text(limits) : t.soon);

/** "a working day", "3 working days" */
export const workingDays = (n: number): string => (n === 1 ? "a working day" : `${n} working days`);
const ORDINAL: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd" };
export const nth = (n: number): string => ORDINAL[n] ?? `${n}th`;
/** "from the next working day", "from the 3rd working day" */
export const fromWorkingDay = (n: number): string => (n === 1 ? "from the next working day" : `from the ${nth(n)} working day`);
