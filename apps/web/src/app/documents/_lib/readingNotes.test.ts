import { describe, expect, it } from "vitest";
import { readingNotes } from "./readingNotes";

describe("readingNotes", () => {
  it("names a cut document and a value left out, not one the review still shows", () => {
    const warnings = [
      { field: "Total Weight In Tons", text: "left out" },
      { field: "Total Volume In CBM", text: "still shown" },
    ];
    const notes = readingNotes({ extracted: { "Total Volume In CBM": "1,250" }, warnings, textCut: true });
    expect(notes).toHaveLength(2);
    expect(notes[1]).toBe("left out");
    expect(readingNotes({ extracted: {} })).toEqual([]);
  });
});
