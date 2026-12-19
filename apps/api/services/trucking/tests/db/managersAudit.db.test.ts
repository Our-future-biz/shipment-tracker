import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import type { TruckingAuditKey } from "../../interfaces/managers.interfaces";
import { AUDIT_KEYS } from "../../lib/managersAudit";
import { appendEvent, auditCounts, auditEvents, type TruckingEventInput } from "../../repositories/event.repository";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";

// What each figure of Trucking → Managers' audit line counts (Council Outlay 16, step 7), and that its list holds the
// same events. Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersAudit.db.test.ts).

type Event = [kind: TruckingEventInput["kind"], payload?: object];
const COUNTED: Record<TruckingAuditKey, Event[]> = {
  margin_approved: [["margin_approved"]],
  margin_refused: [["margin_refused"]],
  cover_released: [["trip_updated", { answer: { title: "", href: "", to: [] } }]],
  price_after_order: [
    ["trip_repriced", { facts: { afterOrder: true, priceBefore: null, priceAfter: { total: 1, currency: "CZK" } } }],
    ["partner_delivery_set", { facts: { afterOrder: true, priceBefore: { total: 1, currency: "CZK" }, priceAfter: { total: 1, currency: "EUR" } } }],
  ],
  sanctions_override: [["consignment_updated", { facts: { screeningOverride: "match" } }]],
  blocked_override: [["consignment_updated", { facts: { blockedOverride: true } }], ["trip_stamp_set", { facts: { source: "USER", blockedOverride: true } }]],
  papers_override: [["transport_order_confirmed", { facts: { papersOverride: ["insurance_expired"] } }], ["trip_stamp_set", { facts: { source: "USER", papersOverride: ["licence_expired"] } }]],
  stamp_voided: [["stamp_voided", { facts: { kind: "podReceived" } }]],
  pod_without_file: [["stamp_set", { facts: { withoutFile: true } }]],
  pod_over_remarks: [["pod_checked", { facts: { overRemarks: true } }]],
  pod_replaced: [["document_replaced", { facts: { replacedDocumentId: "d" } }]],
  return_undone: [["consignment_returned", { facts: { undone: true } }]],
  notice_cleared: [["notice_cleared"]],
  invoice_approved: [["haulier_invoice_approved", { answer: { title: "", href: "", to: [] } }]],
  invoice_auto_approved: [["haulier_invoice_approved", { reason: "Approved automatically" }]],
  invoice_rejected: [["haulier_invoice_rejected"]],
  paid_although: [["haulier_invoice_paid", { reason: "Agreed" }]],
  payment_taken_back: [["haulier_invoice_unpaid"]],
  pohoda_by_hand: [["haulier_invoice_updated", { facts: { pohodaByHand: true } }], ["haulier_invoice_updated", { facts: { pohodaByHand: false } }]],
  month_closed: [["internal_month_closed"]],
  haulier_approved: [["haulier_approved"]],
  haulier_blocked: [["haulier_blocked"]],
  haulier_unblocked: [["haulier_unblocked"]],
  tariff_activated: [["tariff_version_activated"], ["tariff_updated", { changes: { discountPercent: { before: 5, after: 6 } } }]],
  tariff_discarded: [["tariff_version_discarded"]],
  settings_changed: [["settings_updated"], ["fuel_index_set"]],
};
/** The everyday ones of the same kinds. */
const ORDINARY: Event[] = [
  ["trip_updated"],
  ["trip_repriced", { facts: { afterOrder: false } }],
  ["partner_delivery_set", { facts: { afterOrder: true, priceBefore: { total: 1, currency: "CZK" }, priceAfter: { total: 1, currency: "CZK" } } }],
  ["consignment_updated", { facts: {} }],
  ["trip_stamp_set", { facts: { source: "USER" } }],
  ["stamp_voided", { facts: { kind: "confirmed" } }],
  ["tariff_updated", { changes: { name: { before: "a", after: "b" } } }],
  ["stamp_set", { facts: { kind: "podReceived" } }],
  ["pod_checked", { facts: { condition: "CLEAN" } }],
  ["document_replaced", { facts: { podCheckCleared: true } }],
  ["consignment_returned"],
  ["haulier_invoice_paid"],
  ["haulier_invoice_updated"],
  ["portal_login"],
];

describe("the audit line", () => {
  it("counts each override once, and lists what it counts; nothing ordinary, older, the app's own or another company's", async () => {
    const [company, other] = [randomUUID(), randomUUID()];
    const add = (companyId: string, [kind, payload]: Event, byUserId: string | null = randomUUID()) => appendEvent(db, companyId, { kind, byUserId, byName: "Eva", payload: { changes: {}, ...payload } });
    for (const key of AUDIT_KEYS) for (const e of COUNTED[key]) await add(company, e);
    for (const e of ORDINARY) await add(company, e);
    const voided = COUNTED.stamp_voided[0]!;
    await add(company, voided, null);
    await add(other, voided);
    const since = new Date(Date.now() - 7 * 86_400_000);
    await db.insert(truckingEventTable).values({ companyId: company, kind: "stamp_voided", byUserId: randomUUID(), at: new Date(since.getTime() - 60_000), payload: { changes: {}, ...voided[1] } });

    const counts = await auditCounts(company, since);
    expect(counts).toEqual(Object.fromEntries(AUDIT_KEYS.map((key) => [key, COUNTED[key].length])));
    for (const key of AUDIT_KEYS) expect((await auditEvents(company, key, since, 10)).map((e) => e.kind).sort(), key).toEqual(COUNTED[key].map(([kind]) => kind).sort());
    expect(await auditEvents(company, "settings_changed", since, 1)).toHaveLength(1);
  });
});
