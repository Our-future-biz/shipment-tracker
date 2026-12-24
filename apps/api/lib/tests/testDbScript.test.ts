import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DB_URLS, dbUrls } from "../../scripts/test-db-urls";

// Test Council S6-10: "every test suite in one command" (pnpm test:all, and the Monday run built on it) left out the
// quotes and sales database suites, so a fault there was never reported. Every folder that holds a *.db.test.ts file
// must be named by the test:db scripts; a new database suite in a new folder fails here until it is added.

const api = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = join(api, "..", "..");

function dbTestFolders(dir: string, out = new Set<string>()): Set<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "encore.gen" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) dbTestFolders(path, out);
    else if (name.endsWith(".db.test.ts")) out.add(relative(api, dir).split("\\").join("/"));
  }
  return out;
}

describe("the database test run", () => {
  const scripts = (JSON.parse(readFileSync(join(api, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  const run = `${scripts["test:db"] ?? ""} ${scripts["test:db:urls"] ?? ""}`;

  it("names every folder that holds a database test", () => {
    const folders = [...dbTestFolders(join(api, "services"))].sort();
    expect(folders.length).toBeGreaterThan(0);
    expect(folders.filter((f) => !run.split(" ").some((arg) => arg === f || arg.startsWith(`${f}/`)))).toEqual([]);
  });

  it("switches on every suite's own gate, and runs the suites that need a database address", () => {
    for (const gate of ["WAREHOUSE_DB_TESTS=1", "SHIPMENTS_DB_TESTS=1", "TRUCKING_DB_TESTS=1", "INVOICING_DB_TESTS=1", "QUOTES_DB_TESTS=1", "CUSTOMERS_DB_TESTS=1", "HOLIDAYS_DB_TESTS=1", "AUTH_DB_TESTS=1"]) expect(scripts["test:db"]).toContain(gate);
    expect(scripts["test:db"]).toContain("test:db:urls");
    // Through the script that reads the addresses first: `X=$(encore db conn-uri …)` passed on an empty one.
    expect(scripts["test:db:urls"]).toMatch(/^tsx scripts\/test-db-urls\.ts \S/);
    expect(scripts["test:db:urls"]).not.toMatch(/\$\(/);
  });

  it("is the one command's last step, so a database fault fails pnpm test:all", () => {
    const rootScripts = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(rootScripts["test:all"]).toMatch(/&& pnpm --filter api test:db$/);
  });
});

// The suites that reach their database by its address skip themselves without one: an address Encore did not give
// passed the run with nothing tested, and test:all showed green.
describe("the run of the suites that need a database address", () => {
  const connUri = (database: string) => `postgresql://localhost:5432/${database}-test`;

  it("hands every suite the address of its own test database", () => {
    expect(dbUrls(connUri)).toEqual({ QUOTES_DB_URL: "postgresql://localhost:5432/quotes-test", SALES_DB_URL: "postgresql://localhost:5432/sales-test" });
    expect(dbUrls((database) => ` ${connUri(database)}\n`).QUOTES_DB_URL).toBe("postgresql://localhost:5432/quotes-test");
  });

  it("fails, naming it, when an address comes back empty, rather than letting its suites skip", () => {
    expect(() => dbUrls((database) => (database === "sales" ? "" : connUri(database)))).toThrow("The database tests need SALES_DB_URL: `encore db conn-uri sales --test --write` answered nothing");
    expect(() => dbUrls(() => " \n")).toThrow(/need QUOTES_DB_URL and SALES_DB_URL/);
  });

  it("fails when Encore cannot give an address", () => {
    expect(() =>
      dbUrls(() => {
        throw new Error("Command failed: encore db conn-uri quotes --test --write");
      }),
    ).toThrow("Command failed: encore db conn-uri quotes");
  });

  it("reads every address a database suite asks for", () => {
    const asked = new Set<string>();
    const scan = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "encore.gen" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) scan(path);
        else if (name.endsWith(".db.test.ts")) for (const m of readFileSync(path, "utf8").matchAll(/process\.env\.([A-Z_]+_DB_URL)\b/g)) asked.add(m[1]!);
      }
    };
    scan(join(api, "services"));
    expect([...asked].sort()).toEqual(Object.keys(DB_URLS).sort());
  });
});
