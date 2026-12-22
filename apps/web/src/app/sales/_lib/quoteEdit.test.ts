import { describe, expect, it } from "vitest";
import { editBlockedText } from "./quoteEdit";

describe("editBlockedText", () => {
  it("says who can change a quote the user may only read, in the server's words", () => {
    expect(editBlockedText({ canEdit: true })).toBeNull();
    expect(editBlockedText({ canEdit: false, editBlockedReason: "only a@b.cz (Quoted by) or a manager can change this quote" })).toBe("Only a@b.cz (Quoted by) or a manager can change this quote.");
    expect(editBlockedText({ canEdit: false })).toBe("Only the person in Quoted by or a manager can change this quote.");
  });
});
