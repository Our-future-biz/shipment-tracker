import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler, and the signed-in user
// comes from a stubbed getAuthData. The services are stand-ins: their rules have their own tests.
const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const parties = vi.hoisted(() => ({ recordTyped: vi.fn(), ofShipments: vi.fn() }));
const sailings = vi.hoisted(() => ({ screening: vi.fn() }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: COMPANY, role: "user" }) }));
vi.mock("../services/coLoadingPartyScreening.service", () => ({ coLoadingPartyScreeningService: parties }));
vi.mock("../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));

import * as controller from "../controllers/coLoadingScreening.controller";

type Handler = (req: Record<string, unknown>) => Promise<unknown>;
const call = (name: keyof typeof controller, req: Record<string, unknown>) => (controller[name] as unknown as Handler)(req);

describe("the parties' screening over the API (Test Council S2-Q2, S2-Q3)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records a typed party's screening as the signed-in user, and answers with the sailing's screening as it now stands", async () => {
    const now = { read: true, parties: [], unscreened: 0, hits: 0 };
    sailings.screening.mockResolvedValue(now);
    const answer = await call("coLoadingSailingScreeningRecord", { id: "s1", name: "Ningbo Tools", result: "clear", lists: "EU", note: "ok" });
    expect(parties.recordTyped).toHaveBeenCalledWith("s1", COMPANY, { userID: "u1", role: "user" }, { name: "Ningbo Tools", result: "clear", lists: "EU", note: "ok" });
    expect(sailings.screening).toHaveBeenCalledWith("s1", COMPANY);
    expect(parties.recordTyped.mock.invocationCallOrder[0]).toBeLessThan(sailings.screening.mock.invocationCallOrder[0]!);
    expect(answer).toBe(now);
  });

  it("a refused screening answers with the refusal, and the sailing is not read again", async () => {
    parties.recordTyped.mockRejectedValueOnce(Object.assign(new Error("only a manager"), { code: "permission_denied" }));
    await expect(call("coLoadingSailingScreeningRecord", { id: "s1", name: "Ningbo Tools", result: "clear", lists: "EU" })).rejects.toMatchObject({ code: "permission_denied" });
    expect(sailings.screening).not.toHaveBeenCalled();
  });

  it("reads the shipments' screening for the caller's company", async () => {
    parties.ofShipments.mockResolvedValue({ read: true, shipments: [] });
    await call("coLoadingShipmentsScreening", { shipmentIds: ["a", "b"] });
    expect(parties.ofShipments).toHaveBeenCalledWith(["a", "b"], COMPANY);
  });
});
