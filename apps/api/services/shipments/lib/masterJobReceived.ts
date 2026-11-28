// A Master Job's Warehouse Received day and its houses whose warehouse work is in Warehouse Concept
// (Owl Council 2, L9: such a house's day is set at its own gate, never copied from the Master Job).
// Test Council S5-11: once one switched house had its own day, every save of the Master Job's day was
// refused - emptying it too, which is what the refusal told the user to do. Pure.

type House = { id: string; jobNumber: string; warehouseReceivedDate: string | null };

/**
 * What a save of the Master Job's Warehouse Received (`value`; null or "" clears it) does about its
 * switched houses:
 * - a day: refused for each switched house that holds another day (`fenced`) - as before;
 * - a clear: goes through, and the switched houses are left out of the write (`keep`), so each keeps
 *   the day its own gate set.
 */
export function receivedDayFence(houses: readonly House[], switched: ReadonlySet<string>, value: string | null | undefined): { fenced: House[]; keep: Set<string> } {
  const day = value ?? "";
  if (!day) return { fenced: [], keep: new Set(houses.filter((h) => switched.has(h.id)).map((h) => h.id)) };
  return { fenced: houses.filter((h) => switched.has(h.id) && (h.warehouseReceivedDate ?? "") !== day), keep: new Set() };
}
