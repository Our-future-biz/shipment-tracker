// The ticked rows of the Shipments list, as records. A tick stays when the search or page changes
// (preserveSelectedRowKeys), so a ticked shipment is not always among the rows loaded now: it is then
// taken from the copy remembered when it was ticked. Without that, "3 selected" exported only the one
// the current search held, with no word about the other two (SHP-0138).
export function selectedRows<T extends { id: string }>(
  keys: readonly React.Key[],
  current: readonly T[],
  remembered: ReadonlyMap<string, T>,
): { rows: T[]; missing: number } {
  const byId = new Map(current.map((row) => [row.id, row]));
  const rows: T[] = [];
  let missing = 0;
  for (const key of keys) {
    const row = byId.get(String(key)) ?? remembered.get(String(key));
    if (row) rows.push(row);
    else missing += 1;
  }
  return { rows, missing };
}

/** How many ticked shipments are read at once. */
const READ_AT_ONCE = 10;

/**
 * The ticked rows for a file that leaves the app: those the list holds as it shows them, the others read anew, as the
 * copy remembered may be old or its shipment deleted. One that no longer
 * exists is named in `gone`, one that could not be read is counted as missing.
 */
export async function rowsToExport<T extends { id: string }>(
  keys: readonly React.Key[],
  current: readonly T[],
  read: (id: string) => Promise<T | "gone" | undefined>,
): Promise<{ rows: T[]; gone: string[]; missing: number }> {
  const listed = new Set(current.map((row) => row.id));
  const away = keys.map(String).filter((id) => !listed.has(id));
  const anew = new Map<string, T>();
  const gone: string[] = [];
  for (let at = 0; at < away.length; at += READ_AT_ONCE) {
    const ids = away.slice(at, at + READ_AT_ONCE);
    (await Promise.all(ids.map(read))).forEach((row, i) => {
      if (row === "gone") gone.push(ids[i]!);
      else if (row) anew.set(ids[i]!, row);
    });
  }
  const { rows, missing } = selectedRows(keys, current, anew);
  return { rows, gone, missing: missing - gone.length };
}
