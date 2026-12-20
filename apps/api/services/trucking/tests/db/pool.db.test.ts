import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "../../db/db";

// The limits of lib/db/pool as the database itself has them on the connections the pool hands out - not the text the pool
// means to send: the limits once set with the connection never reached the server (Encore's connection layer drops
// them), and lib/tests/pool.test only proves what is sent. Trucking's pool also turns the query compiler (jit) off.
// Runs only under `encore test` (TRUCKING_DB_TESTS=1).

const settingsOfOneConnection = () =>
  db.transaction(async (tx) => {
    const show = async (name: string) => {
      const { rows } = await tx.execute<Record<string, string>>(sql.raw(`SHOW ${name}`));
      return rows[0]![name];
    };
    return { statement: await show("statement_timeout"), idleInTransaction: await show("idle_in_transaction_session_timeout"), jit: await show("jit") };
  });

describe.skipIf(!process.env.TRUCKING_DB_TESTS)("a pooled connection of a service's database", () => {
  it("has the time limits and no query compiler, on each connection the pool opens", async () => {
    // Several at once, so more than one connection of the pool is asked.
    const seen = await Promise.all(Array.from({ length: 3 }, settingsOfOneConnection));
    for (const settings of seen) expect(settings).toEqual({ statement: "1min", idleInTransaction: "1min", jit: "off" });
  });
});
