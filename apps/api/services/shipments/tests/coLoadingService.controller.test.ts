import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler, and the signed-in
// user comes from a stubbed getAuthData. The role check itself (lib/rbac requireRole) is the real one.
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const who = vi.hoisted(() => ({ role: "user" }));
const services = vi.hoisted(() => ({ update: vi.fn(), money: vi.fn(), saveMoney: vi.fn(), list: vi.fn(), get: vi.fn(), settings: vi.fn(), setTransit: vi.fn(), setDeliverTo: vi.fn(), setHandlingAgent: vi.fn(), saveWaitingFrom: vi.fn(), saveScreeningDays: vi.fn() }));
const sailings = vi.hoisted(() => ({ trend: vi.fn(), months: vi.fn(), setInlandWeight: vi.fn(), savePlanningPct: vi.fn() }));
const calls = vi.hoisted(() => ({ called: vi.fn() }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: COMPANY, role: who.role }) }));
vi.mock("../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../services/coLoadingFillerCall.service", () => ({ coLoadingFillerCallService: calls }));
vi.mock("../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));

import * as controller from "../controllers/coLoadingService.controller";

// A service's money settings and its trend are for managers and admins (Council Outlay 14, B4, B5),
// as every figure of Earnings is; so are its inland weight and the company's planning share. The
// screen hides them from everyone else: these tests hold the server to refusing them.

type Handler = (req: Record<string, unknown>) => Promise<unknown>;
const call = (name: keyof typeof controller, req: Record<string, unknown> = {}) => (controller[name] as unknown as Handler)({ id: "s1", ...req });
const money = { defaultBoxCosts: [{ kind: "ocean", amount: 2100, currency: "USD", note: "" }], minEarningPerWm: 80 };

const MANAGERS_ONLY: [keyof typeof controller, () => ReturnType<typeof vi.fn>, Record<string, unknown>][] = [
  ["coLoadingServiceMoney", () => services.money, {}],
  ["coLoadingServiceMoneySet", () => services.saveMoney, money],
  ["coLoadingServiceTrend", () => sailings.trend, {}],
  // Where customers bring their cargo (Council Outlay 19, S4).
  ["coLoadingServiceDeliverTo", () => services.setDeliverTo, { deliverTo: "Sklad" }],
  ["coLoadingServiceInlandWeight", () => sailings.setInlandWeight, { inlandWeightKg: 18000 }],
  ["coLoadingSettingsSet", () => sailings.savePlanningPct, { planningVolumePct: 85 }],
  // The month view (Owl Council 2, M4), a service's transit days (S7) and the day the waiting lists count from (L3).
  ["coLoadingServiceMonths", () => sailings.months, {}],
  ["coLoadingServiceTransit", () => services.setTransit, { transitDays: 18, hubDays: 3 }],
  ["coLoadingSettingsScreeningDays", () => services.saveScreeningDays, { days: 180 }],
  ["coLoadingSettingsWaitingFrom", () => services.saveWaitingFrom, { waitingFrom: "2026-12-01" }],
  // The service's handling agent, whose accounts get its sailings.
  ["coLoadingServiceHandlingAgent", () => services.setHandlingAgent, { handlingAgentId: "a1" }],
  // Editing a service after it was made.
  ["coLoadingServiceUpdate", () => services.update, { name: "Shanghai", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl" }],
];

describe("a service's money and trend, asked for over the API", () => {
  beforeEach(() => vi.clearAllMocks());

  for (const [endpoint, method, req] of MANAGERS_ONLY) {
    it(`${endpoint}: a plain user is refused, and nothing is read or written`, async () => {
      who.role = "user";
      await expect((async () => call(endpoint, req))()).rejects.toMatchObject({ code: "permission_denied" });
      expect(method()).not.toHaveBeenCalled();
    });

    it(`${endpoint}: a manager, an admin and a superadmin get through`, async () => {
      for (const role of ["manager", "admin", "superadmin"]) {
        who.role = role;
        await call(endpoint, req);
      }
      expect(method()).toHaveBeenCalledTimes(3);
    });
  }

  it("reads and writes them for the caller's own company only", async () => {
    who.role = "manager";
    await call("coLoadingServiceMoney");
    await call("coLoadingServiceMoneySet", money);
    await call("coLoadingServiceTrend");
    await call("coLoadingServiceInlandWeight", { inlandWeightKg: null });
    expect(services.money).toHaveBeenCalledWith("s1", COMPANY);
    expect(services.saveMoney).toHaveBeenCalledWith("s1", money, COMPANY, expect.any(String), undefined);
    expect(sailings.trend).toHaveBeenCalledWith("s1", COMPANY);
    expect(sailings.setInlandWeight).toHaveBeenCalledWith("s1", null, COMPANY, undefined, expect.any(String));
  });

  it("hands on what the dialog showed, apart from what is saved", async () => {
    who.role = "manager";
    const shown = { name: "Shanghai", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl" };
    await call("coLoadingServiceUpdate", { ...shown, name: "Ningbo", expected: shown });
    expect(services.update).toHaveBeenCalledWith("s1", { ...shown, name: "Ningbo" }, COMPANY, shown, expect.any(String));
    await call("coLoadingServiceInlandWeight", { inlandWeightKg: 18000, expected: null });
    expect(sailings.setInlandWeight).toHaveBeenCalledWith("s1", 18000, COMPANY, null, expect.any(String));
    await call("coLoadingServiceTransit", { transitDays: 20, hubDays: 3, expected: { transitDays: 18, hubDays: 3 } });
    expect(services.setTransit).toHaveBeenCalledWith("s1", 20, 3, COMPANY, { transitDays: 18, hubDays: 3 }, expect.any(String));
    await call("coLoadingServiceHandlingAgent", { handlingAgentId: "a2", expected: null });
    expect(services.setHandlingAgent).toHaveBeenCalledWith("s1", "a2", COMPANY, null, expect.any(String), undefined);
  });

  it("lets everyone read the settings, which carry no money", async () => {
    who.role = "user";
    await call("coLoadingSettingsGet");
    expect(services.settings).toHaveBeenCalledWith(COMPANY, "user");
  });
});
