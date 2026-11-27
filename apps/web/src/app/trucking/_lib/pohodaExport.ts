// Exporting approved haulier invoices to Pohoda (Owl Council 3, D13): the period the dialog starts with.

/** Last month's first and last day: the usual export, done after the month is closed. */
export function lastMonth(today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const first = new Date(Date.UTC(y, m - 2, 1));
  const last = new Date(Date.UTC(y, m - 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/** "12 documents (10 invoices, 2 credit notes)" */
export function exportCountText(e: { documents: number; invoices: number; creditNotes: number }): string {
  const parts = [e.invoices ? `${e.invoices} invoice${e.invoices === 1 ? "" : "s"}` : "", e.creditNotes ? `${e.creditNotes} credit note${e.creditNotes === 1 ? "" : "s"}` : ""].filter(Boolean);
  return `${e.documents} document${e.documents === 1 ? "" : "s"}${parts.length > 1 ? ` (${parts.join(", ")})` : ""}`;
}
