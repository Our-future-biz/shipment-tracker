import { describe, expect, it } from "vitest";
import { followStored, isEdited, rebase, refusedMeanwhile, startFrom } from "./meanwhile";

describe("a dialog over stored values that a colleague may change", () => {
  const stored = { sea: 18 as number | null, hub: 3 as number | null };
  const typed = { form: { sea: 25, hub: 3 }, shown: stored };

  it("has something unsaved once a field differs from what it showed", () => {
    expect(isEdited(startFrom(stored))).toBe(false);
    expect(isEdited(typed)).toBe(true);
    expect(isEdited({ form: { sea: null, hub: 3 }, shown: stored })).toBe(true);
  });

  it("follows a later read where nothing was typed, and keeps what was typed with the value it started from", () => {
    expect(followStored(typed, { sea: 20, hub: 5 })).toEqual({ form: { sea: 25, hub: 5 }, shown: { sea: 18, hub: 5 } });
  });

  it("after a refusal keeps what was typed, judges it against what is stored now, and names what the colleague changed", () => {
    expect(rebase(typed, { sea: 20, hub: 5 })).toEqual({ edited: { form: { sea: 25, hub: 5 }, shown: { sea: 20, hub: 5 } }, changed: ["sea", "hub"] });
    expect(rebase(typed, stored).changed).toEqual([]);
  });

  it("knows the refusal by the server's words", () => {
    expect(refusedMeanwhile("The transit days of this service were changed meanwhile. Nothing was saved: …")).toBe(true);
    expect(refusedMeanwhile("The planning share must be a whole number from 50 to 100 percent.")).toBe(false);
  });
});
