/** What the Due in list shows for `count` listed jobs, `truncated`: more are due than are listed. */
export function dueInView(count: number, truncated: boolean) {
  return {
    title: `Due in (${count}${truncated ? "+" : ""})`,
    // "Nothing is due" is said only when nothing more is due either.
    empty: count === 0 && !truncated,
    notice: truncated ? (count ? "More jobs are due than are listed here." : "More jobs are due, but none could be listed here yet.") : null,
  };
}

/** A Due in row's job number opens the job. */
export const dueInJobHref = (shipmentId: string) => `/shipments/${encodeURIComponent(shipmentId)}`;

/** The list scrolls inside this height (px): one list holds up to 500 jobs, unpaged. */
export const DUE_IN_HEIGHT = 320;

/**
 * The ticked jobs Due in still lists: a failed row stays ticked to try again only while it is listed. One that left the
 * list (brought in by someone else, its ETA moved) is not ticked any more - "Bring in" would count and send it unseen.
 */
export const stillDue = (picked: readonly string[], jobs: readonly { shipmentId: string }[]): string[] => {
  const listed = new Set(jobs.map((j) => j.shipmentId));
  return picked.filter((id) => listed.has(id));
};

/** By when an export sailing's cargo must be in: "cut-off 12.01.2027 14:00", "cut-off passed 09.01.2027". */
export const dueInCutoffWords = (s: { cutoffDate: string | null; cutoffTime: string; late: boolean }, dayWords: (day: string) => string): string =>
  s.cutoffDate ? `cut-off ${s.late ? "passed " : ""}${[dayWords(s.cutoffDate), s.cutoffTime].filter(Boolean).join(" ")}` : "";
