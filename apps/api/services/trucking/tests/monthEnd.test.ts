import { describe, expect, it } from "vitest";
import { accrualRows, accrualTotals, mondayOf, monthBounds, trendWeeks, type AccrualSource } from "../lib/monthEnd";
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
    });
  });

  it("a partner delivery at its price", () => {
    expect(accrualRows([source({ kind: "PARTNER_LEG", ref: "TCZ1 partner delivery", buy: price(700) })])[0]).toMatchObject({ kind: "PARTNER_LEG", amount: 700 });
  });
});
