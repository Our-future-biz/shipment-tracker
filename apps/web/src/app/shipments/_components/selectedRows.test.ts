import { describe, expect, it, vi } from "vitest";
import { rowsToExport, selectedRows } from "./selectedRows";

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

describe("rowsToExport", () => {
  it("reads a ticked row the list doesn't hold anew, in the order ticked, and tells one that is gone from one that can't be read", async () => {
    const read = vi.fn(async (id: string) => (id === "deleted" ? ("gone" as const) : id === "failed" ? undefined : { id, v: "read" }));
    const { rows, gone, missing } = await rowsToExport(["a", "deleted", "failed", "b"], [{ id: "b", v: "listed" }], read);
    expect(rows).toEqual([{ id: "a", v: "read" }, { id: "b", v: "listed" }]);
    expect(gone).toEqual(["deleted"]);
    expect(missing).toBe(1);
    expect(read.mock.calls.map(([id]) => id)).toEqual(["a", "deleted", "failed"]);
  });

  it("reads every one of many", async () => {
    const keys = Array.from({ length: 25 }, (_, i) => `s${i}`);
    const { rows, missing } = await rowsToExport(keys, [], async (id) => ({ id }));
    expect(rows.map((r) => r.id)).toEqual(keys);
    expect(missing).toBe(0);
  });
});
