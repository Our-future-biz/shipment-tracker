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
 * Runs `work`, one whole transaction, again (twice at most) when Postgres rolled it back to break a deadlock: nothing
 * of it was written then. The safety net; one order of the locks is what keeps two writes apart.
 */
export async function againOnDeadlock<T>(work: () => Promise<T>): Promise<T> {
  for (let left = 2; ; left--) {
    try {
      return await work();
    } catch (err) {
      if (left === 0 || !isDeadlock(err)) throw err;
    }
  }
}

/**
 * Postgres refused a text that is not a uuid in a uuid column (22P02): an id out of a request that names no
 * record. The driver's error may sit several causes deep (the query builder wraps it), so the causes are
 * looked through, and the message must name the uuid type (22P02 is any text that is not its column's type).
 */
export const isBadIdError = (err: unknown): boolean =>
  causesOf(err).some((e) => e.code === "22P02" && typeof e.message === "string" && e.message.includes("type uuid"));

/** The error and its causes, the outermost first. */
function causesOf(err: unknown): { code?: unknown; message?: unknown }[] {
  const out: { code?: unknown; message?: unknown }[] = [];
  for (let e = err; e && typeof e === "object" && out.length < 5; e = (e as { cause?: unknown }).cause) out.push(e);
  return out;
}

/**
 * Why Postgres could not take a value out of a request, for the caller, or null for any other error: the character
 * NUL in a text (22021, 22P05), a number too large for its column (22003), a text where a number or another kind of
 * value goes (22P02; a uuid: isBadIdError). The value itself is not named.
 */
export function badValueRefusal(err: unknown): string | null {
  for (const { code } of causesOf(err)) {
    if (code === "22021" || code === "22P05") return "A text holds a character that can't be saved (NUL): take it out and try again";
    if (code === "22003") return "A number is too large to be saved";
    if (code === "22P02") return "A value is not of the kind its field takes, such as a text or a decimal where a whole number goes";
  }
  return null;
}

/**
 * A failed query's error without its SQL and the values it carried (the query builder writes both in the message,
 * and Encore writes the message to the log): what Postgres said, but where that itself quotes a value (class 22).
 * Any other error is answered as it is.
 */
export function withoutQueryText(err: unknown): unknown {
  if (!(err instanceof Error) || !causesOf(err).some((e) => typeof e.message === "string" && e.message.includes("Failed query:"))) return err;
  const said = causesOf(err).find((e) => typeof e.code === "string");
  const reason = said && !String(said.code).startsWith("22") && !String(said.message).includes("Failed query:") ? `: ${String(said.message)}` : "";
  const clean = new Error(`A database query failed (${said ? String(said.code) : "no code"})${reason}`);
  const frames = (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  clean.stack = [`Error: ${clean.message}`, ...frames].join("\n");
  return clean;
}
