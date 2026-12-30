import { describe, expect, it } from "vitest";
import { noteChangedMeanwhile, noteEditorOnRead, noteRequest, noteUnsaved } from "./handoverNote";

describe("a hand-over note not saved yet", () => {
  it("is asked about once something else than the stored note is typed", () => {
    expect(noteUnsaved({ text: "", startedFrom: "" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked", startedFrom: "Booked" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked \n", startedFrom: "Booked" }, "Booked")).toBe(false);
    expect(noteUnsaved({ text: "Booked, seal", startedFrom: "Booked" }, "Booked")).toBe(true);
    // Emptied, and not saved.
    expect(noteUnsaved({ text: "", startedFrom: "Booked" }, "Booked")).toBe(true);
  });
});

describe("the hand-over note's box (Council Outlay 14, C5)", () => {
  it("sends the note with the stored one it started from, so a colleague's change meanwhile is refused, not written over", () => {
    expect(noteRequest({ text: "  Seal 4471 checked \n", startedFrom: "Booked" })).toEqual({ note: "Seal 4471 checked", expected: "Booked" });
    // Cleared: an empty note, still with what it started from.
    expect(noteRequest({ text: "   ", startedFrom: "Booked" })).toEqual({ note: "", expected: "Booked" });
    expect(noteRequest({ text: "First note", startedFrom: "" })).toEqual({ note: "First note", expected: "" });
  });

  it("follows the stored note while nothing else is typed, and after one's own save", () => {
    expect(noteEditorOnRead({ text: "", startedFrom: "" }, "Booked")).toEqual({ text: "Booked", startedFrom: "Booked" });
    expect(noteEditorOnRead({ text: "Booked", startedFrom: "Booked" }, "Booked, seal checked")).toEqual({ text: "Booked, seal checked", startedFrom: "Booked, seal checked" });
    // One's own save comes back trimmed: the box takes it and starts from it.
    expect(noteEditorOnRead({ text: "Mine \n", startedFrom: "Booked" }, "Mine")).toEqual({ text: "Mine", startedFrom: "Mine" });
  });

  it("keeps what is typed when a colleague's note is read meanwhile, and shows theirs beside it", () => {
    const typing = { text: "Mine, not saved yet", startedFrom: "Booked" };
    const after = noteEditorOnRead(typing, "Theirs");
    expect(after).toBe(typing);
    expect(noteChangedMeanwhile(after, "Theirs")).toBe(true);
    // A second save still names the note it started from: refused again until theirs is taken or kept over.
    expect(noteRequest(after).expected).toBe("Booked");
    // "Keep mine": it now starts from theirs, so the next save writes over it on purpose.
    expect(noteChangedMeanwhile({ ...after, startedFrom: "Theirs" }, "Theirs")).toBe(false);
    expect(noteRequest({ ...after, startedFrom: "Theirs" })).toEqual({ note: "Mine, not saved yet", expected: "Theirs" });
    // Nothing to show while the box agrees with the stored note, or nothing changed.
    expect(noteChangedMeanwhile({ text: "Theirs", startedFrom: "Booked" }, "Theirs")).toBe(false);
    expect(noteChangedMeanwhile({ text: "Mine", startedFrom: "Booked" }, "Booked")).toBe(false);
  });
});
