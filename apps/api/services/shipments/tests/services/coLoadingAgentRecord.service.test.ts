import { beforeEach, describe, expect, it, vi } from "vitest";

// Who hears of a handling agent in our bell (Council Outlay 18, D7), when a service's coordinators have left the company.
const m = vi.hoisted(() => ({ coordinated: vi.fn(), users: vi.fn(), warn: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: m.warn, info: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: m.users }));
vi.mock("../../../../lib/email", () => ({ emailConfigured: () => false }));
vi.mock("../../db/db", () => ({ db: {} }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana" }));
vi.mock("../../repositories/coLoadingAgentRecord.repository", () => ({ coLoadingAgentRecordRepository: { coordinated: m.coordinated } }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: {} }));
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: {} }));

import { coLoadingAgentRecordService as record } from "../../services/coLoadingAgentRecord.service";

const boss = { userID: "u1", companyID: "c1", role: "manager" };

beforeEach(() => {
  vi.resetAllMocks();
  m.coordinated.mockResolvedValue([
    { id: "both left", coordinatorIds: ["x", "y"] },
    { id: "one left", coordinatorIds: ["x", "jana"] },
    { id: "here", coordinatorIds: ["jana"] },
  ]);
  m.users.mockResolvedValue([{ id: "jana" }, { id: "u1" }]);
});

describe("who hears of a service's agent", () => {
  it("is a manager once every coordinator named on it has left, and only then", async () => {
    expect(await record.hearer(boss)).toEqual({ userId: "u1", manager: true, unheard: ["both left"] });
    expect(m.coordinated).toHaveBeenCalledWith("c1");
  });

  it("is looked up for managers only: anyone else hears of their own services", async () => {
    expect(await record.hearer({ ...boss, role: "user" })).toEqual({ userId: "u1", manager: false, unheard: [] });
    expect(m.coordinated).not.toHaveBeenCalled();
    expect(m.users).not.toHaveBeenCalled();
  });

  it("asks for nobody when no service names a coordinator, and is not stopped by a lookup that fails", async () => {
    m.coordinated.mockResolvedValueOnce([]);
    expect((await record.hearer(boss)).unheard).toEqual([]);
    expect(m.users).not.toHaveBeenCalled();
    m.users.mockRejectedValueOnce(new Error("down"));
    expect((await record.hearer(boss)).unheard).toEqual([]);
    expect(m.warn).toHaveBeenCalledTimes(1);
  });
});
