// How a Co-Loading sailing is named and where it stands, for the module, for Sales and for what is written to its customers. Pure.

import { businessTime } from "@/lib/date";

// "WEEK 44", "week44", "Wk 44", "W44": the week a sailing goes, for an import whose vessel is not known yet.
export const WEEK = /^(?:week|wk|w)\.?\s*(\d{1,2})$/i;

/** The week a Vessel names, "WEEK 44", or null when it names a vessel. */
export function sailingWeek(vessel: string): string | null {
  const m = WEEK.exec(vessel.trim());
  if (!m) return null;
  const week = Number(m[1]);
  return week >= 1 && week <= 53 ? `WEEK ${week}` : null;
}

/** Where a sailing stands, set by hand, in order (Council Outlay 14, C3). The server holds the same list. */
export const SAILING_STAGES = ["open", "closed", "departed", "arrived", "devanned"] as const;
export type SailingStage = (typeof SAILING_STAGES)[number];
/** The stage of a sailing read before stages existed is open. */
export const stageOf = (s: { stage?: string | null }): SailingStage => ((SAILING_STAGES as readonly string[]).includes(s.stage ?? "") ? (s.stage as SailingStage) : "open");
/** The stage says the sailing has left. */
export const stageHasLeft = (s: { stage?: string | null }): boolean => SAILING_STAGES.indexOf(stageOf(s)) >= SAILING_STAGES.indexOf("departed");

/** A sailing as its page names it: "MSC Anna 445W", or "WEEK 44" while the vessel is not known. */
export const sailingTitle = (s: { vessel: string; voyage: string }) =>
  [s.vessel, s.voyage].filter(Boolean).join(" ");

/** The time now on the company's clock, "HH:MM". */
export const clock = () => businessTime(new Date());

/** A cut-off as it is shown, with its hour where it has one: "20.12.2026 14:00"; "" for none. */
export const cutoffText = (day: string | null | undefined, time: string | null | undefined, dayWords: (day: string) => string): string => (day ? [dayWords(day), time].filter(Boolean).join(" ") : "");

/** The cut-off beside today, in words: "today" ("today at 14:00" with its hour given), "in 2 days", "3 days ago"; "" with no cut-off. Both YYYY-MM-DD. */
export function cutoffWords(cutoffDate: string | null, today: string, time = ""): string {
  if (!cutoffDate) return "";
  const days = Math.round((Date.parse(`${cutoffDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (Number.isNaN(days)) return "";
  if (days === 0) return time ? `today at ${time}` : "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** The days before a cut-off from which it shows amber (Council Outlay 14, D9). */
export const CUTOFF_NEAR_DAYS = 3;

/** How a cut-off stands beside today: "passed" (red), "near" (amber, within 3 days), or "far". "" with no cut-off. With an hour ("HH:MM") it passes at that hour, without one at the end of its day. */
export function cutoffState(cutoffDate: string | null, today: string, time = "", now = clock()): "passed" | "near" | "far" | "" {
  if (!cutoffDate) return "";
  const days = Math.round((Date.parse(`${cutoffDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (Number.isNaN(days)) return "";
  return days < 0 || (days === 0 && !!time && time <= now) ? "passed" : days <= CUTOFF_NEAR_DAYS ? "near" : "far";
}

/** The colour of a cut-off's remark. */
export const CUTOFF_TONE = { passed: "text-red-600", near: "text-amber-700", far: "text-slate-500", "": "" } as const;

/** A sailing's own page, under its service's: /co-loading/<service>/sailings/<sailing>. */
export const sailingHref = (s: { id: string; serviceId: string }, fromQuote?: string) =>
  `/co-loading/${s.serviceId}/sailings/${s.id}${fromQuote ? `?quote=${encodeURIComponent(fromQuote)}` : ""}`;
