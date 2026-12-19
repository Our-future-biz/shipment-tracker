import pg from "pg";
import log from "encore.dev/log";

const LIMITS = ["SET statement_timeout = '60s'", "SET idle_in_transaction_session_timeout = '60s'"];

/**
 * Sends a new connection its settings; the pool waits for it before it hands the connection out. They cannot be given with
 * the connection itself: Encore's own connection layer drops what a connection starts with, silently (the limits above
 * were never in force until 19 Dec 2026). A database that refuses them is still used, without them.
 */
const prepare = (settings: string[]) => async (client: pg.ClientBase): Promise<void> => {
  try {
    await client.query(settings.join("; "));
  } catch (err) {
    log.warn("a database connection has no time limits: the database refused them", { error: err instanceof Error ? err.message : String(err) });
  }
};

/**
 * A connection lost while something uses it (the server ended a transaction left idle): whoever uses it gets an error from
 * its next query, and the pool throws the connection away. Unheard, this too would end the whole process.
 */
const lostInUse = (err: Error) => log.warn(err, "a database connection was lost while in use; its transaction was rolled back");

/**
 * The Postgres pool of a service's database, with limits so a stuck query or transaction fails
 * instead of holding the service: at most 10 connections (pg's default, written out); a request
 * that finds none free waits at most 10 s; one statement runs at most 60 s (a lock wait counts);
 * a transaction left open without a statement for 60 s is ended by the server.
 *
 * An idle connection the database drops (Postgres restarted, Docker or the machine slept) is an
 * "error" the pool raises with nobody waiting on it: unheard, Node ends the whole process and
 * every service with it. It is logged instead - the pool has thrown the connection away already
 * and opens a new one for the next query.
 *
 * `compileQueries: false` keeps Postgres from compiling a query before it runs it (its JIT). It does so when it guesses a
 * query is heavy; a report of many small sub-queries is guessed far too heavy, and the compiling takes longer than the
 * query: 1.2 s of 1.25 s in Trucking with 100,000 consignments (Owl Council 4, step 7).
 */
export function servicePool(connectionString: string, { compileQueries = true }: { compileQueries?: boolean } = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    onConnect: prepare(compileQueries ? LIMITS : [...LIMITS, "SET jit = off"]),
  });
  pool.on("error", (err) => log.warn(err, "an idle database connection was dropped; a new one is opened for the next query"));
  // The pool listens to an idle connection only: one in use needs a listener of its own.
  pool.on("acquire", (client) => client.on("error", lostInUse));
  pool.on("release", (_err, client) => client.off("error", lostInUse));
  return pool;
}
