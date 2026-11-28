// Exporting approved haulier invoices to Pohoda (Owl Council 3, D13): the period the dialog starts with.

/** Last month's first and last day: the usual export, done after the month is closed. */
export function lastMonth(today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const first = new Date(Date.UTC(y, m - 2, 1));
  const last = new Date(Date.UTC(y, m - 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/** Where an approved document stands with Pohoda, as the list's column and filter say it (Test Council S11-04). */
export const NOT_IN_POHODA = "Not in Pohoda";
export const IN_POHODA = "In Pohoda";

/** An approved invoice or credit note is in an export to Pohoda or it is not; one not approved yet has nothing to say (""). */
export function pohodaState(inv: { status: string; pohodaExportedAt: string | null }): string {
  if (inv.status !== "APPROVED") return "";
  return inv.pohodaExportedAt ? IN_POHODA : NOT_IN_POHODA;
}

/**
 * Of the approved documents in no export yet, those whose DUZP is before the period's first day (Test Council S11-04):
 * approved after their month's file was made, they are in no later period - so the dialog names them and takes them in.
 */
export const earlierThan = <T extends { day: string }>(documents: readonly T[], from: string): T[] => documents.filter((d) => d.day < from);

/** "FV 1, FV 2 and 3 more" */
export function numbersText(numbers: readonly string[], max = 8): string {
  return `${numbers.slice(0, max).join(", ")}${numbers.length > max ? ` and ${numbers.length - max} more` : ""}`;
}

/** "left out, enter by hand: FV 1, FV 2" - what an export could not put in its file (Review 3 R3A-3). */
export const leftOutText = (numbers: readonly string[]): string => `left out, enter by hand: ${numbersText(numbers, 4)}`;

/** The documents a refused export left out, from the refusal's details: the dialog names them with the reason, not only a count. */
export function skippedOf(details: unknown): { invoiceNumber: string; haulierName: string; reason: string }[] {
  const list = (details as { skipped?: unknown } | null | undefined)?.skipped;
  if (!Array.isArray(list)) return [];
  return list.flatMap((s) => {
    const row = s as { invoiceNumber?: unknown; haulierName?: unknown; reason?: unknown } | null;
    return row && typeof row.invoiceNumber === "string" && typeof row.reason === "string" ? [{ invoiceNumber: row.invoiceNumber, haulierName: typeof row.haulierName === "string" ? row.haulierName : "", reason: row.reason }] : [];
  });
}

/** "12 documents (10 invoices, 2 credit notes)" */
export function exportCountText(e: { documents: number; invoices: number; creditNotes: number }): string {
  const parts = [e.invoices ? `${e.invoices} invoice${e.invoices === 1 ? "" : "s"}` : "", e.creditNotes ? `${e.creditNotes} credit note${e.creditNotes === 1 ? "" : "s"}` : ""].filter(Boolean);
  return `${e.documents} document${e.documents === 1 ? "" : "s"}${parts.length > 1 ? ` (${parts.join(", ")})` : ""}`;
}
