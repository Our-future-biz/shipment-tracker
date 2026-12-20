import { beforeEach, describe, expect, it, vi } from "vitest";

// The daily retention job, company by company: a company whose claims could not be read has the rest cleared, but its
// bookings wait - that is no run of it (its Settings keep the last full run), and it is missed.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ shipments: { _internalOpenClaims: vi.fn() } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyId: string) => ({ companyID: companyId })) }));
vi.mock("../db/db", () => ({ inTx: vi.fn() }));
vi.mock("../lib/users", () => ({ userName: vi.fn() }));
vi.mock("../repositories/truckingOutbox.repository", () => ({ truckingOutboxRepository: { removeSent: vi.fn(async () => 0) } }));
vi.mock("../repositories/retention.repository", () => ({
  retentionRepository: {
    companiesWithData: vi.fn(async () => ["c1", "c2"]),
    jobsToClear: vi.fn(async () => ["j1"]),
    consignmentsToClear: vi.fn(async () => []),
    tripsWithDriver: vi.fn(async () => []),
    clearSessions: vi.fn(async () => 1),
    recordRun: vi.fn(),
  },
}));

import { shipments } from "~encore/clients";
import { retentionRepository } from "../repositories/retention.repository";
import { clearPersonalData } from "../services/retention.service";

const NOW = new Date("2026-12-18T02:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(shipments._internalOpenClaims).mockImplementation(async (_req, opts) => {
    if ((opts as { authData: { companyID: string } }).authData.companyID === "c2") throw new Error("shipments down");
    return { shipmentIds: [] };
  });
});

describe("a daily run whose claims were not read for a company", () => {
  it("is recorded for the company it cleared, not for the one whose bookings waited, which is missed", async () => {
    const missed: string[] = [];
    const runs = await clearPersonalData(NOW, null, "the daily job", missed);
    expect([...runs.keys()]).toEqual(["c1"]);
    expect(vi.mocked(retentionRepository.recordRun).mock.calls.map(([companyId]) => companyId)).toEqual(["c1"]);
    expect(missed).toEqual(["c2"]);
    // The rest of that company was still cleared.
    expect(retentionRepository.clearSessions).toHaveBeenCalledWith("c2", expect.any(Date));
  });
});
