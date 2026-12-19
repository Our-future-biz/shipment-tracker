// The words of a managers' people table (Shipments → Managers, Trucking → Managers). Pure.

/** A figure of the table: "–" for one that was not read (also for one an older answer does not have). */
export const teamFigure = (value: number | null | undefined): string => (value === null || value === undefined ? "–" : String(value));

/** "03.11." of a YYYY-MM-DD day; "" for anything else. */
export function shortDay(day: string | null | undefined): string {
  const found = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? "");
  return found ? `${found[3]}.${found[2]}.` : "";
}
