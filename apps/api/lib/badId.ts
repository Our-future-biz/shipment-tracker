/**
 * Whether an error is Postgres refusing a text that is not a uuid in a uuid column (22P02): an id out of a
 * request's address that names no record. The driver's error may be wrapped (the query builder's is), so the
 * causes are looked through.
 */
export function isBadIdError(err: unknown): boolean {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, message } = e as { code?: unknown; message?: unknown };
    if (code === "22P02" && typeof message === "string" && message.includes("type uuid")) return true;
  }
  return false;
}
