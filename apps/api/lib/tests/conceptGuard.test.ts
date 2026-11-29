import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { ROLES, seesConcepts } from "../rbac";
import { warehouseConceptCallRefusal } from "../../services/warehouseConcept/services/switchOver";
import { NOT_OPEN, OFF_SWITCH, truckingCallRefusal } from "../../services/trucking/lib/switchOver";

// Warehouse Concept on the server (Owl Council 2, C2 / T1): the menu hid the module, the server
// did not. One guard in the module's encore.service.ts stands before every endpoint the web can call,
// and asks warehouseConceptCallRefusal (services/switchOver) with the company's switch.

const MODULE = join(__dirname, "../../services/warehouseConcept");
const WAREHOUSE_NOT_OPEN = "Warehouse Concept is not open to your account.";

describe("a call to Warehouse Concept's endpoints", () => {
  it("goes through for a superadmin always, and for the company's own people only once it is switched", () => {
    expect(seesConcepts("superadmin")).toBe(true);
    expect(warehouseConceptCallRefusal("superadmin", false)).toBeNull();
    for (const role of ROLES.filter((r) => r !== "superadmin")) {
      expect(seesConcepts(role)).toBe(false);
      expect(warehouseConceptCallRefusal(role, false), role).toBe(WAREHOUSE_NOT_OPEN);
      expect(warehouseConceptCallRefusal(role, true), role).toBeNull();
    }
  });

  it("is refused for nobody signed in and for a role it does not know, switched or not", () => {
    for (const switched of [false, true]) {
      expect(warehouseConceptCallRefusal(undefined, switched)).toBe(WAREHOUSE_NOT_OPEN);
      expect(warehouseConceptCallRefusal(null, switched)).toBe(WAREHOUSE_NOT_OPEN);
      expect(warehouseConceptCallRefusal("driver", switched)).toBe(WAREHOUSE_NOT_OPEN);
    }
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

// Trucking Concept on the server (Owl Council 3, T1 / M1): the same gap - the menu hid it, while any
// signed-in user could create a consignment (a real Road job), send a haulier a live order link, or
// enter a haulier invoice that approves itself. Its guard leaves the haulier's own pages open (they
// have no login of ours) and the endpoints other services call.

const TRUCKING = join(__dirname, "../../services/trucking");
const SERVICES = join(__dirname, "../../services");

/** The .ts files under `dir` (tests and generated code left out), as paths relative to it. */
function sources(dir: string, under = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "tests" || name === "node_modules" ? [] : sources(path, under);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts") ? [relative(under, path)] : [];
  });
}

describe("Trucking Concept's guard", () => {
  const service = readFileSync(join(TRUCKING, "encore.service.ts"), "utf8");
  const controllers = readdirSync(join(TRUCKING, "controllers")).filter((f) => f.endsWith(".ts"));

  // The rule the guard asks (truckingSwitchService.callRefusal → truckingCallRefusal), in its own words; who is on
  // a company's pilot is tested with the switch (services/trucking/tests/switchOver.test.ts).
  it("lets a superadmin through always, and nobody else while the company's Trucking is off", () => {
    expect(NOT_OPEN).toBe("Trucking Concept is not open to your account.");
    expect(truckingCallRefusal("superadmin", "", OFF_SWITCH, "2026-11-29")).toBeNull();
    for (const role of [...ROLES.filter((r) => r !== "superadmin"), undefined, null]) {
      expect(truckingCallRefusal(role, "u1", OFF_SWITCH, "2026-11-29"), String(role)).toBe(NOT_OPEN);
    }
    // Switched on for everybody: the company's admins, managers and users - never a warehouse account.
    const everybody = { mode: "on" as const, cutoverDay: "", pilotUserIds: [] };
    for (const role of ["admin", "manager", "user"]) expect(truckingCallRefusal(role, "u1", everybody, "2026-11-29"), role).toBeNull();
    expect(truckingCallRefusal("warehouse", "u1", everybody, "2026-11-29")).toBe(NOT_OPEN);
  });

  // Since the company switch (Owl Council 3, T6) the rule is the module's own: a superadmin, or a company's pilot
  // people once it is switched on (lib/switchOver, tested there). One path stands outside: who may use Trucking.
  it("stands before every exposed endpoint that asks for a login, after the warehouse account's own guard", () => {
    expect(service).toMatch(/middleware\(\{ target: \{ expose: true, auth: true \} \}/);
    expect(service).toMatch(/truckingSwitchService\.callRefusal\(getAuthData\(\)\)/);
    expect(service).toMatch(/APIError\.permissionDenied\(refusal\)/);
    expect(service).toMatch(/middlewares: \[warehouseRoleGuard, truckingConceptGuard\]/);
    expect(service).toMatch(/call\?\.method === "GET" && call\.path === ACCESS_PATH\) return next\(req\)/);
    expect(service).toMatch(/ACCESS_PATH = "\/trucking\/access"/);
  });

  it("leaves outside it only the haulier's own pages, which check their own link or portal session", () => {
    const noLogin = controllers.filter((file) => /auth: false/.test(readFileSync(join(TRUCKING, "controllers", file), "utf8").replace(/^\s*\/\/.*$/gm, "")));
    expect(noLogin.sort()).toEqual(["portal.controller.ts", "publicTransportOrder.controller.ts"]);
    for (const file of controllers) expect(readFileSync(join(TRUCKING, "controllers", file), "utf8"), file).not.toMatch(/api\.raw\(/);
  });

  it("leaves the endpoints other services call (expose: false) outside it, by their file name", () => {
    expect(controllers.length).toBeGreaterThan(30);
    for (const file of controllers) {
      const source = readFileSync(join(TRUCKING, "controllers", file), "utf8");
      if (file.startsWith("_")) expect(source, file).not.toMatch(/expose: true/);
      else expect(source, file).not.toMatch(/expose: false/);
    }
  });

  // A call from another service runs Trucking's guard as its user: an exposed endpoint would refuse
  // Sales' users the moment the guard came - the road quote and the overnight check (T1, trap 2).
  it("is called by the other services through its internal endpoints only", () => {
    const calls: string[] = [];
    for (const dir of readdirSync(SERVICES).filter((d) => d !== "trucking" && statSync(join(SERVICES, d)).isDirectory())) {
      for (const file of sources(join(SERVICES, dir))) {
        const text = readFileSync(join(SERVICES, dir, file), "utf8");
        if (!/import \{[^}]*\btrucking\b[^}]*\} from "~encore\/clients"/.test(text)) continue;
        for (const m of text.matchAll(/\btrucking\.([A-Za-z_]+)\(/g)) calls.push(`${dir}/${file}: ${m[1]}`);
      }
    }
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.filter((c) => !c.split(": ")[1]!.startsWith("_internal"))).toEqual([]);
    expect(calls).toContain("quotes/services/salesQuote.service.ts: _internalTruckingRate");
    expect(calls).toContain("quotes/services/tariffOvernight.service.ts: _internalTruckingRate");
  });
});
