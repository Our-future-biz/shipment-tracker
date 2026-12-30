// The box of a hand-over note, a Co-Loading sailing's or a master job's (Council Outlay 14, C5; 17, S6). Pure.

/** The hand-over note's box: what is typed in it, and the stored note it started from. */
export interface NoteEditor {
  text: string;
  startedFrom: string;
}

/**
 * The box when the stored note is read (again): it follows the stored note while nothing else is
 * typed in it - or once it says the same, as after one's own save. Anything else typed is kept: a
 * colleague's note read meanwhile never wipes it.
 */
export function noteEditorOnRead(now: NoteEditor, stored: string): NoteEditor {
  return now.text === now.startedFrom || now.text.trim() === stored ? { text: stored, startedFrom: stored } : now;
}

/**
 * What Save sends: the note, and the note the box started from as `expected`, so a note a colleague
 * changed meanwhile is refused by the server (naming who) instead of written over unseen.
 */
export const noteRequest = (e: NoteEditor): { note: string; expected: string } => ({ note: e.text.trim(), expected: e.startedFrom });

/** Something typed in the box is not saved yet: leaving the tab or the page asks first. */
export const noteUnsaved = (e: NoteEditor, stored: string): boolean => e.text !== e.startedFrom && e.text.trim() !== stored;

/** A colleague's note was stored since the box started from another, and the box says something else: theirs is shown beside it. */
export const noteChangedMeanwhile = (e: NoteEditor, stored: string): boolean => e.startedFrom !== stored && e.text.trim() !== stored;
