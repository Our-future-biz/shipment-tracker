import { describe, expect, it } from "vitest";
import { screeningProblem, screeningState, screeningValidUntil } from "./screening";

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

  it("says what the server would refuse before it is sent", () => {
    expect(screeningProblem({ result: "clear", lists: "EU, UN, OFAC", note: "" }, "", false)).toBeNull();
    expect(screeningProblem({ result: "clear", lists: " ", note: "" }, "", false)).toContain("which lists");
    expect(screeningProblem({ result: "match", lists: "EU", note: "" }, "", false)).toContain("who or what matched");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "x" }, "match", false)).toContain("only a manager");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "" }, "possible_match", true)).toContain("why it is clear");
    expect(screeningProblem({ result: "clear", lists: "EU", note: "Other company" }, "possible_match", true)).toBeNull();
  });
});
