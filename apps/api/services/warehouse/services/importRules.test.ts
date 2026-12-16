import { describe, expect, it } from "vitest";
import { carriedReceivedDay, importRefusal } from "./importRules";

// The import's rules. Pure; the import itself is tested with the database (tests/switchOver.test.ts).

describe("bringing a shipment in", () => {
  it("refuses one the warehouse already released, naming the day", () => {
    expect(importRefusal({ warehouseReleasedDate: "2026-11-20" })).toBe("Already released from the warehouse on 20.11.2026 — there is no cargo left to bring in");
    expect(importRefusal({ warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: "2026-11-20T00:00:00Z" })).toMatch(/20\.11\.2026/);
    expect(importRefusal({ warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: null })).toBeNull();
    expect(importRefusal({ warehouseReleasedDate: "  " })).toBeNull();
    expect(importRefusal({})).toBeNull();
  });

  it("refuses a cancelled shipment: no cargo comes to the warehouse on it", () => {
    expect(importRefusal({ status: "Cancelled Shipment" })).toBe("The shipment is cancelled — there is no cargo to bring in");
    expect(importRefusal({ status: " Cancelled Shipment ", warehouseReceivedDate: "2026-11-10" })).toBe("The shipment is cancelled — there is no cargo to bring in");
    expect(importRefusal({ status: "Booked" })).toBeNull();
    expect(importRefusal({ status: null })).toBeNull();
  });

  it("carries the day the warehouse received it, when it has a real one", () => {
    expect(carriedReceivedDay({ warehouseReceivedDate: "2026-11-10" })).toBe("2026-11-10");
    expect(carriedReceivedDay({ warehouseReceivedDate: " 2026-11-10T08:00:00Z " })).toBe("2026-11-10");
    expect(carriedReceivedDay({ warehouseReceivedDate: "10.11.2026" })).toBe("");
    expect(carriedReceivedDay({ warehouseReceivedDate: null })).toBe("");
    expect(carriedReceivedDay({})).toBe("");
  });
});
