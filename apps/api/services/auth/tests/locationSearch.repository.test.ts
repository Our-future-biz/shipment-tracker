import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";

// The place search's SQL, run against a stand-in for the database that records what it is asked.
const asked = vi.hoisted(() => ({ queries: [] as unknown[], selected: [] as Record<string, unknown>[] }));
vi.mock("../db/db", () => ({
  db: {
    execute: async (query: unknown) => {
      asked.queries.push(query);
      return { rows: [] };
    },
    // The lookup by codes: the columns it reads are recorded, and built into SQL by the test.
    selectDistinctOn: (_on: unknown, columns: Record<string, unknown>) => {
      asked.selected.push(columns);
      const chain = { from: () => chain, where: () => chain, orderBy: async () => [] };
      return chain;
    },
  },
}));

import { locationRepository } from "../repositories/orgUnit.repository";
import { locationTable } from "../schemas/location.schema";

const dialect = new PgDialect();
const lastQuery = () => dialect.sqlToQuery(asked.queries.at(-1) as SQL);

// User council O1 / S10, owner's answer Q3.
describe("locationRepository.search", () => {
  beforeEach(() => {
    asked.queries = [];
  });

  it("by sea lists the seaports first, before the user's picks and the name order", async () => {
    await locationRepository.search("Hamburg", null, 30, { companyId: "c", userId: "u" }, true);
    const { sql } = lastQuery();
    expect(sql).toMatch(/ORDER BY p\.is_seaport DESC, COALESCE\(lp\.picks, 0\) DESC/);
    expect(sql).toContain("subdivision_name, is_seaport FROM location");
  });

  it("everywhere else keeps the order it had and does not read the seaport column", async () => {
    await locationRepository.search("Hamburg", null, 30, { companyId: "c", userId: "u" });
    const { sql } = lastQuery();
    expect(sql).not.toContain("is_seaport");
    expect(sql).toMatch(/ORDER BY\s+COALESCE\(lp\.picks, 0\) DESC/);
  });

  it("names, finds and ranks the carrier codes by their port's name", async () => {
    await locationRepository.search("Shanghai", null, 30, undefined, true);
    const { sql, params } = lastQuery();
    expect(sql).toMatch(/CASE "location"\."code" WHEN \$\d+ THEN \$\d+/);
    expect(sql).toContain(`ELSE "location"."name" END AS name`);
    expect(sql).toContain(`ELSE "location"."name_ascii" END AS name_ascii`);
    // CNSHA's release name starts with "Shanghai" too; CNSWA's ("Jieyang Chaoshan Apt") does not.
    expect(params).toContain("CNSHA");
    await locationRepository.search("Shantou", null, 30, undefined, true);
    expect(lastQuery().params).toContain("CNSWA");
    expect(lastQuery().sql).toMatch(/ OR code IN \(\$\d+\)\)/);
  });

  it("binds the names it shows, never writing them into the SQL (a name such as \"Xi'an\": review of step 3, minor 3)", async () => {
    await locationRepository.search("Shanghai", null, 30, undefined, true);
    const { sql, params } = lastQuery();
    expect(sql).not.toContain("'Shanghai'");
    expect(sql).not.toContain("'CNSHA'");
    // Each shown value right after its code, as a WHEN … THEN pair.
    const at = params.indexOf("CNSHA");
    expect(params[at + 1]).toBe("Shanghai");
  });

  it("says beside a carrier code that it is one, and its port's code (review of step 3, M2)", async () => {
    await locationRepository.search("Shanghai", null, 30, undefined, true);
    const { sql, params } = lastQuery();
    expect(sql).toContain(`ELSE "location"."subdivision_name" END AS subdivision_name`);
    expect(params).toContain("carrier code for Shanghai port CNSGH");
    expect(params).toContain("carrier code for Ningbo port CNNBO");
  });

  it("by air or road keeps the release's names and asks no carrier code by its port's name (mock council S4-2)", async () => {
    await locationRepository.search("Shanghai", null, 30);
    const { sql, params } = lastQuery();
    expect(sql).not.toContain("CASE \"location\".\"code\"");
    expect(sql).toContain("SELECT DISTINCT ON (code) code, country_code, name AS name, name_ascii AS name_ascii, subdivision_name AS subdivision_name FROM location");
    expect(sql).not.toContain("OR code IN");
    expect(params).not.toContain("carrier code for Shanghai port CNSGH");
  });

  it("by sea lists a carrier code before its port's own code (mock council S4-Q1 / R16)", async () => {
    await locationRepository.search("Shanghai", null, 30, { companyId: "c", userId: "u" }, true);
    const { sql, params } = lastQuery();
    expect(sql).toMatch(/ORDER BY p\.is_seaport DESC, CASE WHEN p\.code IN \(\$\d+\) THEN 0 ELSE 1 END, COALESCE\(lp\.picks, 0\) DESC/);
    expect(params.filter((p) => p === "CNSHA").length).toBeGreaterThanOrEqual(2);
  });

  it("lists a place before the towns of its English name only when the text is that whole name (COL-2659, COL-2668)", async () => {
    // "Ge" starts Genoa and Geneva: ranked with the names it starts, not before them.
    await locationRepository.search("Ge", null, 30);
    let { sql, params } = lastQuery();
    expect(sql).toMatch(/THEN 0 WHEN p\.name_ascii ILIKE \$\d+ THEN 2 WHEN p\.name_ascii ILIKE \$\d+ THEN 3 WHEN p\.code IN \(\$\d+, \$\d+\) THEN 3 ELSE 4 END/);
    expect(params).toEqual(expect.arrayContaining(["ITGOA", "CHGVA"]));
    await locationRepository.search("genoa", null, 30);
    ({ sql, params } = lastQuery());
    expect(sql).toMatch(/THEN 0 WHEN p\.code IN \(\$\d+\) THEN 1 WHEN p\.name_ascii ILIKE \$\d+ THEN 2 WHEN p\.name_ascii ILIKE \$\d+ THEN 3 ELSE 4 END/);
    expect(params).toContain("ITGOA");
  });

  it("asks no carrier code for a text no port name of theirs starts with", async () => {
    await locationRepository.search("Hamburg", null, 30);
    expect(lastQuery().sql).not.toContain("OR code IN");
  });
});

// Mock council S4-2, system-21 review: document reading looks codes up whatever the mode - an air job's
// "Shanghai Hongqiao International Apt (CNSHA)" must stay the airport.
describe("locationRepository.findByCodes", () => {
  beforeEach(() => {
    asked.selected = [];
  });
  const selectedSql = () => new QueryBuilder().select(asked.selected.at(-1) as Record<string, never>).from(locationTable).toSQL();

  it("by default keeps the release's names: a carrier code is the airport it is listed as", async () => {
    await locationRepository.findByCodes(["CNSHA"]);
    const { sql, params } = selectedSql();
    expect(sql).not.toContain(`CASE "location"."code"`);
    expect(params).not.toContain("Shanghai");
  });

  it("by sea names a carrier code as its port (the ocean tariffs' ports, a sea document's places)", async () => {
    await locationRepository.findByCodes(["CNSHA"], true);
    const { sql, params } = selectedSql();
    expect(sql).toMatch(/CASE "location"\."code" WHEN \$\d+ THEN \$\d+/);
    expect(params[params.indexOf("CNSHA") + 1]).toBe("Shanghai");
  });
});
