import { describe, expect, it } from "vitest";
import { branchMoveText } from "./branchMove";

describe("the question before a branch moves to another country", () => {
  it("says how many posts its users stop seeing", () => {
    expect(branchMoveText("Brno Office", "Czechia", "Germany", 1)).toBe(
      "Move Brno Office from Czechia to Germany? Its users stop seeing 1 notice for both Czechia and this branch.",
    );
    expect(branchMoveText("Brno Office", "Czechia", "Germany", 3)).toContain("stop seeing 3 notices for both Czechia and this branch.");
  });

  it("says so when they could not be counted", () => {
    expect(branchMoveText("Brno Office", "Czechia", "Germany", null)).toContain("How many there are could not be checked.");
  });
});
