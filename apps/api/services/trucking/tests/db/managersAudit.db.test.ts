import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { appendEvent, auditCounts, auditEvents, marginsApproved, type TruckingEventAuditKey, type TruckingEventInput } from "../../repositories/event.repository";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";

// What each figure of Trucking → Managers' audit line counts (Council Outlay 16, step 7), and that its list holds the
// same events. Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersAudit.db.test.ts).

type Event = [kind: TruckingEventInput["kind"], payload?: object];
const EARLIER = new Date(Date.now() - 3 * 86_400_000).toISOString();
// An ordinary stamp's time: an hour after the file loads, so never on a day before its event's own time (the database's
// now, taken later) - also when Prague's midnight falls between the two.
const LATER = new Date(Date.now() + 3_600_000).toISOString();
const set = (after: string) => ({ before: null, after });
const COUNTED: Record<TruckingEventAuditKey, Event[]> = {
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
  stamp_backdated: [
    ["stamp_set", { facts: { kind: "delivered" }, changes: { delivered: set(EARLIER) } }],
    ["trip_stamp_set", { facts: { source: "USER" }, changes: { departed: set(EARLIER) } }],
    ["trip_stamp_set", { facts: { source: "USER" }, changes: { arrived: set(EARLIER) } }],
  ],
  pod_without_file: [["stamp_set", { facts: { withoutFile: true } }]],
  pod_over_remarks: [["pod_checked", { facts: { overRemarks: true } }]],
  pod_replaced: [["document_replaced", { facts: { replacedDocumentId: "d" } }]],
  return_undone: [["consignment_returned", { facts: { undone: true } }]],
  notice_cleared: [["notice_cleared"]],
  charges_set: [["trip_charges_set"]],
  cost_absorbed: [["exception_decided", { facts: { decision: "ABSORB", amount: 500 } }]],
  haulier_extra: [["exception_decided", { facts: { decision: "RECHARGE", amount: 500, haulierExtra: { amount: 300, currency: "CZK" } } }]],
  invoice_approved: [["haulier_invoice_approved", { answer: { title: "", href: "", to: [] } }]],
  invoice_auto_approved: [["haulier_invoice_approved", { reason: "Approved automatically" }]],
  invoice_rejected: [["haulier_invoice_rejected"]],
  paid_although: [["haulier_invoice_paid", { reason: "Agreed" }]],
  payment_taken_back: [["haulier_invoice_unpaid"]],
  pohoda_by_hand: [["haulier_invoice_updated", { facts: { pohodaByHand: true } }], ["haulier_invoice_updated", { facts: { pohodaByHand: false } }]],
  month_closed: [["internal_month_closed"], ["accrual_month_closed"]],
  internal_reversed: [["internal_reversed"]],
  haulier_approved: [["haulier_approved"]],
  haulier_blocked: [["haulier_blocked"]],
  haulier_unblocked: [["haulier_unblocked"]],
  bank_account_changed: [["profile_updated", { changes: { bankAccounts: { before: [], after: ["1/0100"] } } }]],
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
  ["exception_decided", { facts: { decision: "ABSORB", amount: 0 } }],
  ["profile_updated", { changes: { note: { before: "a", after: "b" } } }],
  ["stamp_set", { facts: { kind: "delivered" }, changes: { delivered: set(LATER) } }],
];
const KEYS = Object.keys(COUNTED) as TruckingEventAuditKey[];

describe("the audit line", () => {
  it("counts an approval that absorbs the difference twice: as an approval and as a cost absorbed", async () => {
    const company = randomUUID();
    for (const differenceAction of ["ABSORB", "RECHARGE"]) {
      await appendEvent(db, company, { kind: "haulier_invoice_approved", byUserId: randomUUID(), byName: "Eva", payload: { changes: {}, answer: { title: "", href: "", to: [] }, facts: { differenceAction } } });
    }
    const all = await auditEvents(company, null, { from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) }, 10);
    expect(all.map((e) => [...e.keys].sort()).sort((a, b) => a.length - b.length)).toEqual([["invoice_approved"], ["cost_absorbed", "invoice_approved"]]);
  });

  it("adds up the margins approved below the floor, each consignment at its last approval (Owl Council 4, K28)", async () => {
    const company = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
    const approve = (consignmentId: string, marginCzk: number, at: Date, companyId = company) =>
      db.insert(truckingEventTable).values({ companyId, kind: "margin_approved", consignmentId, byUserId: randomUUID(), at, payload: { changes: {}, facts: { marginCzk } } });
    await approve(a, -5000, minutesAgo(30));
    await approve(a, -300.5, minutesAgo(20));
    await approve(b, 100, minutesAgo(10));
    await approve(b, -9999, minutesAgo(90));
    await approve(randomUUID(), -1, minutesAgo(10), randomUUID());
    const period = { from: minutesAgo(60), to: new Date() };
    expect(await marginsApproved(company, period)).toEqual({ consignments: 2, marginCzk: -200.5 });
    expect(await marginsApproved(randomUUID(), period)).toEqual({ consignments: 0, marginCzk: 0 });
  });

  it("counts each override once, and lists what it counts; nothing ordinary, older, the app's own or another company's", async () => {
    const [company, other] = [randomUUID(), randomUUID()];
    const add = (companyId: string, [kind, payload]: Event, byUserId: string | null = randomUUID()) => appendEvent(db, companyId, { kind, byUserId, byName: "Eva", payload: { changes: {}, ...payload } });
    for (const key of KEYS) for (const e of COUNTED[key]) await add(company, e);
    for (const e of ORDINARY) await add(company, e);
    const voided = COUNTED.stamp_voided[0]!;
    await add(company, voided, null);
    await add(other, voided);
    const since = new Date(Date.now() - 7 * 86_400_000);
    await db.insert(truckingEventTable).values({ companyId: company, kind: "stamp_voided", byUserId: randomUUID(), at: new Date(since.getTime() - 60_000), payload: { changes: {}, ...voided[1] } });

    const period = { from: since, to: new Date(Date.now() + 60_000) };
    const counts = await auditCounts(company, period);
    expect(counts).toEqual(Object.fromEntries(KEYS.map((key) => [key, COUNTED[key].length])));
    for (const key of KEYS) expect((await auditEvents(company, key, period, 10)).map((e) => e.kind).sort(), key).toEqual(COUNTED[key].map(([kind]) => kind).sort());
    expect(await auditEvents(company, "settings_changed", period, 1)).toHaveLength(1);

    // All of them at once, each with the figures that count it; nothing after the period ends.
    const all = await auditEvents(company, null, period, 1000);
    const byKey = Object.fromEntries(KEYS.map((key) => [key, all.filter((e) => e.keys.includes(key)).length]));
    expect(byKey).toEqual(counts);
    expect(all.every((e) => e.keys.length > 0)).toBe(true);
    expect(await auditEvents(company, null, { from: new Date(since.getTime() - 120_000), to: since }, 10)).toHaveLength(1);
  });

  it("counts a pick-up run's arrival given an earlier day once, not once more for each consignment it picked up", async () => {
    const company = randomUUID();
    const byUserId = randomUUID();
    const tripId = randomUUID();
    const add = (kind: TruckingEventInput["kind"], payload: object, consignmentId: string | null = null) =>
      appendEvent(db, company, { kind, tripId, consignmentId, byUserId, byName: "Eva", payload: { changes: {}, ...payload } });
    await add("trip_stamp_set", { facts: { source: "USER" }, changes: { arrived: set(EARLIER) } });
    for (let i = 0; i < 2; i++) await add("stamp_set", { facts: { kind: "pickedUp", source: "USER", byRun: true }, changes: { pickedUp: set(EARLIER) } }, randomUUID());
    // A pick-up stamped on its own, an earlier day, still counts.
    await add("stamp_set", { facts: { kind: "pickedUp", source: "USER" }, changes: { pickedUp: set(EARLIER) } }, randomUUID());
    const period = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000) };
    expect((await auditCounts(company, period)).stamp_backdated).toBe(2);
    expect((await auditEvents(company, "stamp_backdated", period, 10)).map((e) => e.kind).sort()).toEqual(["stamp_set", "trip_stamp_set"]);
  });
});
