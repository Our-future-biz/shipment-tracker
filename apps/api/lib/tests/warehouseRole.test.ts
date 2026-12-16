import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { COMPANY_ROLES, isAdminLevel, isCompanyRole, ROLES } from "../rbac";
import { WAREHOUSE_ROLE, WAREHOUSE_ROLE_APP_WRITES, WAREHOUSE_ROLE_OPEN, WAREHOUSE_ROLE_REFUSAL, warehouseRoleRefusal } from "../warehouseRole";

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
    // The endpoint is gone with the switch: its path is no more open to a floor account than any other.
    expect(refusal("GET", "/warehouse-mode")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/column-templates")).toBeNull();
    expect(refusal("DELETE", "/column-templates/abc")).toBeNull();
    // Test Council S4-02: its own session, read again on every page load - refused, a reload locked the phone.
    expect(refusal("GET", "/auth/me")).toBeNull();
    expect(refusal("GET", "/auth/me/")).toBeNull();
    // Nothing else of the accounts: no other verb, no longer path.
    expect(refusal("POST", "/auth/me")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/auth/me/anything")).toBe(WAREHOUSE_ROLE_REFUSAL);
    // Reading the users is not changing them, and a longer path is another endpoint.
    expect(refusal("POST", "/auth/users")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("PATCH", "/auth/users/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/auth/users/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(refusal("GET", "/warehouse-mode/../shipments")).toBe(WAREHOUSE_ROLE_REFUSAL);
    // A call whose endpoint is not known (a raw one) is refused, never let through.
    expect(warehouseRoleRefusal("warehouse", undefined, undefined)).toBe(WAREHOUSE_ROLE_REFUSAL);
  });

  // Test Council B2 (= S3-01 = S4-01 = X-01): the day a hand's stamp owes its shipment was refused as the hand's own edit.
  it("lets the app's own write of a gate stamp to its shipment through, and nothing else", () => {
    const appWrite = (method: string, path: string) => warehouseRoleRefusal("warehouse", method, path, true);
    // The gate's outbox: PATCH /shipments/:id, marked as the app's own write (no browser request can carry the mark).
    expect(appWrite("PATCH", "/shipments/7d9f1c2e-0000-4000-8000-000000000001")).toBeNull();
    // The same call without the mark is the hand's own edit of the shipment: refused, as before.
    expect(warehouseRoleRefusal("warehouse", "PATCH", "/shipments/7d9f1c2e-0000-4000-8000-000000000001")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(warehouseRoleRefusal("warehouse", "PATCH", "/shipments/7d9f1c2e-0000-4000-8000-000000000001", false)).toBe(WAREHOUSE_ROLE_REFUSAL);
    // The mark opens that one endpoint only: no read, no delete, no other write, no longer path.
    expect(appWrite("GET", "/shipments")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("GET", "/shipments/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("DELETE", "/shipments/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("POST", "/shipments")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("PATCH", "/shipments/abc/containers")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("POST", "/shipments/abc/house-bol-release")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("PATCH", "/invoicing/invoices/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(appWrite("PATCH", "/auth/users/abc")).toBe(WAREHOUSE_ROLE_REFUSAL);
    expect(warehouseRoleRefusal("warehouse", undefined, undefined, true)).toBe(WAREHOUSE_ROLE_REFUSAL);
    // The open list holds no shipment path of its own.
    expect(WAREHOUSE_ROLE_OPEN.some((o) => o.path.test("/shipments/abc"))).toBe(false);
    expect(WAREHOUSE_ROLE_APP_WRITES).toHaveLength(1);
  });

  it("holds nobody else: every other role, and nobody signed in, goes on to the endpoint's own rules", () => {
    for (const role of ["superadmin", "admin", "manager", "user", undefined, null, ""]) {
      expect(warehouseRoleRefusal(role, "GET", "/shipments"), String(role)).toBeNull();
      // The session read and every other call of the accounts: untouched by the role's list (Test Council S4-02).
      for (const [method, path] of [["GET", "/auth/me"], ["POST", "/auth/login"], ["PATCH", "/auth/users/abc"], ["GET", "/auth/users"]]) {
        expect(warehouseRoleRefusal(role, method, path), `${role} ${method} ${path}`).toBeNull();
      }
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
    expect(services.length).toBeGreaterThanOrEqual(14);
    for (const name of services) {
      const source = readFileSync(join(SERVICES, name, "encore.service.ts"), "utf8");
      if (name === "warehouseConcept") expect(source, name).toMatch(/warehouseFloorRefusal\(/);
      // First, so a warehouse account hears its own reason (Trucking's concept guard comes after it: Owl Council 3, T1).
      else expect(source, name).toMatch(/middlewares: \[warehouseRoleGuard[,\]]/);
    }
  });
});
