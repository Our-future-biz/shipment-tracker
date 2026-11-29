import { describe, expect, it } from "vitest";
import { carriedReceivedDay, importRefusal, LIVE_SWITCH, switchRefusal, warehouseConceptCallRefusal, warehouseSwitched, switchPositions } from "./switchOver";

// Owl Council 2, step 8 (M6 / T2 / T5): the switch-over's rules. Pure; the switch itself, the guard
// and the import are tested with the database (tests/switchOver.test.ts).

describe("a company's switch", () => {
  it("is switched once the mode is Concept and the cut-over day has come (Prague day)", () => {
    expect(warehouseSwitched(LIVE_SWITCH, "2026-12-01")).toBe(false);
    expect(warehouseSwitched(null, "2026-12-01")).toBe(false);
    expect(warehouseSwitched({ mode: "concept", cutoverDay: "2026-12-01" }, "2026-11-30")).toBe(false);
    expect(warehouseSwitched({ mode: "concept", cutoverDay: "2026-12-01" }, "2026-12-01")).toBe(true);
    expect(warehouseSwitched({ mode: "concept", cutoverDay: "2026-12-01" }, "2027-01-05")).toBe(true);
    // No day: from the moment it was set.
    expect(warehouseSwitched({ mode: "concept", cutoverDay: "" }, "2026-11-26")).toBe(true);
    // A day kept from before means nothing in Live.
    expect(warehouseSwitched({ mode: "live", cutoverDay: "2026-01-01" }, "2026-11-26")).toBe(false);
  });

  it("is Live or Concept, with a real day or none", () => {
    expect(switchRefusal({ mode: "live", cutoverDay: "" })).toBeNull();
    expect(switchRefusal({ mode: "concept", cutoverDay: "2026-12-01" })).toBeNull();
    expect(switchRefusal({ mode: "both", cutoverDay: "" })).toMatch(/Live or Concept/);
    expect(switchRefusal({ mode: "concept", cutoverDay: "1.12.2026" })).toMatch(/must be a date/);
    expect(switchRefusal({ mode: "concept", cutoverDay: "2026-13-40" })).toMatch(/must be a date/);
    // A day that does not exist was taken: parsed, it rolled over into the next month (review of Test Council system-26).
    expect(switchRefusal({ mode: "concept", cutoverDay: "2026-02-31" })).toMatch(/must be a date/);
    expect(switchRefusal({ mode: "concept", cutoverDay: "2026-11-31" })).toMatch(/must be a date/);
    expect(switchRefusal({ mode: "concept", cutoverDay: "2028-02-29" })).toBeNull();
  });
});

describe("who reaches Warehouse Concept's endpoints", () => {
  it("a superadmin always; a company's admins, managers, users and warehouse hands only once the company is switched", () => {
    expect(warehouseConceptCallRefusal("superadmin", false)).toBeNull();
    for (const role of ["admin", "manager", "user", "warehouse"]) {
      expect(warehouseConceptCallRefusal(role, false), role).toBe("Warehouse Concept is not open to your account.");
      expect(warehouseConceptCallRefusal(role, true), role).toBeNull();
    }
  });

  it("nobody signed in and a role it does not know never, switched or not", () => {
    for (const role of [undefined, null, "", "haulier", "guest"]) {
      expect(warehouseConceptCallRefusal(role, true), String(role)).not.toBeNull();
      expect(warehouseConceptCallRefusal(role, false), String(role)).not.toBeNull();
    }
  });
});

describe("bringing a shipment in", () => {
  it("refuses one the warehouse already released, naming the day", () => {
    expect(importRefusal({ warehouseReleasedDate: "2026-11-20" })).toBe("Already released from the warehouse on 20.11.2026 — there is no cargo left to bring in");
    expect(importRefusal({ warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: "2026-11-20T00:00:00Z" })).toMatch(/20\.11\.2026/);
    expect(importRefusal({ warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: null })).toBeNull();
    expect(importRefusal({ warehouseReleasedDate: "  " })).toBeNull();
    expect(importRefusal({})).toBeNull();
  });

  it("carries the day the warehouse received it, when it has a real one", () => {
    expect(carriedReceivedDay({ warehouseReceivedDate: "2026-11-10" })).toBe("2026-11-10");
    expect(carriedReceivedDay({ warehouseReceivedDate: " 2026-11-10T08:00:00Z " })).toBe("2026-11-10");
    expect(carriedReceivedDay({ warehouseReceivedDate: "10.11.2026" })).toBe("");
    expect(carriedReceivedDay({ warehouseReceivedDate: null })).toBe("");
    expect(carriedReceivedDay({})).toBe("");
  });
});

// Test Council S4-03 / S4-13 / X-Q1: the switch card shows what is open before the switch is changed.
describe("the positions a change of the switch is about", () => {
  it("are counted from the open records by status", () => {
    expect(switchPositions([])).toEqual({ open: 0, inStock: 0, expected: 0 });
    expect(
      switchPositions([
        { status: "In Warehouse", n: 62 },
        { status: "Expected", n: 18 },
        { status: "Refused", n: 1 },
      ]),
    ).toEqual({ open: 81, inStock: 62, expected: 18 });
  });
});
