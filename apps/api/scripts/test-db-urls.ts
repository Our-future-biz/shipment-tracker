import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// pnpm test:db:urls: the database suites that reach their test database by its address rather than through
// `encore test` (quotes' customer links, sales' follow-up tasks). Each suite skips itself when its address is
// empty, and `QUOTES_DB_URL=$(encore db conn-uri …)` in the script ignored the command's failure: with Encore
// not answering, the suites were skipped, the run passed with nothing tested and pnpm test:all showed green.
// Here the addresses are read first, and the run fails when one cannot be read or comes back empty.
//
//   tsx scripts/test-db-urls.ts <suite files or folders…>

/** The address each suite reads, and the Encore database it names. */
export const DB_URLS: Readonly<Record<string, string>> = { QUOTES_DB_URL: "quotes", SALES_DB_URL: "sales" };

/**
 * The test database addresses, read with `connUri` (one database's address). Throws, naming them, when any comes
 * back empty: its suites would be skipped and the run would pass.
 */
export function dbUrls(connUri: (database: string) => string): Record<string, string> {
  const urls = Object.fromEntries(Object.entries(DB_URLS).map(([name, database]) => [name, connUri(database).trim()]));
  const empty = Object.keys(urls).filter((name) => !urls[name]);
  if (empty.length) {
    throw new Error(`The database tests need ${empty.join(" and ")}: \`encore db conn-uri ${empty.map((name) => DB_URLS[name]).join("/")} --test --write\` answered nothing`);
  }
  return urls;
}

/** One test database's address, from Encore. Throws when Encore fails (its own message is printed). */
const encoreConnUri = (database: string): string =>
  execFileSync("encore", ["db", "conn-uri", database, "--test", "--write"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

function main(suites: string[]): number {
  if (suites.length === 0) throw new Error("Name the database suites to run");
  const run = spawnSync("vitest", ["run", ...suites], { stdio: "inherit", env: { ...process.env, ...dbUrls(encoreConnUri) } });
  if (run.error) throw run.error;
  return run.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
