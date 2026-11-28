import { describe, expect, it } from "vitest";
import { sameValue, stableJson } from "../lib/sameValue";

// Test Council S8-01: a jsonb column hands an object back with its keys in Postgres' own order, so
// what is stored and what is being saved are compared by value, never as text.
describe("sameValue", () => {
  const typed = { siteId: null, name: "Alfa s.r.o.", street: "Dlouhá 1", postcode: "11000", city: "Praha", country: "CZ", notes: "" };
  // As Postgres reads it back: shorter keys first
  const stored = { city: "Praha", name: "Alfa s.r.o.", notes: "", siteId: null, street: "Dlouhá 1", country: "CZ", postcode: "11000" };

  it("the same content in another key order is the same - where plain JSON text is not", () => {
    expect(JSON.stringify(typed)).not.toBe(JSON.stringify(stored));
    expect(sameValue(typed, stored)).toBe(true);
    expect(stableJson(typed)).toBe(stableJson(stored));
  });

  it("a changed value is seen, at any depth", () => {
    expect(sameValue(typed, { ...stored, notes: "Gate 4" })).toBe(false);
    expect(sameValue({ lines: [{ code: "FREIGHT", amount: 100 }] }, { lines: [{ amount: 101, code: "FREIGHT" }] })).toBe(false);
    expect(sameValue({ lines: [{ code: "FREIGHT", amount: 100 }] }, { lines: [{ amount: 100, code: "FREIGHT" }] })).toBe(true);
  });

  it("the order of a list still counts, and null is not an empty text", () => {
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue({ a: null }, { a: "" })).toBe(false);
    expect(sameValue(null, null)).toBe(true);
  });

  it("a key left out equals one not set, and a date reads as its text", () => {
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameValue({ at: new Date("2026-12-01T10:00:00Z") }, { at: "2026-12-01T10:00:00.000Z" })).toBe(true);
  });
});
