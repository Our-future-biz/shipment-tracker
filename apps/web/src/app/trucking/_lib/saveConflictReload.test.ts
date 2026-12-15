import { describe, expect, it } from "vitest";
import { reloadedRecord } from "./saveConflict";

describe("reloadedRecord (Reload after a refused save)", () => {
  const before = { draft: { plate: "", driver: "" }, version: 1 };
  const typed = { draft: { plate: "1AB2345", driver: "Petr" }, version: 1 };

  it("carries the typed draft onto the newer version when another change touched no form field", () => {
    const next = { draft: { plate: "", driver: "" }, version: 2 };
    expect(reloadedRecord(typed, before, next)).toEqual({ draft: typed.draft, version: 2 });
  });

  it("takes the newer record when it changed a form field, so the save cannot conflict again", () => {
    const next = { draft: { plate: "9ZZ9999", driver: "" }, version: 2 };
    expect(reloadedRecord(typed, before, next)).toEqual(next);
  });

  it("takes the newer record when nothing was typed", () => {
    const next = { draft: { plate: "", driver: "Jan" }, version: 3 };
    expect(reloadedRecord(before, before, next)).toEqual(next);
  });
});
