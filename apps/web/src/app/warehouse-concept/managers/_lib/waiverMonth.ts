// The month a waiver list shows, as YYYY-MM (the server reads it by the Prague day a waiver was made on).

/** The month `by` months from `month` ("2026-11", 1 → "2026-12"). */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "November 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The month of a business day ("2026-11-26" → "2026-11"). */
export const monthOf = (day: string): string => day.slice(0, 7);

/**
 * The list's count: the waivers still standing, and how many were taken back (Test Council S4-04:
 * a waiver taken back or corrected stays listed, but is no money given away).
 */
export const waiverCountText = (standing: number, listed: number): string => (listed > standing ? `${standing} · ${listed - standing} taken back` : `${standing}`);
