import { describe, expect, it } from "vitest";
import { selectedRows } from "./selectedRows";

describe("selectedRows (SHP-0138)", () => {
  it("takes a ticked row the current search does not hold from the remembered copy", () => {
    const remembered = new Map([
      ["a", { id: "a", v: "old a" }],
      ["b", { id: "b", v: "old b" }],
    ]);
    const { rows, missing } = selectedRows(["a", "b", "c"], [{ id: "c", v: "c" }, { id: "a", v: "new a" }], remembered);
    // Loaded rows win (fresher), the rest come from memory, in the order ticked.
    expect(rows.map((r) => r.v)).toEqual(["new a", "old b", "c"]);
    expect(missing).toBe(0);
  });

  it("counts a key it has no record of", () => {
    expect(selectedRows(["x"], [], new Map()).missing).toBe(1);
  });
});
