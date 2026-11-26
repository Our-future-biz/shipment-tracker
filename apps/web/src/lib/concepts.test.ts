import { describe, expect, it } from "vitest";
import { canSeeConcepts, canSeeWarehouseConcept, isWarehouseManagerOnly } from "./concepts";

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
    for (const role of ["admin", "manager", "user"]) {
      expect(canSeeWarehouseConcept({ role }, false), role).toBe(false);
      expect(canSeeWarehouseConcept({ role }, true), role).toBe(true);
    }
  });

  it("never to nobody signed in or a role it does not know", () => {
    expect(canSeeWarehouseConcept(null, true)).toBe(false);
    expect(canSeeWarehouseConcept({ role: "warehouse" }, true)).toBe(false);
  });
});
