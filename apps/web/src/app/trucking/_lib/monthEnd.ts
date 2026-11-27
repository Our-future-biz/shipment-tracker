// Trucking's month-end on screen (Owl Council 3, F1 · M6): which months to pick and how the trend reads.

/** The last `count` months, newest first ("2026-11"), from today's Prague day. */
export function monthOptions(today: string, count = 12): { value: string; label: string }[] {
  const y0 = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7));
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y0, m0 - 1 - i, 1));
    const value = d.toISOString().slice(0, 7);
    return { value, label: d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
}

/** "23.11." from a week's Monday. */
export const weekLabel = (monday: string) => `${Number(monday.slice(8, 10))}.${Number(monday.slice(5, 7))}.`;

/** "12.5 %" or "—". */
export const percentText = (p: number | null) => (p === null ? "—" : `${p.toLocaleString("en-GB", { maximumFractionDigits: 1 })} %`);
