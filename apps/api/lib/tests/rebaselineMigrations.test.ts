import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATABASES, verdict } from "../../scripts/rebaseline-migrations";

describe("moving a database onto the baselines", () => {
  it("re-baselines a database that ran every old migration", () => {
    expect(verdict({ version: 120, dirty: false }, 120, [])).toEqual({ action: "rebaseline", from: 120, to: 0 });
  });

  it("moves a trucking database that ran the old 0040 / 0041 onto 0001 / 0002, the same files after the baseline", () => {
    const { oldLast, renumbered } = DATABASES.find((d) => d.db === "trucking")!;
    expect(verdict({ version: 41, dirty: false }, oldLast, [], renumbered)).toEqual({ action: "rebaseline", from: 41, to: 2 });
    expect(verdict({ version: 40, dirty: false }, oldLast, [], renumbered)).toEqual({ action: "rebaseline", from: 40, to: 1 });
    expect(verdict({ version: 39, dirty: false }, oldLast, [], renumbered)).toEqual({ action: "rebaseline", from: 39, to: 0 });
    // Moved already, or built from the baseline and Encore ran 0001 / 0002 on it: a second run leaves it alone.
    expect(verdict({ version: 2, dirty: false }, oldLast, [], renumbered)).toMatchObject({ action: "none" });
    expect(verdict({ version: 1, dirty: false }, oldLast, [], renumbered)).toMatchObject({ action: "none" });
    // An old database that ran only the first two old migrations lacks the baseline's tables.
    expect(verdict({ version: 2, dirty: false }, oldLast, ["trucking_trip"], renumbered)).toMatchObject({ action: "refuse" });
  });

  it("leaves a database alone that is new or already on the baseline", () => {
    expect(verdict(null, 120, [])).toMatchObject({ action: "none" });
    expect(verdict({ version: 0, dirty: false }, 120, [])).toMatchObject({ action: "none", why: "already on the baseline" });
  });

  it("refuses a database that is behind, ahead, dirty or missing tables - it would be marked done while it is not", () => {
    expect(verdict({ version: 87, dirty: false }, 120, [])).toMatchObject({ action: "refuse", why: expect.stringContaining("only up to 87 of 120") });
    expect(verdict({ version: 121, dirty: false }, 120, [])).toMatchObject({ action: "refuse" });
    expect(verdict({ version: 120, dirty: true }, 120, [])).toMatchObject({ action: "refuse" });
    // Version 0 on a database that ran only the first old migration: its tables tell it apart from the baseline.
    expect(verdict({ version: 0, dirty: false }, 120, ["master_job"])).toMatchObject({ action: "refuse", why: expect.stringContaining("master_job") });
  });

  it("knows every database, and each service has exactly the baseline", () => {
    const services = readdirSync(path.join(__dirname, "../../services")).filter((s) => !["extraction", "bell"].includes(s));
    expect(DATABASES.map((d) => d.service).sort()).toEqual(services.sort());
    for (const { service, renumbered } of DATABASES) {
      const dir = path.join(__dirname, "../../services", service, "db/migrations");
      const journal = JSON.parse(readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
      expect(journal.entries[0], service).toMatchObject({ idx: 0, tag: "0000_baseline" });
      expect(readFileSync(path.join(dir, "0000_baseline.sql"), "utf8"), service).not.toMatch(/^\\|set_config\('search_path'/m);
      // A renumbered old migration is a migration after the baseline.
      for (const to of Object.values(renumbered ?? {})) expect(journal.entries.map((e) => e.idx), service).toContain(to);
    }
  });
});
