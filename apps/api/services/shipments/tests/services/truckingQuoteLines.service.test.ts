import { beforeEach, describe, expect, it, vi } from "vitest";

// The quote lines Trucking's own lines replaced, written into the job's history (Review 3, M1): one line each, as
// the user whose change caused it, and never twice. Run against stand-ins for the two repositories.
const audit = vi.hoisted(() => ({ rows: [] as { companyId: string; shipmentId: string; field: string; oldValue: string | null; newValue: string | null; userId: string }[] }));
const jobs = vi.hoisted(() => ({ getByIdForCompany: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: jobs }));
// The stand-in writes as the repository's one turn under its lock does: each line once, by its old value.
vi.mock("../../repositories/shipmentAudit.repository", () => ({
  shipmentAuditRepository: {
    createEachOnce: vi.fn(async (companyId: string, shipmentId: string, field: string, lines: { userId: string; oldValue: string; newValue: string | null }[]) => {
      let written = 0;
      for (const line of lines) {
        if (audit.rows.some((r) => r.field === field && r.oldValue === line.oldValue)) continue;
        audit.rows.push({ companyId, shipmentId, field, ...line });
        written++;
      }
      return written;
    }),
  },
}));

import { QUOTE_LINE_REPLACED_FIELD, quoteLinesReplacedToJob, replacedLineText } from "../../services/truckingQuoteLines.service";

const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const actor = { userID: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c04", companyID: "c1", role: "user" };
const fuel = { id: "7B0E4D53-08a5-4e5e-9a0b-0e2f6a1f1c11", side: "selling" as const, quoteNumber: "QCZROAD20261128001", description: "Fuel surcharge 10 %", amount: 1000, currency: "CZK" };
const haulier = { id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c12", side: "buying" as const, quoteNumber: "QCZROAD20261128001", description: "", amount: 8000.5, currency: "CZK" };

beforeEach(() => {
  vi.clearAllMocks();
  audit.rows.length = 0;
  jobs.getByIdForCompany.mockResolvedValue({ id: SHIPMENT, companyId: "c1" });
});

describe("quote lines replaced by Trucking, in the job's history", () => {
  it("writes who, what and how much, one line per quote line", async () => {
    expect(await quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "TCZ2026000012", lines: [fuel, haulier] })).toEqual({ written: 2 });
    expect(audit.rows).toEqual([
      {
        companyId: "c1",
        shipmentId: SHIPMENT,
        userId: actor.userID,
        field: QUOTE_LINE_REPLACED_FIELD,
        oldValue: "Selling line of quote QCZROAD20261128001: Fuel surcharge 10 % · 1,000.00 CZK (line 7b0e4d53)",
        newValue: "Replaced by Trucking's own lines (TCZ2026000012)",
      },
      expect.objectContaining({ oldValue: "Buying line of quote QCZROAD20261128001: Line · 8,000.50 CZK (line 7b0e4d53)" }),
    ]);
  });

  it("a push sent twice, and every later push of the set, writes nothing more; a line taken away since is added", async () => {
    await quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "TCZ2026000012", lines: [fuel] });
    expect(await quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "TCZ2026000012", lines: [fuel] })).toEqual({ written: 0 });
    const toll = { ...fuel, id: "8c0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c13", description: "Road toll", amount: 500 };
    expect(await quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "TCZ2026000012", lines: [fuel, toll] })).toEqual({ written: 1 });
    expect(audit.rows).toHaveLength(2);
  });

  it("two lines of the same words and amount are two lines of the history", () => {
    expect(replacedLineText(fuel)).not.toBe(replacedLineText({ ...fuel, id: "9d0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c14" }));
  });

  it("is refused for a job that is gone, or a line without its row's id", async () => {
    await expect(quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "", lines: [{ ...fuel, id: "x" }] })).rejects.toMatchObject({ code: "invalid_argument" });
    jobs.getByIdForCompany.mockResolvedValue(null);
    await expect(quoteLinesReplacedToJob(actor, { shipmentId: SHIPMENT, by: "", lines: [fuel] })).rejects.toMatchObject({ code: "not_found" });
    expect(audit.rows).toEqual([]);
  });
});
