// The banner on the live Warehouse's pages once the company works in Warehouse Concept (Test Council
// S4-Q3, answer c). The switch fences only the jobs that are positions there; a job nobody brought in
// is still received and released here, so two warehouses kept working side by side unseen. The page
// now says so, and names the listed jobs that were not brought in. Pure, so it is tested.

const dmy = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : "");

export interface ListedJob {
  id: string;
  jobNumber?: string | null;
}

/** The listed jobs that are no position in Warehouse Concept. */
export const notBroughtIn = <T extends ListedJob>(listed: readonly T[], inConcept: readonly string[]): T[] => {
  const there = new Set(inConcept);
  return listed.filter((j) => !there.has(j.id));
};

/**
 * The listed jobs that are positions in Warehouse Concept, read from the rows themselves: the Warehouse pages'
 * list carries `inWarehouseConcept` on each row (no second request from the browser). Null when it is not known -
 * a row without it means Warehouse Concept could not be asked.
 */
export const conceptJobsOf = (rows: readonly (ListedJob & { inWarehouseConcept?: boolean })[]): string[] | null =>
  rows.some((r) => r.inWarehouseConcept === undefined) ? null : rows.filter((r) => r.inWarehouseConcept).map((r) => r.id);

/** How many job numbers the banner names before "and N more". */
export const BANNER_NAMES = 8;

/**
 * What the banner says. `inConcept`: the listed jobs that are positions there; null when it is not
 * known (Warehouse Concept could not be asked). While the list loads there is no banner at all.
 */
export function switchedBannerText(cutoverDay: string, listed: readonly ListedJob[], inConcept: readonly string[] | null): { head: string; detail: string } {
  const since = dmy(cutoverDay);
  const head = `This company’s warehouse works in Warehouse Concept${since ? ` since ${since}` : ""}.`;
  if (inConcept === null) return { head, detail: "Jobs that are positions there are worked there only; which of the jobs listed here those are could not be read just now." };
  const left = notBroughtIn(listed, inConcept);
  if (listed.length === 0) return { head, detail: "Receive and release new cargo there." };
  if (left.length === 0) return { head, detail: "Every job listed here is a position there: its warehouse dates and details are set there, not here." };
  const names = left.slice(0, BANNER_NAMES).map((j) => j.jobNumber || "a job without a number");
  const more = left.length > names.length ? ` and ${left.length - names.length} more` : "";
  return {
    head,
    detail: `${left.length} of the ${listed.length} job${listed.length === 1 ? "" : "s"} listed here ${left.length === 1 ? "is" : "are"} not brought in there yet and ${left.length === 1 ? "is" : "are"} still worked here: ${names.join(", ")}${more}. Bring them in from Warehouse Concept → Positions, so one warehouse holds the stock.`,
  };
}
