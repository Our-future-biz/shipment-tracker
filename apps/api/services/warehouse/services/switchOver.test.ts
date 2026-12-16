import { describe, expect, it } from "vitest";
import { carriedReceivedDay, importRefusal } from "./switchOver";

// Owl Council 2, step 8 (M6 / T2 / T5): the import's rules. Pure; the import itself is tested with
// the database (tests/switchOver.test.ts).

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
