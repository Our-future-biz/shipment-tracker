import { ICON_BTN } from "@/styles/ui";
import { fold, foldIncludes } from "@/lib/fold";

// "Filter by column" rows shared by the app's grids (AppGrid, the Customer Database list, the Invoicing queue):
// each row keeps the rows whose cell in `key` contains `value`, ignoring case and diacritics; on an exact column
// (a fixed set of values) the cell must equal it. A row has its own id, so removing one in the middle never
// shifts what the others show.

export interface GridFilter {
  id: string;
  key: string;
  value: string;
}

/** A column a filter can be set on; with `options` its value is picked from them instead of typed. */
export interface GridFilterColumn {
  key: string;
  title: string;
  options?: readonly string[];
}

let lastId = 0;
/** A new id for a filter row (unique within the page). */
export const newFilterId = () => `f${++lastId}`;

/** A filter row from a stored or URL `{ key, value }`. */
export const withFilterId = (f: { key: string; value: string }): GridFilter => ({ id: newFilterId(), key: f.key, value: f.value });

/**
 * The filter rows a grid kept for the browser tab, each with a new id: the ids start again with the page, so a
 * kept "f1" was also the next new row's, and the two were then edited and removed as one (MJ30-0205).
 */
export function keptGridFilters(json: string | null): GridFilter[] | null {
  try {
    const kept: unknown = JSON.parse(json ?? "null");
    if (!Array.isArray(kept)) return null;
    return kept.filter((f): f is GridFilter => typeof f?.key === "string" && typeof f?.value === "string").map(withFilterId);
  } catch {
    return null;
  }
}

/** The rows that narrow anything: a column chosen and a value typed. */
export const activeGridFilters = <F extends { key: string; value: string }>(filters: readonly F[]): F[] =>
  filters.filter((f) => f.key && f.value.trim());

/** The filters as stored (templates, URL): key and trimmed value, without the row ids. */
export const storedGridFilters = (filters: readonly { key: string; value: string }[]) =>
  activeGridFilters(filters).map((f) => ({ key: f.key, value: f.value.trim() }));

/**
 * Whether a row passes every active filter; `cellText` gives the row's text in a column. Columns for which
 * `isExact` says yes must equal the value (still ignoring case and diacritics), so "Invoiced" keeps no "Not Invoiced".
 * `alsoMatches`: finds a row by a value its cell does not hold as such (a reference typed with other letters).
 */
export function matchesGridFilters<T>(
  row: T,
  filters: readonly { key: string; value: string }[],
  cellText: (row: T, key: string) => string,
  isExact?: (key: string) => boolean,
  alsoMatches?: (row: T, key: string, value: string) => boolean,
): boolean {
  return activeGridFilters(filters).every((f) => {
    const text = cellText(row, f.key);
    return isExact?.(f.key) ? fold(text) === fold(f.value.trim()) : foldIncludes(text, f.value) || (alsoMatches?.(row, f.key, f.value) ?? false);
  });
}

/** The grid toolbar's square icon button. */
// The app's icon button (styles/ui.ts), as every list page's toolbar has it.
export const TOOLBAR_BUTTON_CLASS = `${ICON_BTN} p-0`;
