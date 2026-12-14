import { describe, expect, it } from "vitest";
import { initialScreeningResult, screeningProblem, screeningState, screeningValidUntil } from "./screening";

// The web twin of the server's screening rules (Owl Council 2, C9).

describe("a company's screening on the web", () => {
  const today = "2026-11-26";

  it("reads clear for a year, then due; a hit stays a hit; nothing is not screened", () => {
    expect(screeningState({ result: "clear", at: "2026-01-05T09:00:00Z" }, today)).toBe("clear");
    expect(screeningState({ result: "clear", at: "2025-11-25T09:00:00Z" }, today)).toBe("due");
    expect(screeningState({ result: "match", at: "2020-01-01T09:00:00Z" }, today)).toBe("match");
    expect(screeningState(null, today)).toBe("none");
    expect(screeningState({ result: "odd", at: "2026-01-05T09:00:00Z" }, today)).toBe("none");
  });

  it("says until when a clear screening counts", () => {
    expect(screeningValidUntil({ result: "clear", at: "2026-01-05T09:00:00Z" })).toBe("2027-01-05");
    expect(screeningValidUntil({ result: "possible_match", at: "2026-01-05T09:00:00Z" })).toBeNull();
    expect(screeningValidUntil(null)).toBeNull();
  });

  it("counts a screening made just after midnight in Prague by the Prague day, as the server does (CDB#12)", () => {
    // 05.01.2026 00:30 in Prague is still 4 January in UTC.
    const atNight = { result: "clear", at: "2026-01-04T23:30:00Z" };
    expect(screeningValidUntil(atNight)).toBe("2027-01-05");
    expect(screeningState(atNight, "2027-01-05")).toBe("clear");
    expect(screeningState(atNight, "2027-01-06")).toBe("due");
  });

  it("reads a clear screening of a company renamed or given another VAT number since as due again, with no 'counts until' (Test Council S2-14)", () => {
    const changed = { result: "clear", at: "2026-11-02T09:00:00Z", changedSince: true };
    expect(screeningState(changed, today)).toBe("due");
    expect(screeningValidUntil(changed)).toBeNull();
  });

  it("opens the dialog on nothing after a match or a possible match, and on Clear otherwise (Test Council S2-16)", () => {
    expect(initialScreeningResult("match")).toBeNull();
    expect(initialScreeningResult("possible_match")).toBeNull();
    expect(initialScreeningResult("clear")).toBe("clear");
    expect(initialScreeningResult("")).toBe("clear");
    // Nothing picked is refused in the server's words, before anything is sent.
    expect(screeningProblem({ result: "", lists: "EU", note: "" }, "match", false)).toContain("what the screening found");
  });

  it("says what the server would refuse before it is sent", () => {
    expect(screeningProblem({ result: "clear", lists: "EU, UN, OFAC", note: "" }, "", false)).toBeNull();
    expect(screeningProblem({ result: "clear", lists: " ", note: "" }, "", false)).toContain("which lists");
    expect(screeningProblem({ result: "match", lists: "EU", note: "" }, "", false)).toContain("who or what matched");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "x" }, "match", false)).toContain("only a manager");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "" }, "possible_match", true)).toContain("why it is clear");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "Other company" }, "possible_match", true)).toBeNull();
  });
});
