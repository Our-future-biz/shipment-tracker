import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ _internalAgentCompany: vi.fn() }));
const repo = vi.hoisted(() => ({ get: vi.fn(), comingOfServices: vi.fn(), onTheWaterOfServices: vi.fn(), boxShipments: vi.fn(), boxShipmentsOf: vi.fn(), agentShipmentsOf: vi.fn() }));
const lanes = vi.hoisted(() => ({ list: vi.fn(), planningVolumePct: vi.fn(async () => 85) }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ auth }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/coLoadingSailing.service", () => ({
  toItem: (r: object) => ({ ...r }),
  masterJobArrivalsOf: async () => new Map(),
  fillOf: () => ({ containerType: "40' HC", capacity: null, volume: null, weight: null, fullPct: null, limitedBy: null, totals: { shipments: 0, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 }, missing: { weight: 0, volume: 0 }, notCounted: 0, rows: [] }),
}));

import { coLoadingAgentService as service } from "../../services/coLoadingAgent.service";

// Whose sailings the agent portal answers: an agent's own by its account, never by what the request says.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MINE = "aaaaaaaa-1111-4111-8111-111111111111";
const THEIRS = "bbbbbbbb-2222-4222-8222-222222222222";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const agent = { companyID: COMPANY, role: "agent" };
const staff = { companyID: COMPANY, role: "user" };
const lane = (id: string, handlingAgentId: string | null) => ({ id, name: id, direction: "import", mode: "sea_lcl", inlandWeightKg: null, transitDays: null, hubDays: null, handlingAgentId });

beforeEach(() => {
  vi.clearAllMocks();
  auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: MINE });
  lanes.list.mockResolvedValue([lane("mine", MINE), lane("theirs", THEIRS), lane("nobody", null)]);
  for (const read of [repo.comingOfServices, repo.onTheWaterOfServices, repo.agentShipmentsOf, repo.boxShipments]) read.mockResolvedValue([]);
  repo.boxShipmentsOf.mockResolvedValue(new Map());
  repo.comingOfServices.mockResolvedValue([{ id: SAILING, serviceId: "mine", vessel: "WEEK 2" }]);
});

describe("the agent portal's sailings", () => {
  it("are those of the services that name the agent's own company, whoever the request asks for", async () => {
    const answer = await service.sailings(agent, THEIRS);
    expect(answer).toMatchObject({ services: 1, coming: [{ id: SAILING, serviceLabel: "mine" }] });
    expect(repo.comingOfServices).toHaveBeenCalledWith(["mine"], COMPANY, expect.any(String), true);
    expect(repo.agentShipmentsOf).toHaveBeenCalledWith([SAILING], MINE, COMPANY);
    // A closed service is left out for managers too: the portal is the agent's.
    expect(lanes.list).toHaveBeenCalledWith(COMPANY, "user");
  });

  it("are none, and nothing is read, for an agent no service names", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: "dddddddd-4444-4444-8444-444444444444" });
    expect(await service.sailings(agent)).toEqual({ coming: [], onTheWater: [], services: 0 });
    expect(repo.comingOfServices).not.toHaveBeenCalled();
  });

  it("are refused to an agent's account without a company", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: null });
    await expect(service.sailings(agent, MINE)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("are shown to our own people as the agent they pick, and to nobody as none", async () => {
    await service.sailings(staff, THEIRS.toUpperCase());
    expect(repo.comingOfServices).toHaveBeenCalledWith(["theirs"], COMPANY, expect.any(String), true);
    expect(auth._internalAgentCompany).not.toHaveBeenCalled();
    for (const asked of [undefined, "", "abc"]) await expect(service.sailings(staff, asked)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("one sailing of the agent portal", () => {
  it("is not found on a service that does not name the agent, whoever the request asks for", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "theirs" });
    await expect(service.sailing(SAILING, agent, THEIRS)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    repo.get.mockResolvedValue(null);
    await expect(service.sailing(SAILING, agent)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    await expect(service.sailing("abc", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.boxShipments).not.toHaveBeenCalled();
  });

  it("is answered with its box on a service that does", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", vessel: "WEEK 2" });
    expect(await service.sailing(SAILING, agent)).toMatchObject({ sailing: { id: SAILING }, box: { own: [], others: { shipments: 0 } } });
    expect(repo.get).toHaveBeenCalledWith(SAILING, COMPANY);
  });
});
