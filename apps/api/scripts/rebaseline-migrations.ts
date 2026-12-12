import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";

// Moves databases that ran the old migrations onto the baselines (December 2026). Each service's migrations were
// replaced by one file, 0000_baseline.sql, that builds the same database. A database that ran the old ones
// records in schema_migrations the index of the last one it ran (for example 120 for shipments). Encore would
// read that as "everything up to 120 applied" and skip every migration added later up to that number, so each
// such database must record 0 (the baseline) instead. Its tables and data stay as they are.
// Trucking's 0001 and 0002 ran on some databases before the squash as 0040 and 0041 (the same files): such a
// database records 1 or 2 instead, so Encore does not run them again.
//
//   pnpm --filter api migrations:rebaseline                    local databases: show what would change
//   pnpm --filter api migrations:rebaseline --apply            local databases: change them
//   pnpm --filter api migrations:rebaseline --env=staging      a cloud environment (CLI signed in to the owning account)
//
// Run it with the code of the squash checked out and the app NOT running on the old code: old code started on
// a database that records 0 would run its migrations 1… again and fail on tables that exist.

/**
 * Each database (its Encore name), its service folder, the index of the last old migration, and the old
 * migrations after it that now follow the baseline under a new index (old index → new index).
 */
export const DATABASES: readonly { db: string; service: string; oldLast: number; renumbered?: Readonly<Record<number, number>> }[] = [
  { db: "auth", service: "auth", oldLast: 26 },
  { db: "automation", service: "automation", oldLast: 2 },
  { db: "customers", service: "customers", oldLast: 43 },
  { db: "fx", service: "fx", oldLast: 4 },
  { db: "holidays", service: "holidays", oldLast: 2 },
  { db: "invoicing", service: "invoicing", oldLast: 44 },
  { db: "loadingPlanner", service: "loadingPlanner", oldLast: 5 },
  { db: "quotes", service: "quotes", oldLast: 19 },
  { db: "sales", service: "sales", oldLast: 6 },
  { db: "shipments", service: "shipments", oldLast: 120 },
  { db: "tariffs", service: "tariffs", oldLast: 5 },
  { db: "trucking", service: "trucking", oldLast: 39, renumbered: { 40: 1, 41: 2 } },
  { db: "warehouse_basic", service: "warehouse", oldLast: 4 },
  { db: "warehouse", service: "warehouseConcept", oldLast: 34 },
];

export type Verdict =
  | { action: "rebaseline"; from: number; to: number }
  | { action: "none"; why: string }
  | { action: "refuse"; why: string };

/**
 * What to do with one database, from its schema_migrations row (null: no row, or no table), the baseline's
 * tables it lacks and the service's renumbered old migrations. Pure.
 */
export function verdict(
  row: { version: number; dirty: boolean } | null,
  oldLast: number,
  missingTables: string[],
  renumbered: Readonly<Record<number, number>> = {},
): Verdict {
  if (!row) return { action: "none", why: "no migrations recorded: Encore will run the baseline" };
  if (row.dirty) return { action: "refuse", why: `a migration failed half-way (version ${row.version}, dirty): repair it by hand first` };
  if (missingTables.length) {
    return { action: "refuse", why: `tables of the baseline are missing (${missingTables.slice(0, 3).join(", ")}${missingTables.length > 3 ? ", …" : ""}): reset this database instead` };
  }
  if (row.version === 0) return { action: "none", why: "already on the baseline" };
  // A renumbered migration's new index, with the baseline's tables there: the database is on the new chain (an old
  // database that ran only that many old migrations lacks them).
  if (Object.values(renumbered).includes(row.version)) return { action: "none", why: `already on the baseline and its migrations up to ${row.version}` };
  if (row.version === oldLast) return { action: "rebaseline", from: row.version, to: 0 };
  const to = renumbered[row.version];
  if (to !== undefined) return { action: "rebaseline", from: row.version, to };
  if (row.version < oldLast) {
    return { action: "refuse", why: `it ran the old migrations only up to ${row.version} of ${oldLast}: run the code from before the squash once, so it reaches ${oldLast}, then run this again` };
  }
  return { action: "refuse", why: `it records ${row.version}, after the last old migration (${oldLast}): a migration from another branch? Check it by hand` };
}

/** The tables the baseline creates, from its drizzle snapshot ("public.app_user" → "app_user"). */
function baselineTables(service: string): string[] {
  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const snapshot = JSON.parse(readFileSync(path.join(apiRoot, "services", service, "db/migrations/meta/0000_snapshot.json"), "utf8")) as { tables: Record<string, { name: string; schema: string }> };
  return Object.values(snapshot.tables).map((t) => t.name);
}

/** A database's address: from Encore, or for a test run from REBASELINE_URLS (a JSON object of name → address). */
function connUri(db: string, env: string | undefined): string {
  const override = process.env.REBASELINE_URLS ? (JSON.parse(process.env.REBASELINE_URLS) as Record<string, string>)[db] : undefined;
  if (override) return override;
  const args = ["db", "conn-uri", db, ...(env ? [`--env=${env}`, "--write"] : [])];
  return execFileSync("encore", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const env = process.argv.find((a) => a.startsWith("--env="))?.slice("--env=".length);
  const where = env ? `environment "${env}"` : "local databases";
  console.log(`${apply ? "Re-baselining" : "Checking (dry run, add --apply to change)"} ${where}.\n`);

  let refused = 0;
  for (const { db, service, oldLast, renumbered } of DATABASES) {
    const client = new pg.Client({ connectionString: connUri(db, env) });
    await client.connect();
    try {
      const hasTable = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok`)).rows[0].ok as boolean;
      const rows = hasTable ? (await client.query(`SELECT version, dirty FROM schema_migrations`)).rows : [];
      if (rows.length > 1) {
        refused++;
        console.log(`  ${db.padEnd(16)} REFUSED  schema_migrations has ${rows.length} rows (expected one)`);
        continue;
      }
      const row = rows[0] ? { version: Number(rows[0].version), dirty: Boolean(rows[0].dirty) } : null;
      const tables = baselineTables(service);
      const present = new Set((await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).rows.map((r) => r.tablename as string));
      const missing = row ? tables.filter((t) => !present.has(t)) : [];
      const v = verdict(row, oldLast, missing, renumbered);
      if (v.action === "refuse") {
        refused++;
        console.log(`  ${db.padEnd(16)} REFUSED  ${v.why}`);
      } else if (v.action === "none") {
        console.log(`  ${db.padEnd(16)} ok       ${v.why}`);
      } else if (!apply) {
        console.log(`  ${db.padEnd(16)} would    record ${v.to} instead of ${v.from}`);
      } else {
        await client.query("BEGIN");
        const done = await client.query(`UPDATE schema_migrations SET version = $2, dirty = false WHERE version = $1 AND NOT dirty`, [v.from, v.to]);
        if (done.rowCount !== 1) {
          await client.query("ROLLBACK");
          refused++;
          console.log(`  ${db.padEnd(16)} REFUSED  schema_migrations changed while running: nothing written`);
          continue;
        }
        await client.query("COMMIT");
        console.log(`  ${db.padEnd(16)} done     records ${v.to} instead of ${v.from}`);
      }
    } finally {
      await client.end();
    }
  }
  if (refused) {
    console.error(`\n${refused} database(s) refused: nothing was changed in them. See the reasons above.`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
