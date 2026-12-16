import { describe, expect, it } from "vitest";
import { canSeeConcepts, isWarehouseHand, WAREHOUSE_HAND_HOME, warehouseHandPath } from "./concepts";

describe("canSeeConcepts", () => {
  it("shows the concept modules to superadmins only", () => {
    expect(canSeeConcepts({ role: "superadmin" })).toBe(true);
    for (const role of ["admin", "manager", "user"]) expect(canSeeConcepts({ role })).toBe(false);
    expect(canSeeConcepts(null)).toBe(false);
  });
});

describe("the warehouse hand", () => {
  // Owl Council 2, M5: the warehouse hand's account has floor mode only.
  it("gives a warehouse hand floor mode and no other page", () => {
    expect(isWarehouseHand({ role: "warehouse" })).toBe(true);
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(isWarehouseHand({ role }), role).toBe(false);
    expect(isWarehouseHand(null)).toBe(false);
    expect(WAREHOUSE_HAND_HOME).toBe("/warehouse-concept/floor");
    for (const path of ["/warehouse-concept/floor", "/warehouse-concept/floor/", "/warehouse-concept/floor/abc", "/warehouse-concept/floor/container/abc"]) expect(warehouseHandPath(path), path).toBe(true);
    for (const path of ["/dashboard", "/warehouse-concept", "/warehouse-concept/gate-log/abc", "/warehouse-concept/floorplan", "/shipments"]) expect(warehouseHandPath(path), path).toBe(false);
  });
});
