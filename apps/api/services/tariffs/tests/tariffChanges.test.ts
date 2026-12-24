import { describe, expect, it, vi } from "vitest";
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { datesChange, showMoment, tariffFieldChanges } from "../lib/tariffChanges";

describe("the record of a tariff's changes", () => {
  const before = { name: "Hamburg", ports: ["DEHAM" as const], directions: ["import" as const], freightModes: ["sea_lcl" as const] };

  it("says each field that changes, was and now, and nothing for one that stays", () => {
    expect(tariffFieldChanges(before, { name: "Hamburg / Koper", ports: ["DEHAM", "SIKOP"], directions: ["import"] })).toEqual(["Name: Hamburg → Hamburg / Koper", "Ports: Hamburg → Hamburg, Koper"]);
    expect(tariffFieldChanges(before, { directions: ["import", "export"], freightModes: ["sea_lcl", "air"] })).toEqual(["Import / export: import → import, export", "Freight: Sea LCL → Sea LCL, Air"]);
    expect(tariffFieldChanges(before, before)).toEqual([]);
  });

  it("says a version's new dates and why they changed", () => {
    const was = { validFrom: "2026-01-01", validTo: null };
    expect(datesChange(3, was, { validFrom: "2026-01-01", validTo: "2026-12-31" }, "as version 4 was approved")).toBe("Version 3: valid to 31.12.2026 (was no end), as version 4 was approved");
    expect(datesChange(3, was, { validFrom: "2026-02-01", validTo: null })).toBe("Version 3: valid from 01.02.2026 (was 01.01.2026)");
    expect(datesChange(3, was, was)).toBeNull();
  });

  it("writes a moment on Prague time", () => {
    expect(showMoment(new Date("2026-07-01T22:30:00Z"))).toBe("02.07.2026 00:30");
  });
});
