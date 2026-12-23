// A plan saved for the first time, or as a copy, opens on a page of its own while the user may still
// be typing. What was typed goes along (plannerScreen carryDraft); this takes the cursor along too, so
// the rest of the sentence is not typed into nothing.

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Which field had the cursor and where in it: a field by its label, and by its place among those with the same one. */
export interface FieldPlace {
  label: string;
  nth: number;
  start: number | null;
  end: number | null;
}

const labelled = (root: ParentNode, label: string): Field[] =>
  [...root.querySelectorAll<Field>("input[aria-label], textarea[aria-label]")].filter((field) => field.getAttribute("aria-label") === label);

/** Where the cursor is in `root`; null when it is in none of its labelled fields. */
export function fieldPlace(root: HTMLElement): FieldPlace | null {
  const field = root.ownerDocument.activeElement as Field | null;
  const label = field?.getAttribute("aria-label");
  const nth = field && label ? labelled(root, label).indexOf(field) : -1;
  return label && nth >= 0 ? { label, nth, start: field!.selectionStart, end: field!.selectionEnd } : null;
}

/** Puts the cursor where it was, if the page has that field. */
export function returnTo(root: HTMLElement, place: FieldPlace): void {
  const field = labelled(root, place.label)[place.nth];
  if (!field) return;
  field.focus({ preventScroll: true });
  // Not every kind of input has a cursor to place (a tick box).
  if (place.start !== null) field.setSelectionRange(place.start, place.end);
}
