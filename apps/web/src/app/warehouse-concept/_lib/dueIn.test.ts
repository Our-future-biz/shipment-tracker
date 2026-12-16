import { describe, expect, it } from "vitest";
import { dueInView } from "./dueIn";

describe("the Due in list's state", () => {
  it("says nothing is due only when nothing more is due", () => {
    expect(dueInView(0, false).empty).toBe(true);
    expect(dueInView(0, true).empty).toBe(false);
    expect(dueInView(0, true).notice).toMatch(/more jobs are due/i);
  });

  it("marks a cut list with + and a notice, and a whole one with neither", () => {
    expect(dueInView(3, true)).toMatchObject({ title: "Due in (3+)", empty: false, notice: "More jobs are due than are listed here." });
    expect(dueInView(3, false)).toMatchObject({ title: "Due in (3)", notice: null });
  });
});
