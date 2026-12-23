import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler, and the signed-in
// user comes from a stubbed getAuthData.
vi.mock("encore.dev/api", () => ({ api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "co", role: "user" }) }));
const screening = vi.hoisted(() => ({ lastOf: vi.fn(), matchedNamed: vi.fn() }));
vi.mock("../services/screening.service", () => ({ screeningService: screening }));

import { _internalScreeningOf } from "../controllers/_internalScreeningOf.controller";

type Handler = (req: { customerIds: string[]; nameKeys?: string[] }) => Promise<{ parties: unknown[]; named?: unknown[] }>;
const call = _internalScreeningOf as unknown as Handler;

// Review money M2: Shipments asks, with the ids, for the companies that matched whose name reads as a
// name typed by hand on its Co-Loading shipments - in the caller's company only.
describe("the parties' screening another service asks for", () => {
  const acme = { id: "c-acme", companyName: "Acme", result: "clear", screenedAt: "2026-11-01T08:00:00.000Z" };
  const ningbo = { id: "c-ningbo", companyName: "Ningbo Tools", result: "match", screenedAt: "2026-11-02T08:00:00.000Z" };
  beforeEach(() => {
    vi.clearAllMocks();
    screening.lastOf.mockResolvedValue([acme]);
    screening.matchedNamed.mockResolvedValue([ningbo]);
  });

  it("answers the companies that matched by the names typed by hand, in the caller's company", async () => {
    expect(await call({ customerIds: ["c-acme"], nameKeys: ["ningbo tools"] })).toEqual({ parties: [acme], named: [ningbo] });
    expect(screening.lastOf).toHaveBeenCalledWith("co", ["c-acme"], false);
    expect(screening.matchedNamed).toHaveBeenCalledWith("co", ["ningbo tools"]);
  });

  it("reads deleted companies only when asked to, as Co-Loading does", async () => {
    await (call as unknown as (req: object) => Promise<unknown>)({ customerIds: ["c-acme"], withDeleted: true });
    expect(screening.lastOf).toHaveBeenCalledWith("co", ["c-acme"], true);
  });

  it("answers as before when no names are asked: Trucking asks by id only", async () => {
    expect(await call({ customerIds: ["c-acme"] })).toEqual({ parties: [acme] });
    expect(screening.matchedNamed).not.toHaveBeenCalled();
  });
});
