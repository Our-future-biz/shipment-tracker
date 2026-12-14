import { describe, expect, it } from "vitest";
import { pageInRange } from "./customerTable";

describe("pageInRange", () => {
  it("keeps a page that still has rows", () => {
    expect(pageInRange(2, 16, 15)).toBe(2);
    expect(pageInRange(1, 15, 15)).toBe(1);
  });

  it("falls back to the last page when the list got shorter under it (CDB#11)", () => {
    // The only row of page 2 was deleted: 15 rows left, one page.
    expect(pageInRange(2, 15, 15)).toBe(1);
    expect(pageInRange(5, 31, 15)).toBe(3);
  });

  it("is page 1 for an empty list", () => {
    expect(pageInRange(3, 0, 15)).toBe(1);
  });

  it("uses the customer tables' page size by default", () => {
    expect(pageInRange(2, 15)).toBe(1);
    expect(pageInRange(2, 16)).toBe(2);
  });
});
