import { describe, expect, it } from "vitest";
import { figureLimitProblem, newDraftLine, planFingerprint, saveProblem, type DraftLine } from "./cargoForm";

const draft = (more: Partial<DraftLine> = {}): DraftLine => ({ ...newDraftLine("a"), name: "Pallet", lengthMm: 1200, widthMm: 800, heightMm: 1000, weightKg: 400, colli: 4, ...more });

describe("what keeps a plan from being saved", () => {
  it("calls a line without a name by its number in the cargo table, blank lines counted (LP30-0159)", () => {
    expect(saveProblem("Plan", [draft(), newDraftLine("b"), draft({ id: "c", name: "", widthMm: null })])).toContain("Line 3");
  });

  it("says a size or a weight is larger than a plan takes (LP30-0165, LP30-0166)", () => {
    expect(saveProblem("Plan", [draft({ lengthMm: 100_000, weightKg: 1_000_000 })])).toBeNull();
    expect(saveProblem("Plan", [draft({ lengthMm: 100_001 })])).toContain("the length must be between 1 mm and 100 m");
    expect(saveProblem("Plan", [draft({ weightKg: 1_000_001 })])).toContain("the weight must be more than 0 and at most 1,000 t");
    expect(figureLimitProblem(draft({ heightMm: null }))).toBeNull();
  });

  it("says a plan has too many lines or colli, in the page's own words (LP30-0624)", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => draft({ id: `l${i}`, colli: 1 }));
    expect(saveProblem("Plan", lines(200))).toBeNull();
    // A blank line is not saved, so it does not count.
    expect(saveProblem("Plan", [...lines(200), newDraftLine("blank")])).toBeNull();
    expect(saveProblem("Plan", lines(201))).toContain("200");
    expect(saveProblem("Plan", [draft({ colli: 2001 })])).toContain("2,000");
  });
});

describe("the equipment nominated", () => {
  const print = (nominated: string[] | null) => planFingerprint("Plan", [draft()], nominated, null);

  it("is no change in another order (LP30-0129)", () => {
    const chosen = ["40hc", "20dc"];
    expect(print(chosen)).toBe(print(["20dc", "40hc"]));
    // Sorted for the comparison only.
    expect(chosen).toEqual(["40hc", "20dc"]);
    expect(print(["40hc"])).not.toBe(print(chosen));
    expect(print([])).not.toBe(print(null));
  });
});
