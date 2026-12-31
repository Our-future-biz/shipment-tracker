import { beforeEach, describe, expect, it, vi } from "vitest";

const people = vi.hoisted(() => ({ companyUsers: vi.fn(), requireUserEmail: vi.fn((email: string) => email.toLowerCase()), userEmailOf: vi.fn(async () => " Me@CTO.cz ") }));
const screenings = vi.hoisted(() => ({ partiesOfShipments: vi.fn(async () => []), typedOf: vi.fn(async () => new Map()) }));
const judged = vi.hoisted(() => vi.fn());
const last = vi.hoisted(() => vi.fn());
const records = vi.hoisted(() => ({ limitToldSince: vi.fn() }));
const record = vi.hoisted(() => ({ add: vi.fn() }));
const { rates, company } = vi.hoisted(() => ({ rates: vi.fn(), company: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ fx: { fxRatesOn: rates }, customers: { customerGet: company } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../../../lib/companyUsers", () => people);
vi.mock("../../lib/coLoadingScreening", () => ({ sailingScreening: judged }));
vi.mock("../../repositories/coLoadingPartyScreening.repository", () => ({ coLoadingPartyScreeningRepository: screenings }));
vi.mock("../../services/coLoadingScreeningRead", () => ({ lastScreeningsOf: last }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Agent Wang" }));
vi.mock("../../repositories/coLoadingAgentRecord.repository", () => ({ coLoadingAgentRecordRepository: records }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: record }));

import { AGENT_DAILY_MAX } from "../../lib/coLoadingAgentQueue";
import { requireUnderDaily, withDailyLimit } from "../../services/coLoadingAgentLimit";
import { moneyOfRequest, inChargeOf, requireScreened } from "../../services/coLoadingRequestAccept";

const staff = { userID: "u1", companyID: "c", role: "user" };
const boss = { ...staff, role: "manager" };
const request = { id: "r", kind: "routed", agentCustomerId: "agent", shipmentId: null, shipper: "Tools", consignee: "Trade" };
const party = (state: string) => ({ name: "Tools", roles: ["Shipper"], state });
const stands = (state: string, more: object = {}) => judged.mockReturnValue({ read: true, unscreened: state === "none" ? 1 : 0, hits: state === "match" ? 1 : 0, parties: [party(state)], ...more });

beforeEach(() => {
  vi.clearAllMocks();
  last.mockResolvedValue({ byId: new Map(), matchedByName: new Map() });
  people.companyUsers.mockResolvedValue([{ id: "floor", email: "floor@cto.cz", role: "warehouse" }, { id: "eva", email: "eva@cto.cz", role: "user" }]);
});

describe("who has the new shipment in charge", () => {
  it("is who was picked, else the service's first coordinator still here, else whoever accepts", async () => {
    expect(await inChargeOf("Petr@cto.cz", ["eva"], staff)).toBe("petr@cto.cz");
    expect(await inChargeOf(undefined, ["left", "floor", "eva"], staff)).toBe("eva@cto.cz");
    expect(await inChargeOf(undefined, ["left"], staff)).toBe("me@cto.cz");
    expect(await inChargeOf(undefined, [], { ...staff, role: "superadmin" })).toBe("");
  });
});

describe("the sanctions screening of a request", () => {
  it("screens a routed request's agent with its typed parties, as it becomes the customer", async () => {
    stands("clear");
    expect(await requireScreened(request, undefined, staff)).toBe("");
    expect(judged.mock.calls[0]![0]).toEqual([expect.objectContaining({ customerId: "agent", shipper: "Tools", consignee: "Trade" })]);
    await requireScreened({ ...request, kind: "nominated" }, undefined, staff);
    expect(judged.mock.calls[1]![0]).toEqual([expect.objectContaining({ customerId: null })]);
  });

  it("lets a party nobody screened through, and leaves a match to a manager with a reason", async () => {
    stands("none");
    expect(await requireScreened(request, undefined, staff)).toBe("");
    stands("match");
    await expect(requireScreened(request, "Checked", staff)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(requireScreened(request, " ", boss)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(requireScreened(request, "x".repeat(301), boss)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await requireScreened(request, " Another company ", boss)).toBe("Tools matched in sanctions screening. Accepted all the same: Another company");
  });

  it("is a manager's while it cannot be read", async () => {
    stands("clear", { read: false });
    await expect(requireScreened(request, undefined, staff)).rejects.toMatchObject({ code: "unavailable" });
    expect(await requireScreened(request, undefined, boss)).toMatch(/could not be read/);
  });
});

describe("the daily limit of an agent's account", () => {
  const send = (made: number) => withDailyLimit({ serviceId: "lane", agentCustomerId: "agent" }, { userID: "ag1", companyID: "c" }, async () => (requireUnderDaily(made), "sent"));

  it("takes the hundredth request and refuses the next, telling our managers once a day", async () => {
    expect(await send(AGENT_DAILY_MAX - 1)).toBe("sent");
    records.limitToldSince.mockResolvedValueOnce(false).mockResolvedValue(true);
    await expect(send(AGENT_DAILY_MAX)).rejects.toMatchObject({ code: "resource_exhausted" });
    await expect(send(AGENT_DAILY_MAX)).rejects.toMatchObject({ code: "resource_exhausted" });
    expect(record.add).toHaveBeenCalledTimes(1);
    expect(record.add).toHaveBeenCalledWith("agent", expect.objectContaining({ did: "limit", agentText: "" }), expect.anything());
  });

  it("passes any other refusal on as it is", async () => {
    await expect(withDailyLimit({ serviceId: "lane", agentCustomerId: "agent" }, { userID: "ag1", companyID: "c" }, async () => Promise.reject(new Error("other")))).rejects.toThrow("other");
    expect(record.add).not.toHaveBeenCalled();
  });
});

describe("a booking's amounts, as they are about to be accepted", () => {
  const charges = [
    { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" },
    { type: "collectable" as const, what: "Pick-up", amount: 40, currency: "CNY" },
  ];
  it("are added up by currency, and a currency the agent is not billed in is named", async () => {
    rates.mockResolvedValue({ rates: [{ currency: "EUR", rate: 25 }] });
    company.mockResolvedValue({ customer: { currency: "USD", secondaryCurrencies: ["EUR"] } });
    expect(await moneyOfRequest(charges, "a1")).toEqual({ totals: [{ currency: "EUR", revenue: 100, collectable: 0, czk: 2500 }, { currency: "CNY", revenue: 0, collectable: 40, czk: null }], usual: ["USD", "EUR"], unusual: ["CNY"] });
    expect(await moneyOfRequest([], "a1")).toBeNull();
  });
  it("warn of nothing that could not be read", async () => {
    rates.mockRejectedValue(new Error("down"));
    company.mockRejectedValue(new Error("down"));
    expect(await moneyOfRequest(charges, "a1")).toMatchObject({ usual: [], unusual: [], totals: [{ czk: null }, { czk: null }] });
  });
});
