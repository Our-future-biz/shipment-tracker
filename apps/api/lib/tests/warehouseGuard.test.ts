import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

// Warehouse on the server (Owl Council 2, C2 / T1): one guard in the module's encore.service.ts
// stands before every endpoint the web can call. Every signed-in company role goes through (role
// "warehouse" only to the floor endpoints); there is no switch to ask.

const MODULE = join(__dirname, "../../services/warehouse");

describe("Warehouse's guard", () => {
  const service = readFileSync(join(MODULE, "encore.service.ts"), "utf8");
  const controllers = readdirSync(join(MODULE, "controllers")).filter((f) => f.endsWith(".ts"));

  it("stands before every exposed endpoint, refusing a call with nobody signed in", () => {
    expect(service).toMatch(/middleware\(\{ target: \{ expose: true \} \}/);
    expect(service).toMatch(/if \(!auth\) throw APIError\.permissionDenied\(/);
    expect(service).toMatch(/APIError\.permissionDenied\(floorRefusal\)/);
  });

  it("lets every signed-in company role through without asking any switch", () => {
    expect(service).not.toMatch(/warehouseSwitch|switched\(|warehouseCallRefusal/);
    expect(service).toMatch(/warehouseFloorRefusal\(/);
    expect(service).toMatch(/answerFor\(/);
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

// Trucking on the server: the haulier's own pages stay open (they have no login of ours), as do the endpoints
// other services call. The company switch and its guard are gone; what stands before every endpoint is the
// warehouse account's guard (a floor account reaches Warehouse only).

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

describe("Trucking's guard", () => {
  const service = readFileSync(join(TRUCKING, "encore.service.ts"), "utf8");
  const controllers = readdirSync(join(TRUCKING, "controllers")).filter((f) => f.endsWith(".ts"));

  it("is gone: no switch, no pilot guard, no access endpoint; warehouseRoleGuard stays on the service", () => {
    expect(service).toMatch(/middlewares: \[warehouseRoleGuard\]/);
    expect(service).not.toMatch(/truckingConceptGuard|truckingSwitch|callRefusal|ACCESS_PATH|NOT_OPEN/);
    expect(existsSync(join(TRUCKING, "services/truckingSwitch.service.ts"))).toBe(false);
    expect(existsSync(join(TRUCKING, "lib/switchOver.ts"))).toBe(false);
    expect(controllers).not.toContain("truckingSwitch.controller.ts");
    expect(controllers).not.toContain("_internalTruckingSwitch.controller.ts");
  });

  it("leaves outside the guards only the haulier's own pages, which check their own link or portal session", () => {
    const noLogin = controllers.filter((file) => /auth: false/.test(readFileSync(join(TRUCKING, "controllers", file), "utf8").replace(/^\s*\/\/.*$/gm, "")));
    expect(noLogin.sort()).toEqual(["portal.controller.ts", "publicTransportOrder.controller.ts"]);
    for (const file of controllers) expect(readFileSync(join(TRUCKING, "controllers", file), "utf8"), file).not.toMatch(/api\.raw\(/);
  });

  it("leaves the endpoints other services call (expose: false) outside them, by their file name", () => {
    expect(controllers.length).toBeGreaterThan(30);
    for (const file of controllers) {
      const source = readFileSync(join(TRUCKING, "controllers", file), "utf8");
      if (file.startsWith("_")) expect(source, file).not.toMatch(/expose: true/);
      else expect(source, file).not.toMatch(/expose: false/);
    }
  });

  // A call from another service runs Trucking's guard as its user: an exposed endpoint would refuse
  // Sales' users - the road quote and the overnight check (T1, trap 2). The bell asks what the signed-in
  // user's own browser asked before it (services/bell), so there the guard's answer is the one it wants.
  it("is called by the other services through its internal endpoints only", () => {
    const calls: string[] = [];
    for (const dir of readdirSync(SERVICES).filter((d) => d !== "trucking" && d !== "bell" && statSync(join(SERVICES, d)).isDirectory())) {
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
