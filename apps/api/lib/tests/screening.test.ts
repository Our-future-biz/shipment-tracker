import { describe, expect, it } from "vitest";
import { isScreeningHit, isUnscreened, screeningRefusal, screeningState, SCREENING_STATE_ORDER } from "../screening";

// Sanctions screening of a party (Owl Council 2, C9): the app keeps the word of who checked.

describe("where a party stands", () => {
  const today = "2026-11-26";
  it("is clear for a year after a clear screening, then due again", () => {
    expect(screeningState({ result: "clear", screenedAt: "2026-03-01T09:00:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: "2025-11-26T09:00:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", screenedAt: "2025-11-25T09:00:00Z" }, today)).toBe("due");
    expect(screeningState({ result: "clear", screenedAt: new Date("2024-01-01T00:00:00Z") }, today)).toBe("due");
  });

  it("keeps a match or a possible match whatever its age: nobody has cleared it", () => {
    expect(screeningState({ result: "match", screenedAt: "2020-01-01T00:00:00Z" }, today)).toBe("match");
    expect(screeningState({ result: "possible_match", screenedAt: "2026-11-20T00:00:00Z" }, today)).toBe("possible_match");
  });

  it("is not screened with no screening, no date or a result the rules do not know", () => {
    expect(screeningState(null, today)).toBe("none");
    expect(screeningState(undefined, today)).toBe("none");
    expect(screeningState({ result: "", screenedAt: null }, today)).toBe("none");
    expect(screeningState({ result: "clear", screenedAt: null }, today)).toBe("none");
    expect(screeningState({ result: "ok", screenedAt: "2026-11-20T00:00:00Z" }, today)).toBe("none");
  });

  it("is read the most pressing first: a match, a possible match, not screened, due, clear", () => {
    expect(SCREENING_STATE_ORDER).toEqual(["match", "possible_match", "none", "due", "clear"]);
    expect(["match", "possible_match"].every((s) => isScreeningHit(s as never))).toBe(true);
    expect(["none", "due"].every((s) => isUnscreened(s as never))).toBe(true);
    expect(isScreeningHit("clear") || isUnscreened("clear")).toBe(false);
  });
});

describe("recording a screening", () => {
  it("is open to everyone, with the lists that were checked", () => {
    expect(screeningRefusal({ result: "clear", lists: "EU, UN, OFAC" }, "", false)).toBeNull();
    expect(screeningRefusal({ result: "clear", lists: "  " }, "", false)).toEqual({ refused: "Say which lists were checked, e.g. EU, UN, OFAC." });
    expect(screeningRefusal({ result: "fine", lists: "EU" }, "", false)).toMatchObject({ refused: expect.stringContaining("what the screening found") });
  });

  it("asks who or what matched for a match or a possible match", () => {
    expect(screeningRefusal({ result: "match", lists: "EU" }, "clear", false)).toEqual({ refused: "Say who or what matched, and on which list." });
    expect(screeningRefusal({ result: "possible_match", lists: "OFAC", note: "Same name as an SDN entry" }, "clear", false)).toBeNull();
  });

  it("sets a party that matched back to clear only by a manager, with the reason", () => {
    expect(screeningRefusal({ result: "clear", lists: "EU" }, "match", false)).toEqual({ denied: "Its last screening found a match: only a manager sets it back to clear." });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "x" }, "possible_match", false)).toMatchObject({ denied: expect.stringContaining("a possible match") });
    expect(screeningRefusal({ result: "clear", lists: "EU" }, "possible_match", true)).toMatchObject({ refused: expect.stringContaining("why it is clear after all") });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "Other company, other address" }, "match", true)).toBeNull();
    // A match recorded again on a party that matched needs no manager.
    expect(screeningRefusal({ result: "match", lists: "EU", note: "Still listed" }, "match", false)).toBeNull();
  });

  it("keeps the lists and the note short", () => {
    expect(screeningRefusal({ result: "clear", lists: "x".repeat(201) }, "", false)).toMatchObject({ refused: expect.stringContaining("200") });
    expect(screeningRefusal({ result: "clear", lists: "EU", note: "x".repeat(501) }, "", false)).toMatchObject({ refused: expect.stringContaining("500") });
  });
});
