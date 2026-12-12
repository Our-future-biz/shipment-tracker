import { APIError, middleware } from "encore.dev/api";
import { isBadIdError } from "./db/errors";

/**
 * An id in a request that is not a record's id names nothing: answered "not found", as an id of the right form
 * that names nothing is, and not as a server error (which in development carried the query's text).
 */
export const badIdGuard = middleware({ target: { expose: true } }, async (req, next) => {
  try {
    return await next(req);
  } catch (err) {
    if (isBadIdError(err)) throw APIError.notFound("No record has this id");
    throw err;
  }
});
