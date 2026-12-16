import { describe, expect, it } from "vitest";
import { isWarehouseHand, WAREHOUSE_HAND_HOME, warehouseHandPath } from "./warehouseHand";

describe("the warehouse hand", () => {
  // Owl Council 2, M5: the warehouse hand's account has floor mode only.
  it("gives a warehouse hand floor mode and no other page", () => {
    expect(isWarehouseHand({ role: "warehouse" })).toBe(true);
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(isWarehouseHand({ role }), role).toBe(false);
    expect(isWarehouseHand(null)).toBe(false);
    expect(WAREHOUSE_HAND_HOME).toBe("/warehouse/floor");
    for (const path of ["/warehouse/floor", "/warehouse/floor/", "/warehouse/floor/abc", "/warehouse/floor/container/abc"]) expect(warehouseHandPath(path), path).toBe(true);
    for (const path of ["/dashboard", "/warehouse", "/warehouse/gate-log/abc", "/warehouse/floorplan", "/shipments"]) expect(warehouseHandPath(path), path).toBe(false);
  });
});
