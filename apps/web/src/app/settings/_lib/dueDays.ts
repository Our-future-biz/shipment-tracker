/**
 * Default due days as typed or pasted: "30" and "30 dnů" are 30, a decimal comma is read as one (1,5) and a thousands
 * separator as that (1.000 is a thousand, never 1). null = nothing written; NaN = a text that is no one number of days
 * ("abc", "10-20", "2 weeks"), which is refused and never read as another number.
 */
export function parseDays(value: unknown): number | null {
  const compact = String(value ?? "").replace(/\s/g, "");
  if (!compact) return null;
  const number = /^(-?\d+(?:[.,]\d+)*)(?:dn[ůuíiyý]|den|days?|d)?\.?$/i.exec(compact)?.[1];
  if (!number) return NaN;
  return Number(/^-?[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(number) ? number.replace(/[.,]/g, "") : number.replace(",", "."));
}

/** What is wrong with the days written; "" when they can be saved. */
export function dueDaysProblem(value: unknown): string {
  const days = parseDays(value);
  if (days === null) return "Enter the number of days";
  return Number.isInteger(days) && days >= 0 && days <= 365 ? "" : "Whole days, 0 to 365";
}
