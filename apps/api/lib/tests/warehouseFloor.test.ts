import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { ROLES } from "../rbac";
import { WAREHOUSE_FLOOR_ENDPOINTS, WAREHOUSE_FLOOR_REFUSAL, warehouseFloorRefusal } from "../warehouseFloor";

// Test Council S4-Q1 (b): inside Warehouse Concept a warehouse account did all a plain user may - the
// money lines, the registers, supplier e-mails. It reaches only what floor mode calls.

const MODULE = join(__dirname, "../../services/warehouseConcept");

/** Every exposed endpoint of the module, by its name. */
function exposedEndpoints(): string[] {
  const names: string[] = [];
  for (const file of readdirSync(join(MODULE, "controllers")).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(MODULE, "controllers", file), "utf8");
    for (const m of source.matchAll(/export const (\w+) = api\([^{]*\{[^}]*?\bexpose: true\b/g)) names.push(m[1]);
  }
  return names;
}

describe("a warehouse account inside Warehouse Concept", () => {
  const exposed = exposedEndpoints();

  it("names only real endpoints of the module, each once", () => {
    expect(exposed.length).toBeGreaterThan(100);
    for (const name of WAREHOUSE_FLOOR_ENDPOINTS) expect(exposed, name).toContain(name);
    expect(new Set(WAREHOUSE_FLOOR_ENDPOINTS).size).toBe(WAREHOUSE_FLOOR_ENDPOINTS.length);
  });

  it("does what floor mode does: stamps, receipt, tally, re-weigh, exceptions, photos, PIN check, stock count", () => {
    for (const name of [
      "gateMovementList",
      "gateMovementGet",
      "gateMovementStamp",
      "gateMovementReceipt",
      "warehouseContainerTally",
      "gateMovementReweigh",
      "gateExceptionCreate",
      "gateFileUpload",
      "gateMovementVerifyPin",
      "stockCountScan",
    ]) {
      expect(warehouseFloorRefusal("warehouse", name), name).toBeNull();
    }
  });

  it("is refused the money lines, the registers, the e-mails, removals and the settings", () => {
    for (const name of [
      "gateMovementReleaseGate",
      "warehouseChargesToBill",
      "warehouseChargeAccept",
      "warehousePositionSendToSupplier",
      "warehouseBondedUpdate",
      "warehouseStockLineUpdate",
      "warehouseZoneUpdate",
      "gateMovementDelete",
      "gateMovementUpdate",
      "gateMovementOverride",
      "gateMovementVoidStamp",
      "warehouseClaimList",
      "warehouseKpis",
      "warehouseSettingsUpdate",
      "warehouseSwitchSet",
      "warehouseWaivers",
    ]) {
      expect(exposed, name).toContain(name);
      expect(warehouseFloorRefusal("warehouse", name), name).toBe(WAREHOUSE_FLOOR_REFUSAL);
    }
  });

  it("is refused everything not named, an endpoint added later and an unknown call included", () => {
    for (const name of exposed.filter((n) => !WAREHOUSE_FLOOR_ENDPOINTS.includes(n))) {
      expect(warehouseFloorRefusal("warehouse", name), name).toBe(WAREHOUSE_FLOOR_REFUSAL);
    }
    expect(warehouseFloorRefusal("warehouse", "somethingAddedLater")).toBe(WAREHOUSE_FLOOR_REFUSAL);
    expect(warehouseFloorRefusal("warehouse", undefined)).toBe(WAREHOUSE_FLOOR_REFUSAL);
    expect(warehouseFloorRefusal("warehouse", "")).toBe(WAREHOUSE_FLOOR_REFUSAL);
  });

  it("holds nobody else: every other role, and nobody signed in, reaches every endpoint as before", () => {
    for (const role of [...ROLES.filter((r) => r !== "warehouse"), undefined, null, ""]) {
      for (const name of [...exposed, undefined]) expect(warehouseFloorRefusal(role, name), `${role} ${name}`).toBeNull();
    }
  });

  it("is asked by the module's guard, after the switch, with the endpoint's name", () => {
    const service = readFileSync(join(MODULE, "encore.service.ts"), "utf8");
    expect(service).toMatch(/warehouseFloorRefusal\(auth\?\.role, meta\?\.type === "api-call" \? meta\.api\.endpoint : undefined\)/);
    expect(service.indexOf("warehouseConceptCallRefusal(auth?.role, switched)")).toBeLessThan(service.indexOf("warehouseFloorRefusal(auth?.role"));
  });
});
