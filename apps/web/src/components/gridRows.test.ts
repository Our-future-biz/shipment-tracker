import { describe, expect, it, vi } from "vitest";
import { inOrder, rowSearch } from "./gridRows";

interface Row {
  ref: string;
  city: string;
}
const rows: Row[] = [
  { ref: "A2", city: "Železná Ruda" },
  { ref: "A10", city: "Praha" },
  { ref: "A1", city: "" },
];
const refs = (list: Row[]) => list.map((r) => r.ref);

describe("rowSearch", () => {
  it("finds a row by any cell, ignoring case and diacritics; no text finds every row", () => {
    const found = rowSearch<Row>([{ text: (r) => r.ref }, { text: (r) => r.city }]);
    expect(refs(rows.filter((r) => found(r, " zelezna ")))).toEqual(["A2"]);
    expect(refs(rows.filter((r) => found(r, "a1")))).toEqual(["A10", "A1"]);
    expect(refs(rows.filter((r) => found(r, "  ")))).toEqual(["A2", "A10", "A1"]);
  });

  it("never finds a text across two cells", () => {
    const found = rowSearch<Row>([{ text: (r) => r.ref }, { text: (r) => r.city }]);
    expect(rows.some((r) => found(r, "A10 Praha") || found(r, "A10Praha"))).toBe(false);
  });

  it("finds a row by what its column says matches", () => {
    const found = rowSearch<Row>([{ text: (r) => r.ref, matches: (r, q) => q === "old name" && r.ref === "A2" }]);
    expect(refs(rows.filter((r) => found(r, "old name")))).toEqual(["A2"]);
  });

  it("reads each row's cells once, however many letters are typed", () => {
    const text = vi.fn((r: Row) => r.city);
    const found = rowSearch<Row>([{ text }]);
    for (const q of ["p", "pr", "pra"]) rows.forEach((r) => found(r, q));
    expect(text).toHaveBeenCalledTimes(rows.length);
  });
});

describe("inOrder", () => {
  const compare = (a: Row, b: Row) => a.city.localeCompare(b.city);

  it("orders rows both ways, equal ones as they came, and leaves them as they are with no order", () => {
    expect(refs(inOrder(rows, null))).toEqual(["A2", "A10", "A1"]);
    expect(refs(inOrder(rows, { compare, descending: false }))).toEqual(["A1", "A10", "A2"]);
    expect(refs(inOrder(rows, { compare, descending: true }))).toEqual(["A2", "A10", "A1"]);
    expect(refs(inOrder(rows, { compare: () => 0, descending: true }))).toEqual(["A2", "A10", "A1"]);
  });

  it("puts rows with nothing to sort by last in both directions", () => {
    const empty = (r: Row) => !r.city;
    expect(refs(inOrder(rows, { compare, descending: false, empty }))).toEqual(["A10", "A2", "A1"]);
    expect(refs(inOrder(rows, { compare, descending: true, empty }))).toEqual(["A2", "A10", "A1"]);
  });
});
