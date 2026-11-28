import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Test Council S6-10: "every test suite in one command" (pnpm test:all, and the Monday run built on it) left out the
// quotes and sales database suites, so a fault there was never reported. Every folder that holds a *.db.test.ts file
// must be named by the test:db scripts; a new database suite in a new folder fails here until it is added.

const api = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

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
    for (const gate of ["WAREHOUSE_DB_TESTS=1", "SHIPMENTS_DB_TESTS=1", "TRUCKING_DB_TESTS=1", "INVOICING_DB_TESTS=1", "QUOTES_DB_TESTS=1"]) expect(scripts["test:db"]).toContain(gate);
    expect(scripts["test:db"]).toContain("test:db:urls");
    expect(scripts["test:db:urls"]).toContain("QUOTES_DB_URL=");
    expect(scripts["test:db:urls"]).toContain("SALES_DB_URL=");
  });
});
