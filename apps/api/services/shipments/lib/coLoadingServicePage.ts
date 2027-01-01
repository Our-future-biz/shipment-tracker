// What a Co-Loading service's page reads of its sailings (Council Outlay 19, T1). A service that has run for years has
// hundreds of them, and the page read the cargo and the money of them all. Chosen here, before any of that is read. Pure.

import { sailingHasLeft, leftDay } from "./coLoadingMonths";
import { stageHasLeft } from "./coLoadingSailing";
import { FILLER_SAILINGS, NOT_SEEN_DAYS } from "./coLoadingFillers";
import { trendSailings } from "./coLoadingServiceMoney";

/** How many of the sailings that are done the page shows at first, and the most it is ever asked for. */
export const LEFT_SHOWN = 8;
export const LEFT_SHOWN_MAX = 1000;
/** The boxes on the water shown at once, as on the board: where nobody sets Devanned, years of them stand at Departed. */
export const ON_WATER_SHOWN = 100;

type Listed = { id: string; stage: string; departureDate: string | null; cutoffDate?: string | null; createdAt: Date };

const lastFirst = (a: Listed, b: Listed) => leftDay(b).localeCompare(leftDay(a)) || b.createdAt.getTime() - a.createdAt.getTime();

/** How many that are done the page asks for: a whole number, never fewer than it starts with. */
export const leftAsked = (left: number | undefined): number => (left === undefined || !Number.isFinite(left) ? LEFT_SHOWN : Math.min(LEFT_SHOWN_MAX, Math.max(LEFT_SHOWN, Math.trunc(left))));

/**
 * The sailings the page shows, in the order given: every one not set to Departed yet - to come, or late - every one
 * somebody must still act on (`open`: a booking to answer, a thing to put right), those on the water, and the last
 * `left` of the rest. An Arrived export box is unpacked abroad: its work here is done. `older`: how many more there are.
 */
export function pageSailings<T extends Listed>(sailings: readonly T[], direction: string, left: number, open: (id: string) => boolean): { shown: T[]; older: number } {
  const always = new Set<T>();
  const water: T[] = [];
  const done: T[] = [];
  for (const s of sailings) {
    if (!stageHasLeft(s.stage) || open(s.id)) always.add(s);
    else if (s.stage === "departed" || (s.stage === "arrived" && direction !== "export")) water.push(s);
    else done.push(s);
  }
  // Past the limit, the boxes on the water that left first are listed with those that are done.
  water.sort(lastFirst);
  const rest = [...water.slice(ON_WATER_SHOWN), ...done].sort(lastFirst);
  for (const s of [...water.slice(0, ON_WATER_SHOWN), ...rest.slice(0, left)]) always.add(s);
  return { shown: sailings.filter((s) => always.has(s)), older: sailings.length - always.size };
}

/**
 * The sailings "Who fills the box" reads the cargo of (lib/coLoadingFillers): the last eight that sailed, those still to
 * come, and those of the last four weeks, whose cargo left behind still waits. `countedOf`: a sailing's counted shipments.
 */
export function fillerSailings<T extends Listed>(sailings: readonly T[], today: string, countedOf: (s: T) => number): T[] {
  const last = new Set(trendSailings(sailings, today, countedOf, FILLER_SAILINGS).chosen);
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - NOT_SEEN_DAYS * 86_400_000).toISOString().slice(0, 10);
  return sailings.filter((s) => last.has(s) || !sailingHasLeft(s, today) || leftDay(s) >= since);
}
