import { describe, expect, it } from "vitest";
import { changesWarehouseDates } from "../lib/warehouseFence";

// Owl Council 2, M6 / T2: the fence asks Warehouse Concept only when a save changes a warehouse date.

describe("a save that changes the job's warehouse dates", () => {
  const job = { warehouseReceivedDate: "2026-11-10", warehouseReleasedDate: null };

  it("is one that sets, moves or clears Warehouse Received or Warehouse Released", () => {
    expect(changesWarehouseDates(job, { warehouseReleasedDate: "2026-11-20" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "2026-11-09" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "" })).toBe(true);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: null })).toBe(true);
  });

  it("is not one that leaves them out or sends them back as they are, however written", () => {
    expect(changesWarehouseDates(job, { vessel: "SEASPAN" })).toBe(false);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: " 2026-11-10 ", warehouseReleasedDate: "" })).toBe(false);
    expect(changesWarehouseDates(job, { warehouseReceivedDate: "2026-11-10T00:00:00.000Z", warehouseReleasedDate: null })).toBe(false);
  });
});
