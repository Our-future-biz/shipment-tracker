import type { ColumnsType } from "antd/es/table";

// The sort of a table that pages its rows itself (components/DataTable): which column it is by, the rows
// in that order, the arrow in its title, and the view a list was left in. Pure, but for that memory.

export type Compare<T> = (a: T, b: T) => number;

export interface SortChoice<T> {
  /** The column's key; undefined for a column without one, which is then sorted by the `compare` it had. */
  key: string | undefined;
  compare: Compare<T> | null;
  descending: boolean;
}

interface SortableColumn {
  key?: unknown;
  dataIndex?: unknown;
  sorter?: unknown;
  defaultSortOrder?: unknown;
  children?: unknown;
}

/** A column's own compare function, as antd's `sorter` may carry it. */
export function compareOf<T>(sorter: unknown): Compare<T> | null {
  if (typeof sorter === "function") return sorter as Compare<T>;
  if (sorter && typeof sorter === "object" && typeof (sorter as { compare?: unknown }).compare === "function") return (sorter as { compare: Compare<T> }).compare;
  return null;
}

/** A column's `key`, else a plain `dataIndex`. */
export function columnKeyOf(column: unknown): string | undefined {
  const col = column as SortableColumn | undefined;
  if (typeof col?.key === "string" || typeof col?.key === "number") return String(col.key);
  return typeof col?.dataIndex === "string" ? col.dataIndex : undefined;
}

const childrenOf = (column: SortableColumn): SortableColumn[] | null => (Array.isArray(column.children) ? (column.children as SortableColumn[]) : null);
const flat = (columns: readonly SortableColumn[]): SortableColumn[] => columns.flatMap((c) => childrenOf(c) ?? [c]);

/**
 * The sort that applies: the one the user chose while its column is shown, else the column shown as the
 * list's default order (`defaultSortOrder`), else none. The compare is always the column's own as it is now.
 */
export function chosenSort<T>(sort: SortChoice<T> | null, columns: ColumnsType<T> | undefined): SortChoice<T> | null {
  if (sort && sort.key === undefined) return sort;
  const all = flat((columns ?? []) as SortableColumn[]);
  if (sort) {
    const compare = compareOf<T>(all.find((c) => columnKeyOf(c) === sort.key)?.sorter);
    if (compare) return { ...sort, compare };
  }
  const byDefault = all.find((c) => c.defaultSortOrder && columnKeyOf(c) !== undefined && compareOf(c.sorter));
  return byDefault ? { key: columnKeyOf(byDefault), compare: compareOf<T>(byDefault.sorter), descending: byDefault.defaultSortOrder === "descend" } : null;
}

/** The rows in the order of `sort`; as they came without one. */
export function orderedBy<T>(rows: readonly T[], sort: SortChoice<T> | null): readonly T[] {
  const compare = sort?.compare;
  if (!compare) return rows;
  return [...rows].sort((a, b) => (sort.descending ? -1 : 1) * compare(a, b));
}

/** The columns with the arrow on the sorted one only. A column without a key is left to antd, and so is every arrow then. */
export function withSortOrder<T>(columns: ColumnsType<T>, sort: SortChoice<T> | null): ColumnsType<T> {
  const all = flat(columns as SortableColumn[]);
  if (all.some((c) => c.sorter && columnKeyOf(c) === undefined)) return columns;
  const mark = (column: SortableColumn): SortableColumn => {
    const children = childrenOf(column);
    if (children) return { ...column, children: children.map(mark) };
    if (!column.sorter || "sortOrder" in column) return column;
    return { ...column, sortOrder: sort && columnKeyOf(column) === sort.key ? (sort.descending ? "descend" : "ascend") : null } as SortableColumn;
  };
  return (columns as SortableColumn[]).map(mark) as ColumnsType<T>;
}

export interface LeftView {
  page: number;
  pageSize: number;
  sort: { key: string; descending: boolean } | null;
}

// As each list was left, until the app is loaded again: { rememberKey: view }.
const leftViews = new Map<string, LeftView & { of: string }>();
const listOf = (resetKey: unknown) => JSON.stringify(resetKey) ?? "";

export function rememberView(rememberKey: string, resetKey: unknown, view: LeftView): void {
  leftViews.set(rememberKey, { ...view, of: listOf(resetKey) });
}

/** The view a list was left in; of another result set only its sort and rows per page. */
export function leftView(rememberKey: string | undefined, resetKey: unknown): LeftView | null {
  const left = rememberKey ? leftViews.get(rememberKey) : undefined;
  if (!left) return null;
  return { page: left.of === listOf(resetKey) ? left.page : 1, pageSize: left.pageSize, sort: left.sort };
}
