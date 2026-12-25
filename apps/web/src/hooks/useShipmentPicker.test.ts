import { describe, expect, it } from "vitest";
import { nextOffset, offeredRows } from "./useShipmentPicker";

const page = (ids: string[], total: number) => ({ data: ids.map((id) => ({ id, jobNumber: `CZLCL${id}` })), pagination: { total } });

describe("the shipments offered for linking (fault 81)", () => {
  it("are read on until the last one", () => {
    expect(nextOffset([page(["1", "2"], 5)])).toBe(2);
    expect(nextOffset([page(["1", "2"], 5), page(["3", "4"], 5)])).toBe(4);
    expect(nextOffset([page(["1", "2"], 2)])).toBeUndefined();
    expect(nextOffset([page([], 9)])).toBeUndefined();
    expect(nextOffset([])).toBeUndefined();
  });

  it("leave out those on the master job, quotes, and one read twice", () => {
    const pages = [page(["1", "2"], 4), { data: [{ id: "2", jobNumber: "CZLCL2" }, { id: "3", jobNumber: "CZQ3" }, { id: "4", jobNumber: "CZLCL4" }] }];
    expect(offeredRows(pages, (s) => s.id !== "1").map((s) => s.id)).toEqual(["2", "4"]);
  });
});
