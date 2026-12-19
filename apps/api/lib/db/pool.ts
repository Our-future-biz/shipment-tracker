import pg from "pg";
import log from "encore.dev/log";

/** Waited for by the pool before the connection is handed out. A database that refuses it is only slower. */
async function noCompiling(client: pg.ClientBase): Promise<void> {
  try {
    await client.query("SET jit = off");
  } catch (err) {
    log.warn("the database kept compiling its queries", { error: err instanceof Error ? err.message : String(err) });
  }
}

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
 * query: 1.2 s of 1.25 s in Trucking with 100,000 consignments (Owl Council 4, step 7). It is sent once connected:
 * Encore's own connection layer drops the settings a connection starts with.
 */
export function servicePool(connectionString: string, { compileQueries = true }: { compileQueries?: boolean } = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 60_000,
    idle_in_transaction_session_timeout: 60_000,
    ...(compileQueries ? {} : { onConnect: noCompiling }),
  });
  pool.on("error", (err) => log.warn(err, "an idle database connection was dropped; a new one is opened for the next query"));
  return pool;
}
