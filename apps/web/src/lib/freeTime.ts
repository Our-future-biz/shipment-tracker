import { formatDate } from "./date";

// A container's free time at the carrier in words, on a shipment's Tracking tab and on its master job's. Pure.

/** The cost line's code for the days over the free time. */
export const DETENTION_CODE = "container_detention";

/** What a proposed detention line says: the container, the days and since when. */
export const detentionLineText = (containerNumber: string, chargeableDays: number, lastFreeDay: string | null): string =>
  `Detention ${containerNumber}: ${chargeableDays} days after ${formatDate(lastFreeDay)}`;

export const FREE_TIME_FROM_OPTIONS = [
  { value: "discharge", label: "Discharge" },
  { value: "gate_out", label: "Leaving the terminal" },
];

interface ClockWords {
  state: string;
  freeTimeDays?: number | null;
  freeTimeFrom: string;
  lastFreeDayStated?: string | null;
  daysLeft?: number | null;
  chargeableDays: number;
  stopDay?: string | null;
}

/** The free time a box was given, in words. */
export function freeTimeWords(c: ClockWords): string {
  const counted = c.freeTimeDays != null ? `${c.freeTimeDays} d from ${c.freeTimeFrom === "gate_out" ? "leaving the terminal" : "discharge"}` : "";
  return [counted, c.lastFreeDayStated ? "carrier's date" : ""].filter(Boolean).join(" · ");
}

/** The free time a box has now, the carrier's day written out: said when a colleague changed it meanwhile. */
export const freeTimeNow = (c: Pick<ClockWords, "freeTimeDays" | "freeTimeFrom" | "lastFreeDayStated">): string =>
  [freeTimeWords({ ...c, lastFreeDayStated: null, state: "", chargeableDays: 0 }), c.lastFreeDayStated ? `carrier's date ${formatDate(c.lastFreeDayStated)}` : ""].filter(Boolean).join(" · ") || "no free time";

/** Where a box's clock stands, in a word and a colour; no colour when there is nothing to watch. */
export function clockStatus(c: ClockWords): { text: string; tone: "red" | "amber" | "green" | "slate" | null } {
  const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  switch (c.state) {
    case "chargeable":
      return { text: `${days(c.chargeableDays)} over`, tone: "red" };
    case "ending":
      return { text: c.daysLeft ? `Ends in ${days(c.daysLeft)}` : "Ends today", tone: "amber" };
    case "running":
      return { text: `${days(c.daysLeft ?? 0)} left`, tone: "green" };
    case "returned":
      return { text: c.chargeableDays > 0 ? `Returned ${days(c.chargeableDays)} over` : "Returned in time", tone: c.chargeableDays > 0 ? "red" : "slate" };
    case "not_started":
      return { text: "Not started", tone: null };
    default:
      return { text: "Not set", tone: null };
  }
}

/** A container number as written in a line of text: no spaces, upper case. */
const squeezed = (s: string) => s.replace(/\s+/g, "").toUpperCase();

type DetentionLine = { category: string; description: string | null; containerNumber?: string };

/**
 * The detention cost line already on Costs for this box: a line of the detention code that is
 * of the container - a master job's line says which, and keeps to it when the number is corrected - or
 * else names it (however spaced), or, on a job of one box, any detention line - its words may have been
 * rewritten since.
 */
export function detentionLineOf<L extends DetentionLine>(lines: readonly L[], containerNumber: string, boxes: number, code: string): L | undefined {
  const detention = lines.filter((l) => l.category === code);
  if (boxes === 1 && detention.length > 0) return detention[0];
  const number = squeezed(containerNumber);
  return number ? detention.find((l) => (l.containerNumber?.trim() ? squeezed(l.containerNumber) === number : squeezed(l.description ?? "").includes(number))) : undefined;
}

export const detentionLineOn = (lines: readonly DetentionLine[], containerNumber: string, boxes: number, code: string): boolean => !!detentionLineOf(lines, containerNumber, boxes, code);

/**
 * The days a detention line was made with, while the clock has counted more since; null when it is up to date, or a person
 * made it their own: other words or days than it was added with, or the carrier's invoice is in.
 */
export function detentionDaysBehind(line: { description: string | null; realQty: string | null; invoiceNumber: string; received: boolean }, chargeableDays: number): number | null {
  const made = /^Detention \S+: (\d+) days after \S*$/.exec(line.description ?? "");
  if (!made || line.received || line.invoiceNumber.trim()) return null;
  const days = Number(made[1]);
  return Number(line.realQty) === days && days < chargeableDays ? days : null;
}
