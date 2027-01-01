// The waiting list's own words (Council Outlay 19, K7): how long a shipment has waited for a box, and how much waits. Pure.

/** Whole days from the day the shipment was made to today; 0 for today, a day ahead or no day. */
export function waitingDays(madeOn: string, today: string): number {
  const from = Date.parse(`${madeOn}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

export const waitingDaysWords = (days: number): string => (days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`);

/** "12.40 cbm · 3,400 kg" of what waits; a figure nobody typed is left out, and "" when none is known. */
export function waitingTotalsWords(cargo: readonly { weightKg: number; volumeCbm: number }[]): string {
  const cbm = cargo.reduce((n, c) => n + c.volumeCbm, 0);
  const kg = cargo.reduce((n, c) => n + c.weightKg, 0);
  return [cbm > 0 ? `${cbm.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cbm` : "", kg > 0 ? `${Math.round(kg).toLocaleString("en-US")} kg` : ""].filter(Boolean).join(" · ");
}
