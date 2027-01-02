import { columnsFromLayout, knownColumns, parseColumnLayout, type SavedColumnLayout } from "@/components/gridLayout";

// The Master Jobs list got columns after people had saved theirs, and the grid puts a new one behind all the others,
// where nobody saw them. Once, they are moved to where the list has them; the rest of a saved layout stays as it is.

export const LIST_STORAGE_KEY = "master-jobs";
const PLACED_KEY = `${LIST_STORAGE_KEY}:columns-placed`;
/** Columns the list never had before. */
const ADDED = ["state", "costs", "marks", "nextDeadline"];
/** Columns it had, hidden unless picked, and shows since the same day. */
const SHOWN_SINCE = ["personInCharge", "etaWarehouse"];
const NEWER = [...ADDED, ...SHOWN_SINCE];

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

/**
 * Whether the layout is from before them: it knows none of the added ones, or the grid has since put them at its end.
 * There the two shown since were hidden by the list; in a later layout the user hid them, and they stay so.
 */
const fromBefore = (saved: SavedColumnLayout) => !saved.known?.includes("state") || ADDED.includes(saved.visible.at(-1) ?? "");

/** Places them in the layout kept in `store`, once. */
export function placeNewColumns(store: Pick<Storage, "getItem" | "setItem">, columns: { key: string; defaultVisible?: boolean }[]): void {
  if (store.getItem(PLACED_KEY) !== null) return;
  const saved = parseColumnLayout(store.getItem(`${LIST_STORAGE_KEY}:columns`), store.getItem(`${LIST_STORAGE_KEY}:columns-known`));
  if (saved) {
    const order = columns.map((c) => c.key);
    const shown = columnsFromLayout(saved, columns, ADDED);
    const back = fromBefore(saved) ? SHOWN_SINCE.filter((key) => order.includes(key) && !shown.includes(key)) : [];
    const visible = placeNewer([...shown, ...back], order);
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
