import { describe, expect, it } from "vitest";
import { activeGridFilters, keptGridFilters, matchesGridFilters, newFilterId, storedGridFilters, withFilterId } from "./gridFilters";

describe("grid filters", () => {
  it("gives every row its own id", () => {
    const a = withFilterId({ key: "city", value: "x" });
    const b = withFilterId({ key: "city", value: "x" });
    expect(a.id).not.toBe(b.id);
    expect(newFilterId()).not.toBe(newFilterId());
  });

  it("only rows with a column and a value filter; stored ones are trimmed without ids", () => {
    const rows = [
      { id: "1", key: "city", value: " Praha " },
      { id: "2", key: "", value: "x" },
      { id: "3", key: "country", value: "  " },
    ];
    expect(activeGridFilters(rows).map((f) => f.id)).toEqual(["1"]);
    expect(storedGridFilters(rows)).toEqual([{ key: "city", value: "Praha" }]);
  });

  it("matches every filter, any case, contains", () => {
    const row = { city: "Praha 7", country: "CZ" };
    const text = (r: typeof row, key: string) => r[key as keyof typeof row] ?? "";
    expect(matchesGridFilters(row, [{ key: "city", value: "praha" }, { key: "country", value: "cz" }], text)).toBe(true);
    expect(matchesGridFilters(row, [{ key: "city", value: "praha" }, { key: "city", value: "brno" }], text)).toBe(false);
  });

  it("without isExact every column matches by contains", () => {
    const row = { status: "Not Invoiced" };
    expect(matchesGridFilters(row, [{ key: "status", value: "Invoiced" }], (r) => r.status)).toBe(true);
  });

  it("exact columns must equal the value, ignoring case and accents; the others still match by contains", () => {
    const row = { status: "Not Invoiced", name: "Červenka", city: "Praha 7" };
    const text = (r: typeof row, key: string) => r[key as keyof typeof row] ?? "";
    const isExact = (k: string) => k === "status";
    expect(matchesGridFilters(row, [{ key: "status", value: "Invoiced" }], text, isExact)).toBe(false);
    expect(matchesGridFilters(row, [{ key: "status", value: "not invoiced" }], text, isExact)).toBe(true);
    expect(matchesGridFilters({ ...row, status: "Červenka" }, [{ key: "status", value: "Cervenka" }], text, isExact)).toBe(true);
    expect(matchesGridFilters(row, [{ key: "city", value: "praha" }], text, isExact)).toBe(true);
    expect(matchesGridFilters(row, [{ key: "name", value: "cerv" }], text, isExact)).toBe(true);
  });

  it("gives the rows kept for the tab new ids, so a new row is never one of them (MJ30-0205)", () => {
    // As a page loaded afresh finds them: the ids start again at f1.
    const kept = keptGridFilters('[{"id":"f1","key":"vessel","value":"test"},{"id":"f1","key":"voyage","value":"0"}]')!;
    expect(kept.map((f) => [f.key, f.value])).toEqual([["vessel", "test"], ["voyage", "0"]]);
    expect(new Set([...kept.map((f) => f.id), newFilterId()]).size).toBe(3);
  });

  it("brings back nothing from what is no list of filters", () => {
    expect(keptGridFilters(null)).toBeNull();
    expect(keptGridFilters("{")).toBeNull();
    expect(keptGridFilters('{"key":"a"}')).toBeNull();
    expect(keptGridFilters('[null,{"key":"a"},{"key":"a","value":"b"}]')).toHaveLength(1);
  });

  it("also finds a row by what its column says matches, on a column that is not exact", () => {
    const also = (_: { ref: string }, key: string, value: string) => key === "ref" && value === "MCZ7";
    const cell = (r: { ref: string }) => r.ref;
    expect(matchesGridFilters({ ref: "MCZCONSOL7" }, [{ key: "ref", value: "MCZ7" }], cell, undefined, also)).toBe(true);
    expect(matchesGridFilters({ ref: "MCZCONSOL7" }, [{ key: "ref", value: "MCZ8" }], cell, undefined, also)).toBe(false);
    expect(matchesGridFilters({ ref: "MCZCONSOL7" }, [{ key: "ref", value: "MCZ7" }], cell, () => true, also)).toBe(false);
  });
});
