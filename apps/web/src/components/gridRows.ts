import { fold } from "@/lib/fold";

// What a grid (AppGrid) does with its rows before it pages them: finds, orders and picks them.

interface SearchedColumn<T> {
  text: (row: T) => string;
  /** Finds the row by a text its cell does not hold as such (a reference typed with other letters). */
  matches?: (row: T, query: string) => boolean;
}

/**
 * The grid's search over these columns: a row is found when any of its cells holds the text, ignoring case and
 * diacritics. Each row's folded text is kept, so with thousands of rows only the first letter typed reads them all.
 */
export function rowSearch<T extends object>(columns: readonly SearchedColumn<T>[]): (row: T, query: string) => boolean {
  const texts = new WeakMap<T, string>();
  const matchers = columns.flatMap((c) => (c.matches ? [c.matches] : []));
  return (row, query) => {
    const q = fold(query.trim());
    if (!q) return true;
    let text = texts.get(row);
    if (text === undefined) {
      // One cell a line: what is typed holds no line break, so it is never found across two cells.
      text = columns.map((c) => fold(String(c.text(row)))).join("\n");
      texts.set(row, text);
    }
    return text.includes(q) || matchers.some((matches) => matches(row, query));
  };
}

export interface RowOrder<T> {
  compare: (a: T, b: T) => number;
  descending: boolean;
  /** Rows with nothing to sort by: last in both directions. */
  empty?: (row: T) => boolean;
}

/** The rows in this order (equal ones as they came), or as they came with none. */
export function inOrder<T>(rows: readonly T[], order: RowOrder<T> | null): T[] {
  if (!order) return [...rows];
  const { compare, descending, empty } = order;
  const dir = descending ? -1 : 1;
  const sorted = (list: readonly T[]) =>
    list
      .map((r, i) => ({ r, i }))
      .sort((a, b) => compare(a.r, b.r) * dir || a.i - b.i)
      .map((x) => x.r);
  if (!empty) return sorted(rows);
  return [...sorted(rows.filter((r) => !empty(r))), ...rows.filter((r) => empty(r))];
}
