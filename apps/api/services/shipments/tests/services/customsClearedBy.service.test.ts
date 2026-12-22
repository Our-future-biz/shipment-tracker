import { beforeEach, describe, expect, it, vi } from "vitest";

// The name behind a shipment's "cleared" for Warehouse's customs follow (Owl Council 2, C3), against stand-ins for
// its history and the company's users: the newest change of its customs status, and only when that change set it to
// cleared - a clearance changed since is none.
const history = vi.hoisted(() => ({ latestByShipmentIds: vi.fn() }));
const names = vi.hoisted(() => ({ userNames: vi.fn() }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: history }));
vi.mock("../../../../lib/superadminNames", () => ({ withSuperadminNames: async (names: Map<string, string>) => names }));
vi.mock("../../../../lib/userNames", () => names);

import { CUSTOMS_CLEARED, customsClearedBy } from "../../services/customsClearedBy.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const JOB = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const change = (newValue: string, userId = "u-eva") => ({ userId, field: "customsStatus", oldValue: "Pending", newValue, changedAt: new Date("2026-11-26T09:30:00.000Z") });

beforeEach(() => {
  vi.clearAllMocks();
  names.userNames.mockResolvedValue(new Map([["u-eva", "Eva Malá"]]));
});

describe("who cleared a shipment's customs", () => {
  it("is who made the newest change of its customs status, when that change set it to cleared - of the caller's company", async () => {
    history.latestByShipmentIds.mockResolvedValue([change(CUSTOMS_CLEARED)]);
    expect(await customsClearedBy(COMPANY, JOB)).toEqual({ name: "Eva Malá", at: "2026-11-26T09:30:00.000Z" });
    expect(history.latestByShipmentIds).toHaveBeenCalledWith(COMPANY, [{ fields: ["customsStatus"], shipmentIds: [JOB] }]);
  });

  it("is nobody when the newest change set another status: a clearance changed since is none", async () => {
    history.latestByShipmentIds.mockResolvedValue([change("Customs Inspection")]);
    expect(await customsClearedBy(COMPANY, JOB)).toEqual({ name: "", at: null });
    expect(names.userNames).not.toHaveBeenCalled();
  });

  it("is nobody with no change on record, and for what is no shipment id - nothing is read", async () => {
    history.latestByShipmentIds.mockResolvedValue([]);
    expect(await customsClearedBy(COMPANY, JOB)).toEqual({ name: "", at: null });
    history.latestByShipmentIds.mockClear();
    expect(await customsClearedBy(COMPANY, "not-an-id")).toEqual({ name: "", at: null });
    expect(history.latestByShipmentIds).not.toHaveBeenCalled();
  });

  it("names nobody it cannot find among the users, but keeps when", async () => {
    history.latestByShipmentIds.mockResolvedValue([change(CUSTOMS_CLEARED, "u-gone")]);
    expect(await customsClearedBy(COMPANY, JOB)).toEqual({ name: "", at: "2026-11-26T09:30:00.000Z" });
  });
});
