import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));

import { ROLES } from "../rbac";
import { WAREHOUSE_FLOOR_ENDPOINTS, WAREHOUSE_FLOOR_REFUSAL, warehouseFloorRefusal } from "../warehouseFloor";

// Test Council S4-Q1 (b): inside Warehouse a warehouse account did all a plain user may - the
// money lines, the registers, supplier e-mails. It reaches only what floor mode calls.

const MODULE = join(__dirname, "../../services/warehouse");

/** Every exposed endpoint of the module, by its name. */
function exposedEndpoints(): string[] {
  const names: string[] = [];
  for (const file of readdirSync(join(MODULE, "controllers")).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(MODULE, "controllers", file), "utf8");
    for (const m of source.matchAll(/export const (\w+) = api\([^{]*\{[^}]*?\bexpose: true\b/g)) names.push(m[1]);
  }
  return names;
}

describe("a warehouse account inside Warehouse", () => {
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
      // Owner decision D3: an unannounced truck is recorded from the warehouse phone too.
      "gateMovementWalkIn",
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
      "gateMovementCreate",
      "gateMovementUpdate",
      "gateMovementOverride",
      "gateMovementVoidStamp",
      "warehouseClaimList",
      "warehouseKpis",
      "warehouseSettingsUpdate",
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
    expect(service.indexOf("warehouseCallRefusal(auth?.role, switched)")).toBeLessThan(service.indexOf("warehouseFloorRefusal(auth?.role"));
  });
});

// Review of Test Council system-26: floor mode's "Record a walk-in" (the scan box) was refused to a warehouse account -
// the list was written by hand and missed an endpoint the floor's own screens call. Here the floor-mode sources are
// read: every endpoint they call themselves, and through the hooks they use (by the members they use), is on the list.

const WEB = join(__dirname, "../../../web/src");
// The web still lives in app/warehouse-concept and calls warehouseConcept.* until Task 17 (web rename) flips these.
const FLOOR_DIR = join(WEB, "app/warehouse-concept/floor");
const SCAN_BOX = join(WEB, "app/warehouse-concept/gate-log/_components/ScanBox.tsx");

/** Every source file of floor mode (not its tests), and the scan box it opens records with. */
function floorSources(dir = FLOOR_DIR): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...floorSources(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return dir === FLOOR_DIR ? [...out, SCAN_BOX] : out;
}

/**
 * What each hook of `@/hooks` floor mode uses calls: `calls`, what the hook reads itself; `members`, for a hook that
 * hands out several calls, what each member the floor uses calls - a member not named here fails the test, so a new
 * use is looked at. The endpoints named are checked against the hook's own source below.
 */
const FLOOR_HOOKS: Record<string, { file: string; calls: string[]; members?: Record<string, string[]> }> = {
  useGateLog: { file: "hooks/useGateLog.ts", calls: ["gateMovementList"] },
  useGateRowCache: { file: "hooks/useGateLog.ts", calls: [] },
  useGateMovement: { file: "hooks/useGateLog.ts", calls: ["gateMovementFollow", "gateMovementGet"], members: { movement: [], isLoading: [], error: [], verifyPin: ["gateMovementVerifyPin"] } },
  useStampMovement: { file: "hooks/useGateLog.ts", calls: [], members: { stamp: ["gateMovementStamp"], refresh: [] } },
  useCreateWalkIn: { file: "hooks/useGateLog.ts", calls: ["gateMovementWalkIn"] },
  useGateFiles: { file: "hooks/useGateLog.ts", calls: ["gateFileList"], members: { files: [], isLoading: [], upload: ["gateFileUpload"] } },
  useWarehouseContainer: { file: "hooks/useWarehouseRecords.ts", calls: ["warehouseContainerGet"], members: { container: [], isLoading: [], error: [], onContainer: [], customsUnload: ["warehouseContainerCustomsUnload"], tally: ["warehouseContainerTally"], setStuffed: ["warehouseContainerSetStuffed"], stamp: ["warehouseContainerStamp"] } },
  // `retry` reads the zones again (warehouseZoneList); create / update / remove are the office's.
  useZones: { file: "hooks/useWarehouseRecords.ts", calls: ["warehouseZoneList"], members: { items: [], isLoading: [], isError: [], retry: [] } },
  useStockCounts: { file: "hooks/useWarehouseRecords.ts", calls: ["stockCountList"], members: { counts: [], isLoading: [], isError: [] } },
  useStockCount: { file: "hooks/useWarehouseRecords.ts", calls: ["stockCountGet"], members: { count: [], isLoading: [], isError: [], start: ["stockCountStart"], scan: ["stockCountScan"], finish: ["stockCountFinish"] } },
  useListKeys: { file: "hooks/useListKeys.ts", calls: [] },
  useUrlParam: { file: "hooks/useUrlParam.ts", calls: [] },
};

/** The hooks a source imports from `@/hooks`, and the members it uses of each (destructured, or read off a variable). */
function hookUses(source: string): { hook: string; members: string[] }[] {
  const hooks = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/hooks\/[^"]+"/g)].flatMap((m) =>
    m[1]!.split(",").map((x) => x.replace(/^\s*type\s+/, "").trim()).filter((x) => /^use[A-Z]/.test(x)),
  );
  return hooks.map((hook) => {
    const call = `=\\s*${hook}(?:<[^>]*>)?\\(`;
    const destructured = [...source.matchAll(new RegExp(`const\\s*\\{([^}]*)\\}\\s*${call}`, "g"))].flatMap((m) => m[1]!.split(",").map((x) => x.split(":")[0]!.split("=")[0]!.trim()).filter(Boolean));
    const read = [...source.matchAll(new RegExp(`const\\s+(\\w+)\\s*${call}`, "g"))].flatMap((m) => [...source.matchAll(new RegExp(`\\b${m[1]}\\.(\\w+)`, "g"))].map((x) => x[1]!));
    return { hook, members: [...new Set([...destructured, ...read])] };
  });
}

describe("what floor mode itself calls", () => {
  const sources = floorSources().map((path) => ({ path: relative(WEB, path), text: readFileSync(path, "utf8") }));

  it("reads the floor's screens, the scan box among them", () => {
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.map((s) => s.path)).toContain("app/warehouse-concept/gate-log/_components/ScanBox.tsx");
  });

  it("is on the list: every endpoint the floor calls itself", () => {
    const called = sources.flatMap((s) => [...s.text.matchAll(/warehouseConcept\.(\w+)\(/g)].map((m) => ({ path: s.path, name: m[1]! })));
    expect(called.length).toBeGreaterThan(5);
    for (const { path, name } of called) expect(warehouseFloorRefusal("warehouse", name), `${path}: ${name}`).toBeNull();
  });

  it("is on the list: every endpoint behind the hooks the floor uses, by the members it uses", () => {
    const calls = new Set<string>();
    for (const s of sources) {
      for (const { hook, members } of hookUses(s.text)) {
        const known = FLOOR_HOOKS[hook];
        expect(known, `${s.path} uses ${hook}: name what it calls in FLOOR_HOOKS`).toBeDefined();
        for (const name of known!.calls) calls.add(name);
        if (!known!.members) continue;
        for (const member of members) {
          expect(Object.keys(known!.members), `${s.path} uses ${member} of ${hook}: name what it calls in FLOOR_HOOKS`).toContain(member);
          for (const name of known!.members[member] ?? []) calls.add(name);
        }
      }
    }
    expect(calls).toContain("gateMovementWalkIn");
    for (const name of calls) expect(warehouseFloorRefusal("warehouse", name), name).toBeNull();
  });

  it("names in FLOOR_HOOKS only what each hook really calls", () => {
    for (const [hook, { file, calls, members }] of Object.entries(FLOOR_HOOKS)) {
      const source = readFileSync(join(WEB, file), "utf8");
      expect(source, hook).toMatch(new RegExp(`export (const|function) ${hook}\\b`));
      for (const name of [...calls, ...Object.values(members ?? {}).flat()]) expect(source, `${hook}: ${name}`).toMatch(new RegExp(`\\.${name}\\(`));
    }
  });
});
