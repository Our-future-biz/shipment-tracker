import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ role: "agent" as string, appWrite: undefined as boolean | undefined }));
const services = vi.hoisted(() => new Map<string, { middlewares?: unknown[] }>());
vi.mock("encore.dev/api", async () => ({
  ...(await import("./encoreApi.stub")),
  // The guard as Encore would run it: its own function.
  middleware: (_options: unknown, run: unknown) => run,
}));
vi.mock("encore.dev/service", () => ({
  Service: class {
    constructor(name: string, config: { middlewares?: unknown[] }) {
      services.set(name, config);
    }
  },
}));
// Warehouse's own guard is what is tried, not what it does to an answer.
vi.mock("../../services/warehouse/services/readerView", () => ({ answerFor: (payload: unknown) => payload }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: session.role, appWrite: session.appWrite }) }));

import { AGENT_ROLE, AGENT_ROLE_OPEN, AGENT_ROLE_REFUSAL, agentRoleRefusal, colleaguesAmong } from "../agentRole";
import { COMPANY_ROLES, isAdminLevel, ROLES } from "../rbac";
import { warehouseRoleGuard } from "../warehouseRoleGuard";

const SERVICES = join(__dirname, "../../services");

/** The controllers of a service, its raw endpoints included. */
const controllerFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "tests" ? [] : controllerFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });

interface Endpoint {
  service: string;
  name: string;
  method: string;
  path: string;
}

// Every endpoint the web can call, read from the code: a new one is held to the rule without a change here.
const exposed: Endpoint[] = readdirSync(SERVICES)
  .filter((service) => statSync(join(SERVICES, service)).isDirectory())
  .flatMap((service) =>
    controllerFiles(join(SERVICES, service)).flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return [...source.matchAll(/export const (\w+) = api(?:\.\w+)?(?:<[^(]*>)?\((?:\s*\/\/[^\n]*)*\s*\{([\s\S]*?)\}\s*,/g)].flatMap(([, name, options]) => {
        if (!/expose: true/.test(options!)) return [];
        const path = /path: ["'`]([^"'`]+)["'`]/.exec(options!)?.[1] ?? "";
        const methods = /method: (\[[^\]]+\]|["'][^"']+["'])/.exec(options!)?.[1] ?? "";
        return [...methods.matchAll(/["']([A-Z*]+)["']/g)].map(([, method]) => ({ service, name: name!, method: method!, path: path.replace(/[:*!]\w+/g, "7d9f1c2e-0000-4000-8000-000000000001") }));
      });
    }),
  );

type Guard = (req: unknown, next: (req: unknown) => Promise<string>) => Promise<string>;
const call = (e: Endpoint) => ({ requestMeta: { type: "api-call", method: e.method, path: e.path, api: { service: e.service, endpoint: e.name } } });

beforeEach(() => {
  session.role = "agent";
  session.appWrite = undefined;
});

describe("the handling agent's account", () => {
  it("is a role a company gives, never an admin's", () => {
    expect(ROLES).toContain(AGENT_ROLE);
    expect(COMPANY_ROLES).toContain(AGENT_ROLE);
    expect(isAdminLevel(AGENT_ROLE)).toBe(false);
  });

  it("reads its own session, its portal's sailings and nothing else", () => {
    expect(agentRoleRefusal("agent", "GET", "/auth/me")).toBeNull();
    expect(agentRoleRefusal("agent", "get", "/auth/me/")).toBeNull();
    // Its own password; nobody else's, and no link for anybody.
    expect(agentRoleRefusal("agent", "POST", "/auth/me/password")).toBeNull();
    expect(agentRoleRefusal("agent", "POST", "/auth/users/7d9f1c2e-0000-4000-8000-000000000001/password-link")).toBe(AGENT_ROLE_REFUSAL);
    const id = "7d9f1c2e-0000-4000-8000-000000000001";
    expect(agentRoleRefusal("agent", "GET", "/co-loading/agent/sailings")).toBeNull();
    expect(agentRoleRefusal("agent", "GET", `/co-loading/agent/sailings/${id}`)).toBeNull();
    // Its bookings: read what it may book, book, change, withdraw.
    for (const [method, path] of [["GET", `/co-loading/agent/sailings/${id}/shipments`], ["POST", `/co-loading/agent/sailings/${id}/bookings`], ["PUT", `/co-loading/agent/bookings/${id}`], ["POST", `/co-loading/agent/bookings/${id}/withdraw`]] as const)
      expect(agentRoleRefusal("agent", method, path), path).toBeNull();
    // On import services: its queue, and its own cargo in our boxes.
    for (const [method, path] of [["GET", `/co-loading/agent/queue`], ["POST", `/co-loading/agent/queue/received`], ["POST", `/co-loading/agent/queue/hold`], ["GET", `/co-loading/agent/news`], ["POST", `/co-loading/agent/news/seen`], ["PUT", `/co-loading/agent/mail`], ["POST", `/co-loading/agent/services/${id}/cargo`], ["PUT", `/co-loading/agent/cargo/${id}`], ["POST", `/co-loading/agent/cargo/${id}/withdraw`], ["POST", `/co-loading/agent/services/${id}/boxes`], ["POST", `/co-loading/agent/boxes/${id}/withdraw`], ["POST", `/co-loading/agent/sailings/${id}/put`], ["POST", `/co-loading/agent/sailings/${id}/take-out`], ["POST", `/co-loading/agent/sailings/${id}/move`], ["POST", `/co-loading/agent/sailings/${id}/mark`], ["POST", `/co-loading/agent/sailings/${id}/close`], ["PUT", `/co-loading/agent/sailings/${id}/box`], ["POST", `/co-loading/agent/sailings/${id}/corrections`], ["GET", "/co-loading/agent/changes"], ["POST", "/co-loading/agent/changes"], ["GET", `/co-loading/agent/changes/start/booking/${id}`], ["GET", `/co-loading/agent/changes/start/cargo/${id}`], ["POST", `/co-loading/agent/changes/${id}/withdraw`], ["GET", "/co-loading/agent/money"], ["POST", "/co-loading/agent/charges"], ["POST", `/co-loading/agent/charges/${id}/withdraw`], ["GET", "/co-loading/agent/files"], ["POST", "/co-loading/agent/files"], ["POST", `/co-loading/agent/files/${id}/withdraw`]] as const)
      expect(agentRoleRefusal("agent", method, path), path).toBeNull();
    for (const [method, path] of [
      // Our side of its charges and its queue.
      ["GET", `/co-loading/services/${id}/agent-charges`],
      ["POST", `/co-loading/agent-charges/${id}/accept`],
      // Our side of the papers: our check, the switch that shows a document, and the documents themselves.
      ["GET", `/co-loading/services/${id}/agent-files`],
      ["POST", `/co-loading/agent-files/${id}/accept`],
      ["PUT", `/shipments/${id}/agent-visibility/${id}`],
      ["PUT", `/master-jobs/${id}/agent-visibility/${id}`],
      ["GET", `/shipments/${id}/attachments`],
      ["GET", `/master-jobs/${id}/documents`],
      ["GET", `/co-loading/services/${id}/agent-queue`],
      ["POST", `/co-loading/services/${id}/agent-queue/confirm`],
      ["POST", `/co-loading/services/${id}/agent-queue/take-back`],
      ["POST", `/co-loading/agent-cargo/${id}/accept`],
      ["POST", `/co-loading/agent-boxes/${id}/approve`],
      ["GET", `/co-loading/services/${id}/agent-changes`],
      ["POST", `/co-loading/agent-changes/${id}/accept`],
      ["POST", `/co-loading/agent-changes/${id}/refuse`],
      ["GET", `/co-loading/agent-requests/cargo/${id}/screening`],
      ["GET", "/co-loading/agent-work"],
      ["PUT", `/co-loading/sailings/${id}/stage`],
      // Our own reads of the same sailings: they carry customers, remarks and what the box is earning.
      ["GET", "/co-loading/board"],
      ["GET", `/co-loading/sailings/${id}`],
      ["GET", `/co-loading/sailings/${id}/earnings`],
      // Our people's answer to its bookings.
      ["GET", `/co-loading/sailings/${id}/agent-bookings`],
      ["GET", "/co-loading/agent-bookings/waiting"],
      ["POST", `/co-loading/agent-bookings/${id}/accept`],
      ["POST", `/co-loading/agent-bookings/${id}/refuse`],
      ["POST", "/co-loading/agent/sailings"],
      ["POST", `/co-loading/agent/bookings/${id}/accept`],
      ["DELETE", `/co-loading/agent/bookings/${id}`],
      ["POST", `/co-loading/sailings/${id}/shipments`],
      ["GET", `/co-loading/agent/sailings/${id}/earnings`],
      ["GET", "/co-loading/agent/sailings/../board"],
      ["POST", "/auth/me"],
      ["GET", "/auth/me/anything"],
      ["GET", "/auth/me/../users"],
      // What the warehouse account is let into: the colleagues' names and the table layouts are not the agent's.
      ["GET", "/auth/users"],
      ["GET", "/column-templates"],
      ["GET", "/shipments"],
      ["PATCH", "/shipments/abc"],
    ]) {
      expect(agentRoleRefusal("agent", method, path), `${method} ${path}`).toBe(AGENT_ROLE_REFUSAL);
    }
    expect(agentRoleRefusal("agent", undefined, undefined)).toBe(AGENT_ROLE_REFUSAL);
    expect(AGENT_ROLE_OPEN).toHaveLength(36);
  });

  it("holds nobody else", () => {
    for (const role of [...ROLES.filter((r) => r !== "agent"), undefined, null, ""]) expect(agentRoleRefusal(role, "GET", "/shipments"), String(role)).toBeNull();
  });

  it("is nobody's colleague", () => {
    expect(colleaguesAmong([{ id: "a", role: "agent" }, { id: "b", role: "user" }, { id: "c", role: "warehouse" }]).map((u) => u.id)).toEqual(["b", "c"]);
  });
});

describe("the guards every service registers", () => {
  it("finds the app's endpoints to hold them to the rule", () => {
    // The scan above must not quietly read none: every "expose: true" of the controllers is one it found.
    const written = readdirSync(SERVICES)
      .filter((s) => statSync(join(SERVICES, s)).isDirectory())
      .flatMap((s) => controllerFiles(join(SERVICES, s)))
      .reduce((n, file) => n + [...readFileSync(file, "utf8").matchAll(/^(?!\s*(?:\/\/|\*)).*\bexpose: true\b(?!.*target)/gm)].filter(([line]) => !/target:/.test(line)).length, 0);
    expect(new Set(exposed.map((e) => `${e.service} ${e.name}`)).size).toBe(written);
    expect(exposed.every((e) => e.path && e.method)).toBe(true);
    expect(exposed.length).toBeGreaterThan(300);
  });

  it("refuses the agent at every endpoint of every service but the session read and its portal", async () => {
    const next = vi.fn(async () => "answered");
    const reached: string[] = [];
    for (const e of exposed.filter((x) => x.service !== "warehouse")) {
      await (warehouseRoleGuard as unknown as Guard)(call(e), next).then(
        () => reached.push(`${e.method} ${e.path}`),
        (err: Error) => expect(err.message, `${e.service} ${e.name}`).toBe(AGENT_ROLE_REFUSAL),
      );
    }
    expect(reached.sort()).toEqual([
      "GET /auth/me",
      "GET /co-loading/agent/changes",
      "GET /co-loading/agent/files",
      "GET /co-loading/agent/money",
      "GET /co-loading/agent/news",
      "GET /co-loading/agent/queue",
      "GET /co-loading/agent/sailings",
      "GET /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001",
      "GET /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/shipments",
      "POST /auth/me/password",
      "POST /co-loading/agent/bookings/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/boxes/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/cargo/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/changes",
      "POST /co-loading/agent/changes/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/charges",
      "POST /co-loading/agent/charges/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/files",
      "POST /co-loading/agent/files/7d9f1c2e-0000-4000-8000-000000000001/withdraw",
      "POST /co-loading/agent/news/seen",
      "POST /co-loading/agent/queue/hold",
      "POST /co-loading/agent/queue/received",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/bookings",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/close",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/corrections",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/mark",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/move",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/put",
      "POST /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/take-out",
      "POST /co-loading/agent/services/7d9f1c2e-0000-4000-8000-000000000001/boxes",
      "POST /co-loading/agent/services/7d9f1c2e-0000-4000-8000-000000000001/cargo",
      "PUT /co-loading/agent/bookings/7d9f1c2e-0000-4000-8000-000000000001",
      "PUT /co-loading/agent/cargo/7d9f1c2e-0000-4000-8000-000000000001",
      "PUT /co-loading/agent/mail",
      "PUT /co-loading/agent/sailings/7d9f1c2e-0000-4000-8000-000000000001/box",
    ]);
    expect(next).toHaveBeenCalledTimes(35);
  });

  it("refuses the agent at every endpoint of Warehouse, which has its own guard", async () => {
    await import("../../services/warehouse/encore.service");
    const guard = services.get("warehouse")!.middlewares![0] as Guard;
    const next = vi.fn(async () => "answered");
    const own = exposed.filter((e) => e.service === "warehouse");
    expect(own.length).toBeGreaterThan(20);
    for (const e of own) await expect(guard(call(e), next), e.name).rejects.toThrow(AGENT_ROLE_REFUSAL);
    expect(next).not.toHaveBeenCalled();
  });

  it("refuses a call it knows nothing about, and the mark of the app's own write opens nothing", async () => {
    const next = vi.fn(async () => "answered");
    await expect((warehouseRoleGuard as unknown as Guard)({ requestMeta: undefined }, next)).rejects.toThrow(AGENT_ROLE_REFUSAL);
    session.appWrite = true;
    await expect((warehouseRoleGuard as unknown as Guard)(call({ service: "shipments", name: "shipmentUpdate", method: "PATCH", path: "/shipments/abc" }), next)).rejects.toThrow(AGENT_ROLE_REFUSAL);
    expect(next).not.toHaveBeenCalled();
  });

  it("lets a colleague through as before", async () => {
    session.role = "user";
    await expect((warehouseRoleGuard as unknown as Guard)(call({ service: "shipments", name: "shipmentList", method: "GET", path: "/shipments" }), async () => "answered")).resolves.toBe("answered");
  });
});
