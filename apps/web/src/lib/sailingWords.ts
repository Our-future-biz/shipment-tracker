// How a Co-Loading sailing is named and where it stands, for the module and for what is written to its customers. Pure.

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
