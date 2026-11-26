import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { conceptCallRefusal, ROLES, seesConcepts } from "../rbac";

// Warehouse Concept on the server (Owl Council 2, C2 / T1): the menu hid the prototype, the server
// did not. One guard in the module's encore.service.ts stands before every endpoint the web can call.

const MODULE = join(__dirname, "../../services/warehouseConcept");

describe("a call to a concept module's endpoints", () => {
  it("goes through only for who sees the concept modules: superadmins today", () => {
    expect(conceptCallRefusal("superadmin")).toBeNull();
    for (const role of ROLES.filter((r) => r !== "superadmin")) {
      expect(seesConcepts(role)).toBe(false);
      expect(conceptCallRefusal(role)).toBe("Warehouse Concept is a prototype and is not open to your account.");
    }
  });

  it("is refused for nobody signed in and for a role it does not know", () => {
    expect(conceptCallRefusal(undefined)).not.toBeNull();
    expect(conceptCallRefusal(null)).not.toBeNull();
    expect(conceptCallRefusal("warehouse")).not.toBeNull();
  });
});

describe("Warehouse Concept's guard", () => {
  const service = readFileSync(join(MODULE, "encore.service.ts"), "utf8");
  const controllers = readdirSync(join(MODULE, "controllers")).filter((f) => f.endsWith(".ts"));

  // Since the switch-over (Owl Council 2, M6) the rule is the module's own: a superadmin, or a
  // company's people once the company is switched (services/switchOver, tested there).
  it("stands before every exposed endpoint, asking the caller's role and the company's switch", () => {
    expect(service).toMatch(/middleware\(\{ target: \{ expose: true \} \}/);
    expect(service).toMatch(/warehouseConceptCallRefusal\(auth\?\.role, switched\)/);
    expect(service).toMatch(/warehouseSwitchService\.switched\(auth\.companyID\)/);
    expect(service).toMatch(/APIError\.permissionDenied\(refusal\)/);
  });

  it("has no exposed endpoint that asks for no login: the guard reads the role from it", () => {
    expect(controllers.length).toBeGreaterThan(20);
    for (const file of controllers) {
      const source = readFileSync(join(MODULE, "controllers", file), "utf8");
      expect(source, file).not.toMatch(/expose: true, auth: false/);
      expect(source, file).not.toMatch(/api\.raw\(/);
    }
  });

  it("leaves the endpoints other services call (expose: false) outside the guard, by their file name", () => {
    for (const file of controllers) {
      const source = readFileSync(join(MODULE, "controllers", file), "utf8");
      if (file.startsWith("_")) expect(source, file).not.toMatch(/expose: true/);
      else expect(source, file).not.toMatch(/expose: false/);
    }
  });
});
