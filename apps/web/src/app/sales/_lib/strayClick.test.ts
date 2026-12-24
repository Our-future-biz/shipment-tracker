import { describe, expect, it } from "vitest";
import { isStrayClick } from "./strayClick";

const from = { clientX: 100, clientY: 200 };
const click = (clientX: number, detail = 1) => ({ clientX, clientY: 200, detail });

describe("isStrayClick (203)", () => {
  it("is any click within 0.3 s, and a slower one with the pointer still where it was", () => {
    expect(isStrayClick(click(300), from, 299)).toBe(true);
    expect(isStrayClick(click(100), from, 900)).toBe(true);
    expect(isStrayClick(click(102), from, 1500)).toBe(true);
  });

  it("is not a click once the pointer has moved, nor one long after", () => {
    expect(isStrayClick(click(140), from, 300)).toBe(false);
    expect(isStrayClick(click(300), from, 636)).toBe(false);
    expect(isStrayClick(click(100), from, 3001)).toBe(false);
    expect(isStrayClick(click(100), null, 1500)).toBe(false);
  });

  it("is never one from the keyboard", () => {
    expect(isStrayClick(click(0, 0), from, 10)).toBe(false);
  });
});
