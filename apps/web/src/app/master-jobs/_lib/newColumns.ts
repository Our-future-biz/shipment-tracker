import { columnsFromLayout, knownColumns, parseColumnLayout } from "@/components/gridLayout";

// The Master Jobs list got columns after people had saved theirs, and the grid puts a new one behind all the others,
// where nobody saw them. Once, they are moved to where the list has them; the rest of a saved layout stays as it is.

export const LIST_STORAGE_KEY = "master-jobs";
const PLACED_KEY = `${LIST_STORAGE_KEY}:columns-placed`;
const NEWER = ["state", "costs", "marks", "nextDeadline", "personInCharge", "etaWarehouse"];

/** `visible` with the newer columns at its end put where `order`, the list's own, has them. One the user moved elsewhere stays. */
export function placeNewer(visible: readonly string[], order: readonly string[]): string[] {
  let end = visible.length;
  while (end > 0 && NEWER.includes(visible[end - 1]!)) end--;
  const placed = visible.slice(0, end);
  const moving = visible.slice(end).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const key of moving) {
    const before = order.slice(0, order.indexOf(key));
    placed.splice(Math.max(-1, ...before.map((k) => placed.indexOf(k))) + 1, 0, key);
  }
  return placed;
}

/** Places them in the layout kept in `store`, once. */
export function placeNewColumns(store: Pick<Storage, "getItem" | "setItem">, columns: { key: string; defaultVisible?: boolean }[]): void {
  if (store.getItem(PLACED_KEY) !== null) return;
  const saved = parseColumnLayout(store.getItem(`${LIST_STORAGE_KEY}:columns`), store.getItem(`${LIST_STORAGE_KEY}:columns-known`));
  if (saved) {
    const visible = placeNewer(columnsFromLayout(saved, columns), columns.map((c) => c.key));
    store.setItem(`${LIST_STORAGE_KEY}:columns`, JSON.stringify(visible));
    store.setItem(`${LIST_STORAGE_KEY}:columns-known`, JSON.stringify(knownColumns(saved.known, columns)));
  }
  store.setItem(PLACED_KEY, "1");
}

/** The same in this browser, before the grid reads its layout. */
export function placeNewColumnsHere(columns: { key: string; defaultVisible?: boolean }[]): void {
  try {
    if (typeof window !== "undefined") placeNewColumns(window.localStorage, columns);
  } catch {
    // Storage blocked or full: the columns stay where the grid puts them.
  }
}
