import { beforeEach, describe, expect, it, vi } from "vitest";

// The audit line of Trucking → Managers (Council Outlay 16, step 7): the words of a row, who may read the list, and
// that it answers without the hauliers' names. What each figure counts is tests/db/managersAudit.db.test.ts.
const me = vi.hoisted(() => ({ userID: "m1", companyID: "c1", role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => me }));
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(), _internalScreeningsCleared: vi.fn() } }));
vi.mock("../../../lib/userNames", () => ({ userRefs: vi.fn(async () => new Map([["u9", { name: "Petra", email: "p@x.cz", role: "manager" }]])) }));
vi.mock("../repositories/event.repository", () => ({ auditCounts: vi.fn(), auditEvents: vi.fn() }));
vi.mock("../repositories/tariff.repository", () => ({ tariffRepository: { list: vi.fn() } }));

import { customers } from "~encore/clients";
import ExcelJS from "exceljs";
import { truckingManagersAudit, truckingManagersAuditExport } from "../controllers/truckingManagersAudit.controller";
import type { TruckingAuditList } from "../interfaces/managers.interfaces";
import { AUDIT_KEYS, AUDIT_LIST_LIMIT, auditRow } from "../lib/managersAudit";
import { auditCounts, auditEvents, type AuditEvent } from "../repositories/event.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { truckingManagersAuditService } from "../services/managersAudit.service";

const AT = new Date("2026-12-16T09:00:00Z");
const event = ({ payload, ...over }: Partial<Omit<AuditEvent, "payload">> & { payload?: Partial<AuditEvent["payload"]> }): AuditEvent => ({
  id: "e1", kind: "stamp_voided", customerId: null, consignmentId: null, consignmentRef: null, tripId: null, tripRef: null, byName: "Eva", at: AT, keys: ["stamp_voided"], ...over, payload: { changes: {}, ...payload },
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
    expect(shown({ kind: "settings_updated", payload: { changes: { hub: { before: 1, after: 2 }, marginFloor: { before: 1, after: 2 } } } })).toEqual(["Trucking settings", "/trucking/settings", "Our warehouse 1 → 2; margin floor 1 → 2", ""]);
    expect(shown({ kind: "fuel_index_set", payload: { changes: { "2026-12": { before: null, after: 8.5 } } } })[2]).toBe("Fuel index December 2026: not set → 8.5 %");
    const valid = (validTo: string | null) => shown({ kind: "tariff_version_activated", payload: { tariffId: "t1", changes: { validFrom: { before: null, after: "2026-12-01" }, validTo: { before: null, after: validTo } } } })[2];
    expect(shown({ kind: "tariff_version_activated", payload: { tariffId: "t1", versionId: "v2" } })[1]).toBe("/trucking/tariffs/t1/versions/v2");
    expect(shown({ kind: "tariff_updated", payload: { tariffId: "t1", changes: { discountPercent: { before: 5, after: 7.5 } } } })[2]).toBe("Discount 5 % → 7.5 %");
    expect(shown({ kind: "internal_month_closed", payload: { summary: "Closed", facts: { month: "2026-11" } } })[1]).toBe("/trucking?tab=internalBilling&month=2026-11");
    expect(shown({ kind: "trip_repriced", payload: { summary: "Priced 1200 CZK", facts: { afterOrder: true, priceBefore: { total: 1000, currency: "CZK" } } } })[2]).toBe("Priced 1200 CZK; the price before: 1000 CZK");
    expect(shown({ kind: "accrual_month_closed", payload: { summary: "Closed", facts: { month: "2026-11" } } }).slice(0, 2)).toEqual(["Month-end", "/trucking?tab=reports&month=2026-11"]);
    expect([valid(null), valid("2026-12-31")]).toEqual(["Version activated, valid from 1 Dec 2026", "Version activated, valid from 1 Dec 2026 to 31 Dec 2026"]);
  });
});

// Owl Council 4, m8: what a setting was and is, not only its name.
describe("a changed setting", () => {
  const said = (key: string, before: unknown, after: unknown) => shown({ kind: "settings_updated", payload: { changes: { [key]: { before, after } } } })[2];
  it("says each value that differs, a thing with a code by its name, and of a long text only that it changed", () => {
    expect(said("marginFloor", { percent: 10, minAmountCzk: 500 }, { percent: 2, minAmountCzk: 500 })).toBe("Margin floor: % 10 → 2");
    const level = (code: string, label: string, days: number | null) => ({ code, label, transitDays: days });
    expect(said("serviceLevels", [level("STD", "Standard", 2), level("EXP", "Express", 1)], [level("STD", "Standard", 3), level("EXP", "Express", null)])).toMatch(/Standard, .* 2 → 3; .*Express, .* 1 → not set$/);
    expect(said("serviceLevels", [level("STD", "Standard", 2)], [level("STD", "Standard", 2), level("EXP", "Express", 1)])).toMatch(/Express added$/);
    expect(said("hub", { street: "a".repeat(80) }, { street: "b".repeat(80) })).toMatch(/ changed$/);
  });
});

const CLEARING = { id: "s1", customerId: "k9", companyName: "Delta", before: "match" as const, lists: "EU", note: "Another company", byUserId: "u9", by: "p@x.cz", at: "2026-12-16T10:00:00.000Z" };
const ZERO = Object.fromEntries(AUDIT_KEYS.map((k) => [k, 0]));
beforeEach(() => {
  vi.clearAllMocks();
  me.role = "manager";
  vi.mocked(auditCounts).mockResolvedValue({ ...ZERO, stamp_voided: 2, margin_approved: 1 } as never);
  vi.mocked(auditEvents).mockResolvedValue([]);
  vi.mocked(tariffRepository.list).mockResolvedValue([]);
  vi.mocked(customers._internalScreeningsCleared).mockResolvedValue({ count: 0, clearings: [] });
});

describe("GET /trucking/managers-audit", () => {
  type Ask = { key?: string; from?: string; to?: string };
  const ask = (req: Ask) => (truckingManagersAudit as unknown as (r: Ask) => Promise<{ list: TruckingAuditList }>)(req);
  const exported = async (req: Ask) => {
    const { file } = await (truckingManagersAuditExport as unknown as (r: Ask) => Promise<{ file: { fileName: string; fileBase64: string } }>)(req);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(file.fileBase64, "base64") as never);
    return { name: file.fileName, rows: (sheet: string) => (wb.getWorksheet(sheet)!.getSheetValues() as unknown[][]).slice(2).map((r) => r?.slice(1)) };
  };
  const FIGURES = [{ key: "margin_approved", label: "Margins approved below the floor", count: 1 }, { key: "stamp_voided", label: "Stamps voided", count: 2 }];

  it("is for managers, and refuses a figure it does not count and a period that is none", async () => {
    me.role = "user";
    await expect(ask({ key: "stamp_voided" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(exported({})).rejects.toMatchObject({ code: "permission_denied" });
    me.role = "manager";
    for (const bad of [{ key: "portal_login" }, { from: "2026-12-01" }, { from: "2026-12-32", to: "2026-12-33" }, { from: "2026-12-05", to: "2026-12-01" }]) {
      await expect(ask(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_argument" });
    }
    expect(auditEvents).not.toHaveBeenCalled();
    expect((await ask({ key: "stamp_voided" })).list).toEqual({ period: null, days: 7, figures: FIGURES, notKnown: [], rows: [], capped: false });
  });

  it("takes a period of at most 366 days, as Reports does", async () => {
    await expect(ask({ from: "2000-01-01", to: "2099-12-31" })).rejects.toMatchObject({ code: "invalid_argument", message: "The period can be at most 366 days" });
    await expect(ask({ from: "2025-12-15", to: "2026-12-16" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(auditCounts).not.toHaveBeenCalled();
    expect((await ask({ from: "2025-12-16", to: "2026-12-16" })).list.period).toEqual({ from: "2025-12-16", to: "2026-12-16" });
  });

  it("lists at most 200 and says when there were more; the rows stay without the hauliers' names", async () => {
    vi.mocked(auditEvents).mockResolvedValue(Array.from({ length: AUDIT_LIST_LIMIT + 1 }, () => event({ kind: "haulier_blocked", customerId: "h1" })));
    vi.mocked(customers._internalHaulierList).mockRejectedValue(new Error("down"));
    const { list } = await ask({ key: "haulier_blocked" });
    expect([list.rows.length, list.capped, list.rows[0]!.ref]).toEqual([200, true, "Haulier"]);
  });

  // Owl Council 4, K25.
  it("takes Prague days, both included, and lists everything with the sanctions matches cleared among it", async () => {
    vi.mocked(auditEvents).mockResolvedValue([event({})]);
    vi.mocked(customers._internalScreeningsCleared).mockResolvedValue({ count: 1, clearings: [CLEARING] });
    const { list } = await ask({ from: "2026-12-01", to: "2026-12-16" });
    const period = { from: new Date("2026-11-30T23:00:00Z"), to: new Date("2026-12-16T23:00:00Z") };
    expect(auditCounts).toHaveBeenCalledWith("c1", period);
    expect(auditEvents).toHaveBeenCalledWith("c1", null, period, AUDIT_LIST_LIMIT + 1);
    expect(list.period).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(list.figures.map((f) => f.key)).toEqual(expect.arrayContaining(["sanctions_cleared", "stamp_voided"]));
    expect(list.rows.map((r) => [r.ref, r.href, r.who, r.keys])).toEqual([
      ["Delta", "/customers/k9", "Petra", ["sanctions_cleared"]],
      ["Trucking settings", expect.any(String), "Eva", ["stamp_voided"]],
    ]);
    expect(list.rows[0]).toMatchObject({ what: "Sanctions screening set from a match to clear (EU)", reason: "Another company" });
  });

  it("goes to Excel with who, when, what and why, and how many each figure counts", async () => {
    vi.mocked(auditEvents).mockResolvedValue([event({ consignmentId: "k1", consignmentRef: "TCZ1", payload: { summary: "Voided: Wrong", reason: "Wrong" } })]);
    const x = await exported({ from: "2026-12-01", to: "2026-12-16" });
    expect(x.name).toBe("trucking-audit-2026-12-01_2026-12-16.xlsx");
    expect(x.rows("Audit")).toEqual([["2026-12-16", "10:00", "Stamps voided", "TCZ1", "Eva", "Voided", "Wrong"]]);
    expect(x.rows("Figures").slice(0, 2)).toEqual([["Margins approved below the floor", 1], ["Stamps voided", 2]]);
  });

  it("the line leaves out what did not happen, over the last 7 Prague days, as Reports has them", async () => {
    expect(await truckingManagersAuditService.line("c1", AT)).toEqual({ days: 7, items: FIGURES, notKnown: [] });
    expect(auditCounts).toHaveBeenCalledWith("c1", { from: new Date("2026-12-09T23:00:00Z"), to: AT });
  });

  it("says when the Customer Database could not be asked, never a zero", async () => {
    vi.mocked(customers._internalScreeningsCleared).mockRejectedValue(new Error("down"));
    expect((await truckingManagersAuditService.line("c1", AT)).notKnown).toEqual(["sanctions matches cleared in the Customer Database"]);
    expect((await ask({})).list).toMatchObject({ figures: FIGURES, notKnown: ["sanctions matches cleared in the Customer Database"] });
  });
});
