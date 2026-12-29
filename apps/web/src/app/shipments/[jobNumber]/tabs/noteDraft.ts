/** The longest to-do title and details the API takes (shipments note.service). */
export const NOTE_TITLE_MAX = 300;
export const NOTE_DETAILS_MAX = 2000;

/**
 * Free Comments made a to-do: its first line the title (cut to a title's length), and the whole
 * text its details whenever the title does not hold all of it, so nothing is lost when Free
 * Comments is emptied after. Null when the text is too long for a to-do's details: it then stays
 * in Free Comments.
 */
export function freeCommentsAsNote(value: string): { text: string; details?: string } | null {
  const whole = value.trim();
  if (!whole) return null;
  const firstLine = whole.split("\n")[0]!.trim();
  const title = firstLine.length > NOTE_TITLE_MAX ? `${firstLine.slice(0, NOTE_TITLE_MAX - 1).trimEnd()}…` : firstLine;
  if (title === whole) return { text: title };
  return whole.length <= NOTE_DETAILS_MAX ? { text: title, details: whole } : null;
}

/**
 * What "Add to the list" does with Free Comments: the to-do is made from the text as it stands on
 * screen - while it is being edited, what is typed, not the text saved before the edit. A typed
 * change is saved first, so a to-do that can't be made leaves it in Free Comments. Null when the
 * text can't be one to-do.
 */
export function freeCommentsMove(saved: string, shown: string): { saveFirst?: string; note: { text: string; details?: string } } | null {
  const note = freeCommentsAsNote(shown);
  if (!note) return null;
  return shown === saved ? { note } : { saveFirst: shown, note };
}

/** A to-do's words as the edit dialog has them: the deadline as YYYY-MM-DD, "" for none. */
export interface NoteWords {
  text: string;
  details: string;
  dueDate: string;
}

/**
 * What an edit of a to-do saves: only the words that changed, each with the one the user saw, which a
 * colleague's newer one refuses. Null when nothing changed.
 */
export function noteChange(saw: NoteWords, now: NoteWords): { changes: Partial<NoteWords>; expected: Partial<NoteWords> } | null {
  const fields = (["text", "details", "dueDate"] as const).filter((field) => now[field].trim() !== saw[field]);
  if (fields.length === 0) return null;
  const pick = (from: NoteWords): Partial<NoteWords> => Object.fromEntries(fields.map((field) => [field, from[field].trim()]));
  return { changes: pick(now), expected: Object.fromEntries(fields.map((field) => [field, saw[field]])) };
}
