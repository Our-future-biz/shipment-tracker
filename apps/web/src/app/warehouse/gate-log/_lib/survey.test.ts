import { describe, expect, it } from "vitest";
import { pieceCount } from "./survey";

describe("pieceCount (WC-0355)", () => {
  it("caps a typed count at the record's colli", () => {
    expect(pieceCount("12", 10, 4)).toBe(10);
  });
  it("keeps a count within the colli and drops the fraction", () => {
    expect(pieceCount("7", 10, 4)).toBe(7);
    expect(pieceCount("3,9", 10, 4)).toBe(3);
  });
  it("turns a negative or emptied entry into 0", () => {
    expect(pieceCount("-3", 10, 4)).toBe(0);
    expect(pieceCount("", 10, null)).toBe(0);
    expect(pieceCount("  ", 10, 4)).toBe(0);
  });
  it("reads the figure in text typed with it, as the gate job's other number boxes do", () => {
    expect(pieceCount("3 ks", 10, 5)).toBe(3);
    expect(pieceCount("3a", 10, 5)).toBe(3);
  });
  it("keeps the recorded count when the text is no figure at all, so a slip never wipes it", () => {
    expect(pieceCount("abc", 10, 5)).toBe(5);
    expect(pieceCount("-", 10, 5)).toBe(5);
    expect(pieceCount("abc", 10, null)).toBe(0);
  });
  it("does not cap when the colli are unknown", () => {
    expect(pieceCount("12", 0, 4)).toBe(12);
  });
});
