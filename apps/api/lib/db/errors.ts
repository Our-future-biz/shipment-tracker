// Postgres errors as drizzle surfaces them: drizzle wraps the driver's error, so the SQLSTATE
// code is on `cause` (and on the error itself when a query runs on the bare driver).

const sqlState = (err: unknown): string | undefined => {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return typeof code === "string" ? code : undefined;
};

/** A unique constraint or unique index refused the write. */
export const isUniqueViolation = (err: unknown): boolean => sqlState(err) === "23505";

/** The constraint or index a refused write broke, by its name in the schema; undefined when Postgres names none. */
export const constraintOf = (err: unknown): string | undefined => {
  const e = err as { constraint?: unknown; cause?: { constraint?: unknown } } | null;
  const name = e?.constraint ?? e?.cause?.constraint;
  return typeof name === "string" ? name : undefined;
};

/** An EXCLUDE constraint refused the write (e.g. two bookings of one dock at once). */
export const isExclusionViolation = (err: unknown): boolean => sqlState(err) === "23P01";

/** Postgres broke a deadlock by aborting this statement (40P01): the other side got there. */
export const isDeadlock = (err: unknown): boolean => sqlState(err) === "40P01";

/**
 * Postgres refused a text that is not a uuid in a uuid column (22P02): an id out of a request that names no
 * record. The driver's error may sit several causes deep (the query builder wraps it), so the causes are
 * looked through, and the message must name the uuid type (22P02 is any text that is not its column's type).
 */
export const isBadIdError = (err: unknown): boolean => {
  for (let e = err, depth = 0; e && typeof e === "object" && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, message } = e as { code?: unknown; message?: unknown };
    if (code === "22P02" && typeof message === "string" && message.includes("type uuid")) return true;
  }
  return false;
};
