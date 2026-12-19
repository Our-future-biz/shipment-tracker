import { describe, expect, it } from "vitest";
import { accrualRows, accrualsNow, accrualTotals, mondayOf, monthBounds, runConsignments, trendWeeks, unpricedRows, type AccrualSource } from "../lib/monthEnd";
import type { PriceSnapshot } from "../interfaces/interfaces";

// Trucking's month-end (Owl Council 3, F1 · M6).

const price = (total: number, currency: "CZK" | "EUR" = "CZK", totalCzk = total): PriceSnapshot => ({
  source: "MANUAL",
  tariffId: null,
  tariffVersionId: null,
  versionNo: null,
  tariffName: "",
  serviceLevel: null,
  currency,
  total,
  totalCzk,
  lines: [{ code: "AGREED", label: "Agreed price", qty: 1, unit: "trip", unitPrice: total, amount: total }],
  ratedAt: "",
  overrideReason: null,
});

const source = (over: Partial<AccrualSource> = {}): AccrualSource => ({
  kind: "TRIP",
  id: "t1",
  ref: "LCZ2026000001",
  haulierId: "h1",
  haulierName: "Bravo",
  buy: price(9_000),
  cancelledAt: null,
  charges: null,
  extras: [],
  doneAt: new Date("2026-11-20T15:00:00Z"),
  consignmentRef: "TCZ2026000001",
  jobNumber: "CZROAD1",
  shipmentId: "s1",
  internal: false,
  ...over,
});

describe("the month and the weeks", () => {
  it("knows a month's first and last day", () => {
    expect(monthBounds("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2026-13")).toBeNull();
    expect(monthBounds("November")).toBeNull();
  });

  it("counts 13 weeks back from today's Monday", () => {
    expect(mondayOf("2026-11-27")).toBe("2026-11-23");
    expect(mondayOf("2026-11-23")).toBe("2026-11-23");
    const weeks = trendWeeks("2026-11-27");
    expect(weeks).toHaveLength(13);
    expect(weeks[0]).toBe("2026-08-31");
    expect(weeks.at(-1)).toBe("2026-11-23");
  });
});

// Test Council S11-03: a trip stays to accrue until its haulier invoice is approved AND exported to Pohoda.
describe("a cost whose haulier invoice is in but not in the books", () => {
  it("is still accrued, with its invoice's number and whether it waits for approval or for the export", () => {
    const rows = accrualRows([
      source({ id: "t1", ref: "LCZ2026000001" }),
      source({ id: "t2", ref: "LCZ2026000002", invoice: { number: "FV 77", approved: false, amount: 9_000, currency: "CZK" } }),
      source({ id: "t3", ref: "LCZ2026000003", invoice: { number: "FV 78", approved: true, amount: 9_000, currency: "CZK" } }),
    ]);
    expect(rows.map((r) => [r.ref, r.invoice])).toEqual([
      ["LCZ2026000001", null],
      ["LCZ2026000002", { number: "FV 77", state: "WAITING" }],
      ["LCZ2026000003", { number: "FV 78", state: "APPROVED" }],
    ]);
    expect(accrualTotals(rows).czk).toBe(27_000);
    // Review 3 R3A-3: the total split by where the invoice stands - "approved, not in Pohoda yet" may be booked already.
    expect(accrualTotals(rows).byState).toEqual([
      { state: "NONE", rows: 1, czk: 9_000 },
      { state: "WAITING", rows: 1, czk: 9_000 },
      { state: "APPROVED", rows: 1, czk: 9_000 },
    ]);
  });
});

describe("what to accrue", () => {
  it("each done trip at what the haulier will invoice: its price with extras, a cancelled one its charge, none without a price", () => {
    const rows = accrualRows([
      source(),
      source({
        id: "t2",
        ref: "LCZ2026000002",
        buy: price(400, "EUR", 10_000),
        extras: [{ exceptionId: "e", code: "WAITING_TIME", label: "Waiting time 95 min", amount: 40, currency: "EUR", by: "J", at: "" }],
        doneAt: new Date("2026-11-03T08:00:00Z"),
      }),
      source({
        id: "t3",
        ref: "LCZ2026000003",
        cancelledAt: new Date("2026-11-10T08:00:00Z"),
        charges: { kind: "CANCELLED", haulier: { amount: 1_500, currency: "CZK", amountCzk: 1_500 }, customer: null, reason: "late", by: "J", at: "", consignmentId: "c", consignmentRef: "TCZ3" },
        doneAt: new Date("2026-11-10T08:00:00Z"),
      }),
      source({ id: "t4", ref: "LCZ2026000004", buy: null }),
    ]);
    expect(rows.map((r) => [r.ref, r.amount, r.currency, r.amountCzk, r.cancelled, r.doneOn])).toEqual([
      ["LCZ2026000002", 440, "EUR", 11_000, false, "2026-11-03"],
      ["LCZ2026000003", 1_500, "CZK", 1_500, true, "2026-11-10"],
      ["LCZ2026000001", 9_000, "CZK", 9_000, false, "2026-11-20"],
    ]);
    expect(accrualTotals(rows)).toEqual({
      byCurrency: [
        { currency: "CZK", amount: 10_500 },
        { currency: "EUR", amount: 440 },
      ],
      czk: 21_500,
      byState: [
        { state: "NONE", rows: 3, czk: 21_500 },
        { state: "WAITING", rows: 0, czk: 0 },
        { state: "APPROVED", rows: 0, czk: 0 },
      ],
    });
  });

  it("a partner delivery at its price", () => {
    expect(accrualRows([source({ kind: "PARTNER_LEG", ref: "TCZ1 partner delivery", buy: price(700) })])[0]).toMatchObject({ kind: "PARTNER_LEG", amount: 700 });
  });
});

// D6 (owner's choice): LTL pick-up runs, line hauls and delivery runs are accrued too - one row per run.
describe("an LTL run to accrue", () => {
  const c = (ref: string, jobNumber: string, internal = false) => ({ ref, jobNumber, shipmentId: `s-${ref}`, internal });

  it("names its consignments: the first by reference, how many more, their jobs; internal only when all are", () => {
    expect(runConsignments([c("TCZ2026000003", "CZROAD3"), c("TCZ2026000001", "CZROAD1"), c("TCZ2026000002", "CZROAD1")])).toEqual({
      consignmentRef: "TCZ2026000001 + 2 more",
      jobNumber: "CZROAD1, CZROAD3",
      // Three shipments: the row links to none of them.
      shipmentId: "",
      internal: false,
    });
    expect(runConsignments([c("TCZ2026000001", "CZROAD1", true)])).toEqual({ consignmentRef: "TCZ2026000001", jobNumber: "CZROAD1", shipmentId: "s-TCZ2026000001", internal: true });
    expect(runConsignments([c("A1", "J1", true), c("A2", "J2", true), c("A3", "J3", true), c("A4", "J4")])).toMatchObject({ jobNumber: "J1, J2, J3 + 1 more", internal: false });
    const one = (ref: string) => ({ ref, jobNumber: "CZROAD1", shipmentId: "s1", internal: false });
    expect(runConsignments([one("TCZ2"), one("TCZ1")]).shipmentId).toBe("s1");
    expect(runConsignments([])).toEqual({ consignmentRef: "", jobNumber: "", shipmentId: "", internal: false });
  });

  it("is accrued at the run's buy price with its extras, as a full truck is", () => {
    const run = source({
      id: "r1",
      ref: "LCZ2026000009",
      extras: [{ exceptionId: "e1", code: "WAITING_TIME", label: "Waiting time", amount: 500, currency: "CZK", by: "Jana", at: "2026-11-20T15:00:00Z" } as AccrualSource["extras"][number]],
      ...runConsignments([c("TCZ2026000001", "CZROAD1"), c("TCZ2026000002", "CZROAD2")]),
    });
    const [row] = accrualRows([run]);
    expect(row).toMatchObject({ kind: "TRIP", ref: "LCZ2026000009", consignmentRef: "TCZ2026000001 + 1 more", jobNumber: "CZROAD1, CZROAD2", amount: 9_500, cancelled: false, invoice: null });
    // No buy price: nothing to accrue.
    expect(accrualRows([source({ id: "r2", buy: null })])).toEqual([]);
  });
});

// Owl Council 4: what the accrual left out or estimated without need.
describe("a cost without a price, and one whose invoice is in", () => {
  const inv = (amount: number, currency: "CZK" | "EUR" = "CZK") => ({ number: "FV 9", approved: false, amount, currency });
  it("is said when nothing can be accrued for it; one agreed at 0, or cancelled without a charge to us, is not missing a price", () => {
    const free = source({ id: "t2", buy: price(0) });
    const none = source({ id: "t3", ref: "LCZ3", buy: null });
    expect([accrualRows([free, none]), unpricedRows([source(), free, none]).map((r) => r.id)]).toEqual([[], ["t3"]]);
    expect(unpricedRows([source({ kind: "PARTNER_LEG", id: "p", buy: null })])[0]).toMatchObject({ kind: "PARTNER_LEG", doneOn: "2026-11-20", consignmentRef: "TCZ2026000001" });
  });

  it("is accrued at the invoice's net amount, one in EUR at the rate of its price", () => {
    const [czk] = accrualRows([source({ invoice: inv(9_600) })]);
    const [eur] = accrualRows([source({ buy: price(400, "EUR", 10_000), invoice: inv(440, "EUR") })]);
    expect([czk, eur].map((r) => [r!.amount, r!.currency, r!.amountCzk])).toEqual([[9_600, "CZK", 9_600], [440, "EUR", 11_000]]);
    const noPrice = source({ buy: null, invoice: inv(700) });
    expect([accrualRows([noPrice])[0]!.amount, unpricedRows([noPrice])]).toEqual([700, []]);
  });

  it("of a closed month says where it stands now; what is not waited for any more is settled", () => {
    const stored = accrualRows([source({ id: "a" }), source({ id: "b" }), source({ id: "c" })]);
    const now = accrualsNow(stored, [source({ id: "a" }), source({ id: "b", invoice: { ...inv(9_500), approved: true } })]);
    expect(now.map((r) => [r.id, r.amount, r.now])).toEqual([["a", 9_000, "NONE"], ["b", 9_000, "APPROVED"], ["c", 9_000, "SETTLED"]]);
  });
});
