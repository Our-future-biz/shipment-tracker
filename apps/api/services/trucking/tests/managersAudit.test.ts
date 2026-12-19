import { beforeEach, describe, expect, it, vi } from "vitest";

// The audit line of Trucking → Managers (Council Outlay 16, step 7): the words of a row, who may read the list, and
// that it answers without the hauliers' names. What each figure counts is tests/db/managersAudit.db.test.ts.
const me = vi.hoisted(() => ({ userID: "m1", companyID: "c1", role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => me }));
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn() } }));
vi.mock("../repositories/event.repository", () => ({ auditCounts: vi.fn(), auditEvents: vi.fn() }));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn() } }));

import { customers } from "~encore/clients";
import { truckingManagersAudit } from "../controllers/truckingManagersAudit.controller";
import type { TruckingAuditList } from "../interfaces/managers.interfaces";
import { AUDIT_KEYS, AUDIT_LIST_LIMIT, auditRow } from "../lib/managersAudit";
import { auditCounts, auditEvents, type AuditEvent } from "../repositories/event.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { truckingManagersAuditService } from "../services/managersAudit.service";

const AT = new Date("2026-12-16T09:00:00Z");
const event = ({ payload, ...over }: Partial<Omit<AuditEvent, "payload">> & { payload?: Partial<AuditEvent["payload"]> }): AuditEvent => ({
  id: "e1", kind: "stamp_voided", customerId: null, consignmentId: null, consignmentRef: null, tripId: null, tripRef: null, byName: "Eva", at: AT, ...over, payload: { changes: {}, ...payload },
});
const NAMES = { hauliers: new Map([["h1", "Bravo"]]), tariffs: new Map([["t1", "Bravo FTL"]]) };
const shown = (e: Parameters<typeof event>[0]) => {
  const { ref, href, what, reason } = auditRow(event(e), NAMES);
  return [ref, href, what, reason];
};

describe("a row", () => {
  it("is about the consignment, the trip of a price or cover, the invoice, the tariff or the haulier", () => {
    const both = { consignmentId: "k1", consignmentRef: "TCZ1", tripId: "r1", tripRef: "LCZ1" };
    expect(shown({ ...both, payload: { summary: "POD received voided: Wrong file", reason: "Wrong file" } })).toEqual(["TCZ1", "/trucking/consignments/k1", "POD received voided", "Wrong file"]);
    expect(shown({ ...both, kind: "trip_updated", payload: { summary: "Released", reason: "Agreed" } })).toEqual(["LCZ1", "/trucking/trips/r1", "Released", "Agreed"]);
    expect(shown({ kind: "haulier_invoice_rejected", customerId: "h1", payload: { summary: "Rejected", facts: { invoiceId: "i1", invoiceNumber: "FV 1" } } }).slice(0, 2)).toEqual(["FV 1", "/trucking/haulier-invoices/i1"]);
    expect(shown({ kind: "tariff_version_discarded", customerId: "h1", payload: { tariffId: "t1", changes: { versionNo: { before: 3, after: null } } } })).toEqual(["Bravo FTL", "/trucking/tariffs/t1", "Draft v3 discarded", ""]);
    expect(shown({ kind: "haulier_blocked", customerId: "h1", payload: { reason: "Damage" } })).toEqual(["Bravo", "/trucking/hauliers/h1", "Blocked", "Damage"]);
    expect(shown({ kind: "haulier_unblocked", customerId: "gone" })[0]).toBe("Haulier");
  });

  it("says what changed where the history keeps only the fields", () => {
    expect(shown({ kind: "settings_updated", payload: { changes: { hub: { before: 1, after: 2 }, marginFloor: { before: 1, after: 2 } } } })).toEqual(["Trucking settings", "/trucking/settings", "Changed: our warehouse, margin floor", ""]);
    expect(shown({ kind: "fuel_index_set", payload: { changes: { "2026-12": { before: null, after: 8.5 } } } })[2]).toBe("Fuel index December 2026: not set → 8.5 %");
    const valid = (validTo: string | null) => shown({ kind: "tariff_version_activated", payload: { tariffId: "t1", changes: { validFrom: { before: null, after: "2026-12-01" }, validTo: { before: null, after: validTo } } } })[2];
    expect(shown({ kind: "tariff_version_activated", payload: { tariffId: "t1", versionId: "v2" } })[1]).toBe("/trucking/tariffs/t1/versions/v2");
    expect(shown({ kind: "tariff_updated", payload: { tariffId: "t1", changes: { discountPercent: { before: 5, after: 7.5 } } } })[2]).toBe("Discount 5 % → 7.5 %");
    expect(shown({ kind: "internal_month_closed", payload: { summary: "Closed", facts: { month: "2026-11" } } })[1]).toBe("/trucking?tab=internalBilling&month=2026-11");
    expect(shown({ kind: "trip_repriced", payload: { summary: "Priced 1200 CZK", facts: { afterOrder: true, priceBefore: { total: 1000, currency: "CZK" } } } })[2]).toBe("Priced 1200 CZK; the price before: 1000 CZK");
    expect([valid(null), valid("2026-12-31")]).toEqual(["Version activated, valid from 1 Dec 2026", "Version activated, valid from 1 Dec 2026 to 31 Dec 2026"]);
  });
});

describe("GET /trucking/managers-audit", () => {
  const ask = (key: string) => (truckingManagersAudit as unknown as (r: { key: string }) => Promise<{ list: TruckingAuditList }>)({ key });
  beforeEach(() => {
    vi.clearAllMocks();
    me.role = "manager";
    vi.mocked(auditEvents).mockResolvedValue([]);
    vi.mocked(tariffRepository.list).mockResolvedValue([]);
  });

  it("is for managers, and refuses a figure it does not count", async () => {
    me.role = "user";
    await expect(ask("stamp_voided")).rejects.toMatchObject({ code: "permission_denied" });
    me.role = "manager";
    await expect(ask("portal_login")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(auditEvents).not.toHaveBeenCalled();
    expect((await ask("stamp_voided")).list).toEqual({ days: 7, rows: [], capped: false });
  });

  it("lists at most 200 and says when there were more; the rows stay without the hauliers' names", async () => {
    vi.mocked(auditEvents).mockResolvedValue(Array.from({ length: AUDIT_LIST_LIMIT + 1 }, () => event({ kind: "haulier_blocked", customerId: "h1" })));
    vi.mocked(customers._internalHaulierList).mockRejectedValue(new Error("down"));
    const { list } = await ask("haulier_blocked");
    expect([list.rows.length, list.capped, list.rows[0]!.ref]).toEqual([200, true, "Haulier"]);
  });

  it("the line leaves out what did not happen, over the last 7 days", async () => {
    vi.mocked(auditCounts).mockResolvedValue({ ...Object.fromEntries(AUDIT_KEYS.map((k) => [k, 0])), stamp_voided: 2, margin_approved: 1 } as never);
    expect(await truckingManagersAuditService.line("c1", AT)).toEqual({ days: 7, items: [{ key: "margin_approved", count: 1 }, { key: "stamp_voided", count: 2 }] });
    expect(auditCounts).toHaveBeenCalledWith("c1", new Date("2026-12-09T09:00:00Z"));
  });
});
