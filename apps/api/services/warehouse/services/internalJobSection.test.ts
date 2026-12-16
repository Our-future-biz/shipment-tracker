import { beforeEach, describe, expect, it, vi } from "vitest";

// Shipments' read of a job's remeasured lines. No database, no Encore runtime.
// api() hands back the handler.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("~encore/clients", () => ({}));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../db/db", () => ({ db: {} }));
const getSection = vi.hoisted(() => vi.fn());

import { warehouseService } from "./warehouse.service";
import { _internalJobSection } from "../controllers/_internalJobSection.controller";

const run = _internalJobSection as unknown as (req: { companyId: string; shipmentId: string }) => Promise<{ remeasureRows: string; informOperationsSent: string }>;

describe("the job section's endpoint for Shipments", () => {
  beforeEach(() => {
    getSection.mockReset();
    vi.spyOn(warehouseService, "getSection").mockImplementation(getSection);
  });

  it("answers the job section's remeasure_rows and inform_operations_sent", async () => {
    getSection.mockResolvedValue({ data: { remeasure_rows: '[{"qty":2}]', inform_operations_sent: "2026-12-01T10:00:00Z" } });
    expect(await run({ companyId: "c1", shipmentId: "s1" })).toEqual({ remeasureRows: '[{"qty":2}]', informOperationsSent: "2026-12-01T10:00:00Z" });
  });

  it("answers empty strings when the shipment has no job section", async () => {
    getSection.mockResolvedValue(null);
    expect(await run({ companyId: "c1", shipmentId: "s1" })).toEqual({ remeasureRows: "", informOperationsSent: "" });
  });

  it("reads the section of the asked company only", async () => {
    getSection.mockResolvedValue(null);
    await run({ companyId: "c9", shipmentId: "s7" });
    expect(getSection).toHaveBeenCalledWith("s7", "job", "c9");
  });
});
