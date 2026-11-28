// Comparing what is stored with what is being saved, by value (Test Council S8-01).
//
// The stops, the load and the price of a consignment are kept in jsonb columns, and Postgres hands a
// jsonb object back with its keys in its own order (shorter keys first), never the order they were
// written in. Two objects with the same content then give different JSON text, so a comparison of
// the texts says "changed" for a value nobody touched. Everything read from a jsonb column is
// compared through `stableJson` (or `sameValue`): the keys sorted at every depth.

/** JSON text of `value` with the keys of every object in one fixed order; arrays keep their order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sorted(value));
}

/** True when the two hold the same content, the order of their keys aside (a key left out equals one not set). */
export const sameValue = (a: unknown, b: unknown): boolean => stableJson(a) === stableJson(b);

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  // A date is written as its text, as JSON.stringify writes it
  if (value instanceof Date) return value.toJSON();
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) out[key] = sorted(v);
  }
  return out;
}
