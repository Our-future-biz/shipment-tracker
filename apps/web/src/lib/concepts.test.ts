import { describe, expect, it } from "vitest";
import { canSeeConcepts, canSeeWarehouseConcept, isWarehouseHand, isWarehouseManagerOnly, WAREHOUSE_HAND_HOME, warehouseHandPath } from "./concepts";

describe("isWarehouseManagerOnly", () => {
  it("is an admin or a manager: a superadmin sees the whole module, a regular user none of it", () => {
    expect(isWarehouseManagerOnly({ role: "admin" })).toBe(true);
    expect(isWarehouseManagerOnly({ role: "manager" })).toBe(true);
    expect(isWarehouseManagerOnly({ role: "superadmin" })).toBe(false);
    expect(isWarehouseManagerOnly({ role: "user" })).toBe(false);
    expect(isWarehouseManagerOnly(null)).toBe(false);
  });
});

describe("canSeeConcepts", () => {
  it("shows the concept modules to superadmins only", () => {
    expect(canSeeConcepts({ role: "superadmin" })).toBe(true);
    for (const role of ["admin", "manager", "user"]) expect(canSeeConcepts({ role })).toBe(false);
    expect(canSeeConcepts(null)).toBe(false);
  });
});

// Owl Council 2, M6: the server's warehouseConceptCallRefusal (switchOver.ts) is the same rule.
describe("canSeeWarehouseConcept", () => {
  it("shows Warehouse Concept to superadmins always, and to a company's people once it is switched", () => {
    expect(canSeeWarehouseConcept({ role: "superadmin" }, false)).toBe(true);
    for (const role of ["admin", "manager", "user", "warehouse"]) {
      expect(canSeeWarehouseConcept({ role }, false), role).toBe(false);
      expect(canSeeWarehouseConcept({ role }, true), role).toBe(true);
    }
  });

  it("never to nobody signed in or a role it does not know", () => {
    expect(canSeeWarehouseConcept(null, true)).toBe(false);
    expect(canSeeWarehouseConcept({ role: "guest" }, true)).toBe(false);
  });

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
