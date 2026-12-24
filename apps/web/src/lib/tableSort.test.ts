import { describe, expect, it } from "vitest";
import { chosenSort, leftView, orderedBy, rememberView, withSortOrder, type SortChoice } from "./tableSort";
import type { ColumnsType } from "antd/es/table";

interface Row {
  n: number;
  s: string;
}
const byN = (a: Row, b: Row) => a.n - b.n;
const byS = (a: Row, b: Row) => a.s.localeCompare(b.s);
const rows: Row[] = [{ n: 2, s: "a" }, { n: 1, s: "c" }, { n: 3, s: "b" }];
const plain: ColumnsType<Row> = [{ key: "n", title: "N", sorter: byN }, { dataIndex: "s", title: "S", sorter: byS }, { key: "x", title: "X" }];
const withDefault: ColumnsType<Row> = [{ ...plain[0]!, defaultSortOrder: "ascend" }, plain[1]!];
const chosen = (key: string | undefined, descending = false): SortChoice<Row> => ({ key, descending, compare: byN });

describe("the sort of a table", () => {
  it("sorts all the rows by the chosen column, and leaves them as they came without one", () => {
    expect(orderedBy(rows, chosenSort(chosen("n", true), plain)).map((r) => r.n)).toEqual([3, 2, 1]);
    expect(orderedBy(rows, chosenSort(chosen("s"), plain)).map((r) => r.s)).toEqual(["a", "b", "c"]);
    expect(orderedBy(rows, chosenSort<Row>(null, plain))).toBe(rows);
  });

  it("no longer sorts by a column that was hidden", () => {
    expect(chosenSort(chosen("n"), [plain[1]!])).toBeNull();
  });

  it("falls back to the list's default order, with its arrow", () => {
    const sort = chosenSort<Row>(null, withDefault);
    expect(sort?.key).toBe("n");
    expect(withSortOrder(withDefault, sort).map((c) => c.sortOrder)).toEqual(["ascend", null]);
  });

  it("marks the sorted column only, and nothing where a sorted column has no key", () => {
    expect(withSortOrder(plain, chosenSort(chosen("s", true), plain)).map((c) => c.sortOrder)).toEqual([null, "descend", undefined]);
    const keyless: ColumnsType<Row> = [{ title: "N", sorter: byN }];
    expect(withSortOrder(keyless, chosen(undefined))).toBe(keyless);
  });
});

describe("a list as it was left", () => {
  it("comes back on its page, and on the first one when it lists something else", () => {
    rememberView("t", "to_bill|", { page: 3, pageSize: 100, sort: { key: "n", descending: true } });
    expect(leftView("t", "to_bill|")).toEqual({ page: 3, pageSize: 100, sort: { key: "n", descending: true } });
    expect(leftView("t", "all|")?.page).toBe(1);
    expect(leftView("other", "")).toBeNull();
    expect(leftView(undefined, "")).toBeNull();
  });
});
