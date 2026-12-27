// The pick-up rows a person is typing (Warehouse tab → Pick-up), over the ones stored. Pure.

type Row = Record<string, string>;

/** What is typed and not saved yet, with the stored rows it was begun over. */
export interface PickupDraft {
  rows: Row[];
  base: Row[];
}

const FIELDS = ["haulier", "licensePlate", "driver"] as const;
// Empty rows are only a place to type in, so they are no difference; the server compares the same way (pickupRowsChanged).
const text = (rows: Row[]) => JSON.stringify(rows.map((r) => FIELDS.map((f) => (r[f] ?? "").trim())).filter((r) => r.some(Boolean)));

export const sameRows = (a: Row[], b: Row[]): boolean => text(a) === text(b);

/** A colleague saved other rows since the edit began: the person chooses which to keep before saving. */
export const draftConflict = (draft: PickupDraft | null, stored: Row[]): boolean => !!draft && !sameRows(stored, draft.base) && !sameRows(stored, draft.rows);

/** After `sent` was saved: nothing left to save, or what was typed while it was on its way, over the rows saved. */
export const draftAfterSave = (draft: PickupDraft | null, sent: Row[]): PickupDraft | null => (!draft || draft.rows === sent ? null : { rows: draft.rows, base: sent });

/** A row as one line of text: "Trans CZ · 3AB 1234 · Petr Novák". */
export const rowsText = (rows: Row[]): string =>
  rows
    .map((r) => FIELDS.map((f) => (r[f] ?? "").trim()).filter(Boolean).join(" · "))
    .filter(Boolean)
    .join("\n") || "(no rows)";
