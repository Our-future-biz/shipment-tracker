import { APIError, middleware } from "encore.dev/api";
import { badValueRefusal, isBadIdError, withoutQueryText } from "./db/errors";

/**
 * An id in a request that is not a record's id names nothing: answered "not found", as an id of the right form
 * that names nothing is, and not as a server error (which in development carried the query's text). A value the
 * database can't take is refused with the reason, and any other failed query goes on to the log and the answer
 * without its SQL and values: they are people's names and phone numbers (MJ30-3386). On every endpoint, the internal
 * ones too: their errors are logged as well, and their refusal is the answer of the service that asked.
 */
export const badIdGuard = middleware(async (req, next) => {
  try {
    return await next(req);
  } catch (err) {
    if (isBadIdError(err)) throw APIError.notFound("No record has this id");
    const refusal = badValueRefusal(err);
    if (refusal) throw APIError.invalidArgument(refusal);
    throw withoutQueryText(err);
  }
});
