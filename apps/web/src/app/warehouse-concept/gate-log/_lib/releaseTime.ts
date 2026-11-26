// The real time of a WH release (Owl Council 2, W11): a manager sets when the truck really left on
// a release stamped later - earlier than the stamp, at most 24 hours. The server's rule
// (api warehouseConcept services/releaseTime.ts); here it words the dialog before the save.

export const RELEASE_TIME_WINDOW_HOURS = 24;
export const RELEASE_TIME_REASON_MIN = 5;

/** The moment the release was stamped: its last stamp line in History, else the release as stored. */
export function releaseStampedAt(m: { impRelease?: string | null; events: { kind: string; at: string }[] }): string | null {
  const stamp = [...m.events].reverse().find((e) => e.kind === "impRelease");
  return stamp?.at ?? m.impRelease ?? null;
}

/** Why this time cannot be the real release time ("" when it can). */
export function releaseTimeProblem(c: { stampedAt: string | null; released: string | null; wanted: string | null }): string {
  if (!c.stampedAt || !c.released) return "The cargo is not released yet";
  if (!c.wanted) return "Give the time the truck really left";
  const anchor = new Date(c.stampedAt).getTime();
  const wanted = new Date(c.wanted).getTime();
  if (Number.isNaN(wanted)) return "Give the time the truck really left";
  if (wanted >= anchor) return "The real time is earlier than the stamp";
  if (anchor - wanted > RELEASE_TIME_WINDOW_HOURS * 3_600_000) return `At most ${RELEASE_TIME_WINDOW_HOURS} hours before the stamp — for more, void the release and stamp it again`;
  if (wanted === new Date(c.released).getTime()) return "That is the release time already";
  return "";
}
