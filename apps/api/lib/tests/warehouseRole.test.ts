import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { COMPANY_ROLES, isAdminLevel, isCompanyRole, ROLES } from "../rbac";
import { WAREHOUSE_ROLE, WAREHOUSE_ROLE_REFUSAL, warehouseRoleRefusal } from "../warehouseRole";

// Owl Council 2, M5: a warehouse hand with a floor phone was a plain "user" and could read every
// job's buying and selling. The warehouse role works in Warehouse Concept only.

const SERVICES = join(__dirname, "../../services");

describe("the warehouse role", () => {
  it("is a role of a company, never an admin's", () => {
    expect(ROLES).toContain(WAREHOUSE_ROLE);
    expect(COMPANY_ROLES).toContain(WAREHOUSE_ROLE);
    expect(isCompanyRole("warehouse")).toBe(true);
    expect(isAdminLevel("warehouse")).toBe(false);
  });

  it("is refused outside Warehouse Concept, but for the few calls its screens need", () => {
    const refusal = (method: string, path: string) => warehouseRoleRefusal("warehouse", method, path);
    expect(refusal("GET", "/shipments")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/invoicing/selling-costs")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/auth/users")).toBeNull();
    expect(refusal("get", "/auth/users/")).toBeNull();
    expect(refusal("GET", "/warehouse-mode")).toBeNull();
    expect(refusal("GET", "/column-templates")).toBeNull();
    expect(refusal("DELETE", "/column-templates/abc")).toBeNull();
    // Reading the users is not changing them, and a longer path is another endpoint.
    expect(refusal("POST", "/auth/users")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("PATCH", "/auth/users/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/auth/users/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/warehouse-mode/../shipments")).toBe(WAREHOUSE_ROLE_REFUSAL);
    // A call whose endpoint is not known (a raw one) is refused, never let through.
    expect(warehouseRoleRefusal("warehouse", undefined, undefined)).toBe(WAREHOUSE_ROLE_REFUSAL);
  });

  it("holds nobody else: every other role, and nobody signed in, goes on to the endpoint's own rules", () => {
    for (const role of ["superadmin", "admin", "manager", "user", undefined, null, ""]) {
      expect(warehouseRoleRefusal(role, "GET", "/shipments"), String(role)).toBeNull();
    }
  });

  it("is kept out by a guard on every service but Warehouse Concept, whose own guard lets it in", () => {
    const services = readdirSync(SERVICES).filter((name) => {
      try {
        readFileSync(join(SERVICES, name, "encore.service.ts"), "utf8");
        return true;
      } catch {
        return false;
      }
    });
    expect(services.length).toBeGreaterThanOrEqual(15);
    for (const name of services) {
      const source = readFileSync(join(SERVICES, name, "encore.service.ts"), "utf8");
      if (name === "warehouseConcept") expect(source, name).toMatch(/warehouseConceptCallRefusal/);
      // First, so a warehouse account hears its own reason (Trucking's concept guard comes after it: Owl Council 3, T1).
      else expect(source, name).toMatch(/middlewares: \[warehouseRoleGuard[,\]]/);
    }
  });
});
