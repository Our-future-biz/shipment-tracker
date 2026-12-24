import { describe, expect, it } from "vitest";
import type { SupplierTariffSummary } from "./supplierAttention";
import { nextStartAfter, supplierTariffTile, tariffsLostWarning, validTariffsOf } from "./supplierTariffs";

const TODAY = "2026-12-24";
const version = (validFrom: string | null, validTo: string | null, status: "active" | "draft" | "superseded" = "active") => ({ status, validFrom, validTo });
const summary = (over: Partial<SupplierTariffSummary> = {}): SupplierTariffSummary => ({
  role: "rail_operator", label: "Rail tariffs", href: "", tariffCount: 1, activeCount: 1, coveredUntil: null, nextFrom: null, validTariffs: [], ...over,
});

describe("a supplier's valid tariffs", () => {
  it("are those with an approved version not over, one that starts later too", () => {
    expect(
      validTariffsOf(
        [
          { name: "Hamburg", versions: [version("2026-01-01", "2026-12-31"), version("2027-01-01", "2027-06-30")] },
          { name: "Koper", versions: [version("2026-01-01", null)] },
          { name: "Over", versions: [version("2026-01-01", "2026-12-23")] },
          { name: "Draft", versions: [version(null, null, "draft")] },
        ],
        TODAY,
      ),
    ).toEqual([
      { name: "Hamburg", validTo: "2027-06-30" },
      { name: "Koper", validTo: null },
    ]);
  });

  it("start again on the first approved day after the covered ones", () => {
    const tariffs = [{ name: "Hamburg", versions: [version("2026-01-01", "2026-12-31"), version("2027-03-01", null), version("2027-01-15", null), version("2027-01-05", null, "draft")] }];
    expect(nextStartAfter(tariffs, "2026-12-31")).toBe("2027-01-15");
    expect(nextStartAfter(tariffs, null)).toBeNull();
    expect(nextStartAfter([{ name: "Hamburg", versions: [version(null, "2026-12-31")] }], "2026-12-31")).toBeNull();
  });

  it("do not start again with another port's next version, but with another tariff for the same port", () => {
    const hamburg = { name: "Hamburg", ports: ["DEHAM"], directions: ["import"], versions: [version("2026-01-01", "2026-12-31")] };
    const next = [version("2026-01-01", "2027-01-14"), version("2027-01-15", null)];
    expect(nextStartAfter([hamburg, { name: "Koper", ports: ["SIKOP"], directions: ["import"], versions: next }], "2026-12-31")).toBeNull();
    expect(nextStartAfter([hamburg, { name: "North", ports: ["DEHAM", "DEBRV"], directions: ["import", "export"], versions: next }], "2026-12-31")).toBe("2027-01-15");
  });
});

describe("the tile Tariffs valid today", () => {
  it("writes the end with its year, amber when it is near", () => {
    expect(supplierTariffTile([summary({ activeCount: 2, coveredUntil: "2026-12-31" })], TODAY)).toEqual({ value: "2", tone: "amber", note: "to 31.12.2026" });
    expect(supplierTariffTile([summary({ coveredUntil: "2027-12-31" })], TODAY)).toEqual({ value: "1", tone: "green", note: "to 31.12.2027" });
    expect(supplierTariffTile([summary()], TODAY)).toEqual({ value: "1", tone: "green" });
  });

  it("is not green while one of the roles has no tariff that prices today, and names it", () => {
    const ocean = summary({ role: "shipping_line", label: "Ocean tariffs", activeCount: 0 });
    expect(supplierTariffTile([summary(), ocean], TODAY)).toEqual({ value: "1", tone: "amber", note: "no ocean tariffs" });
    expect(supplierTariffTile([ocean], TODAY)).toEqual({ value: "None valid", tone: "red" });
  });
});

describe("the warning before a supplier's tariffs stop being offered", () => {
  it("names them with their last day", () => {
    expect(tariffsLostWarning([{ name: "Hamburg", validTo: "2026-12-31" }], true)).toBe("This valid tariff stops being offered on quotes: Hamburg (valid to 31.12.2026).");
    expect(tariffsLostWarning([{ name: "Hamburg", validTo: "2026-12-31" }, { name: "Koper", validTo: null }], true)).toBe(
      "These valid tariffs stop being offered on quotes: Hamburg (valid to 31.12.2026), Koper (no end date).",
    );
  });

  it("names the first five of many, is empty without any, and says when they are not known", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `T${i + 1}`, validTo: null }));
    expect(tariffsLostWarning(many, true)).toMatch(/T5 \(no end date\) and 2 more\.$/);
    expect(tariffsLostWarning([], true)).toBe("");
    expect(tariffsLostWarning([], false)).toBe("Its tariffs are not read (yet): any valid ones stop being offered on quotes.");
  });
});
