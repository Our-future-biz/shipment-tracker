import { describe, expect, it } from "vitest";
import { figureOnLeave } from "./fields";

// Group run 9 Dec, WC-0318: "-5" typed in Colli was dropped by the box and nothing was saved.
describe("figureOnLeave", () => {
  it("stores a figure below 0 as 0", () => {
    expect(figureOnLeave("-5", 12)).toBe(0);
    expect(figureOnLeave("-0,5", 12)).toBe(0);
  });

  it("reads what is typed, Czech or English", () => {
    expect(figureOnLeave("7", 12)).toBe(7);
    expect(figureOnLeave("1250,5", 0)).toBe(1250.5);
    expect(figureOnLeave("1 250,5", 0)).toBe(1250.5);
    expect(figureOnLeave("3.45", 0)).toBe(3.45);
  });

  it("keeps the figure when the text is no figure at all", () => {
    expect(figureOnLeave("abc", 12)).toBe(12);
    expect(figureOnLeave("-", 12)).toBe(12);
    expect(figureOnLeave(".", 12)).toBe(12);
  });

  it("text that is no figure keeps the saved figure, not the emptied draft (WHC-0543)", () => {
    // InlineNumber passes the saved value: the box had already handed over no figure for "abc".
    expect(figureOnLeave("abc", 500)).toBe(500);
  });

  it("an emptied box is 0 even when a figure was saved", () => {
    expect(figureOnLeave("", 500)).toBe(0);
  });

  it("an emptied box is 0, as before (the box hands over no figure, so the draft is empty)", () => {
    expect(figureOnLeave("", null)).toBe(0);
    expect(figureOnLeave("  ", null)).toBe(0);
  });
});
