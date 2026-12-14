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
