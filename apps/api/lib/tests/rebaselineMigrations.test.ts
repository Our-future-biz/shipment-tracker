import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATABASES, verdict } from "../../scripts/rebaseline-migrations";

describe("moving a database onto the baselines", () => {
  it("re-baselines a database that ran every old migration", () => {
    expect(verdict({ version: 120, dirty: false }, 120, [])).toEqual({ action: "rebaseline", from: 120 });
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
    const services = readdirSync(path.join(__dirname, "../../services")).filter((s) => s !== "extraction");
    expect(DATABASES.map((d) => d.service).sort()).toEqual(services.sort());
    for (const { service } of DATABASES) {
      const dir = path.join(__dirname, "../../services", service, "db/migrations");
      const journal = JSON.parse(readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
      expect(journal.entries[0], service).toMatchObject({ idx: 0, tag: "0000_baseline" });
      expect(readFileSync(path.join(dir, "0000_baseline.sql"), "utf8"), service).not.toMatch(/^\\|set_config\('search_path'/m);
    }
  });
});
