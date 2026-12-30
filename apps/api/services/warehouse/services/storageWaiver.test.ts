import { describe, expect, it } from "vitest";
import { chargesToBill, chargeToAdd, leftAfterWaiver, linesTogether, storageDaysCovered, withAccepted, type AcceptedLine } from "./chargesToBill";
import { backToPendingLabel, waiverEvent } from "./lineSettlement";
import { standingStorageWaiver } from "./storageWaiver";

// Storage a manager waived at the gate was still offered on Costs Breakdown and billed in one click
// (mock test of system-31). CZK 120 a day throughout.

const GATE = "Storage settled";
const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}T09:00:00.000Z`;
/** A waiver as the gate logs it: the tick with its days, then the waiver. */
const waive = (amountCzk: number, d: number, days?: number, gate = GATE) => [
  { kind: "releaseGate", label: `${gate}: OK — waived CZK ${amountCzk}`, at: day(d), by: "Max", ...(days === undefined ? {} : { days }) },
  waiverEvent(gate, { how: "waived", reason: "our own delay", amountCzk }, day(d), "Max"),
];
const back = (d: number) => ({ kind: "releaseGate", label: backToPendingLabel(GATE), at: day(d), by: "Max" });
const aside = (days: number, d: number) => ({ kind: "chargeDismissed", label: "", at: day(d), by: "Jana", detail: "on the quote", charge: "storage", how: "billed", qty: days });
const storage = (days: number, dailyCzk = 120) =>
  chargesToBill({ id: "27e6061e-7274-4e4b-9807-f0d254018d38", ref: "WCZ1", storage: { started: true, stopped: false, startDate: "2026-11-01", stopDate: "", freeDays: 7, chargeableDays: days, wm: 4, dailyCzk, estimatedCzk: 0 }, events: [] })[0]!;
const line = (qty: number, d: number, over: Partial<AcceptedLine> = {}): AcceptedLine => ({ sellingId: `s${d}`, qty, unitPrice: 120, amount: qty * 120, currency: "CZK", addedAt: day(d), invoiced: false, ...over });
const row = (days: number, events: Parameters<typeof standingStorageWaiver>[0], lines: AcceptedLine[] = []) => withAccepted(storage(days), linesTogether(lines), { events, lines });

describe("the storage waiver standing on a record", () => {
  it("adds up until a person takes it back, and is of the storage line only", () => {
    expect(standingStorageWaiver([...waive(480, 10, 4), ...waive(240, 12, 6)])).toEqual({ amountCzk: 720, days: 6, reason: "our own delay", by: "Max", at: day(12), earlierCzk: 480, firstAt: day(10) });
    expect(standingStorageWaiver([...waive(480, 10, 4), back(11)])).toBeNull();
    expect(standingStorageWaiver(waive(480, 10, undefined, "Charges"))).toBeNull();
    // "0 when nothing was due" gives nothing away.
    expect(standingStorageWaiver(waive(0, 10, 4))).toBeNull();
  });
});

describe("waived storage on Charges to bill", () => {
  it("is not offered when all of it was waived", () => {
    const got = row(4, waive(480, 10, 4));
    expect(got).toMatchObject({ dismissed: { how: "waived", reason: "our own delay", by: "Max" }, waived: { amountCzk: 480, days: 4, leftDays: 0, leftCzk: 0 } });
    expect(chargeToAdd(got)).toBe(false);
  });

  it("is offered again when the waiver is taken back", () => {
    expect(row(4, [...waive(480, 10, 4), back(11)])).toMatchObject({ dismissed: null, waived: null });
  });

  it("offers only the days since, also after a waiver above the estimate or from before the days were kept", () => {
    for (const events of [waive(480, 10, 4), waive(900, 10, 4), waive(480, 10)]) {
      const got = row(6, events);
      expect(got).toMatchObject({ dismissed: null, waived: { days: 4, leftDays: 2, leftCzk: 240 } });
      expect(leftAfterWaiver(storage(6), got.waived!)).toMatchObject({ qty: 2, unitPriceCzk: 120, amountCzk: 240, description: expect.stringMatching(/the 2 days not waived$/) });
    }
  });

  it("offers the rest when a part was waived", () => {
    const got = row(10, waive(500, 10, 10));
    expect(got).toMatchObject({ dismissed: null, waived: { leftDays: 10, leftCzk: 700 } });
    expect(leftAfterWaiver(storage(10), got.waived!)).toMatchObject({ qty: 10, unitPriceCzk: 70, amountCzk: 700, description: expect.stringMatching(/less what was waived$/) });
  });

  it("takes the rounding of the estimate for no money left", () => {
    expect(withAccepted(storage(3, 133.45), undefined, { events: waive(400, 10, 3) })).toMatchObject({ dismissed: { how: "waived" } });
  });

  it("leaves out the days set aside as billed elsewhere too", () => {
    expect(row(8, [aside(5, 9), ...waive(360, 12, 8)])).toMatchObject({ dismissed: { how: "waived" }, setAsideBefore: null });
    expect(row(9, [aside(5, 9), ...waive(360, 12, 8)])).toMatchObject({ waived: { leftDays: 1, leftCzk: 120 }, setAsideBefore: null });
  });
});

describe("waived storage with a line on the job's Selling", () => {
  it("does not add waived days after the invoice, only the later ones", () => {
    const invoiced = line(5, 9, { invoiced: true });
    expect(row(8, waive(360, 12, 8), [invoiced])).toMatchObject({ differsByCzk: null, moreDaysToAdd: null, waived: { onSellingCzk: 0 } });
    expect(row(9, waive(360, 12, 8), [invoiced])).toMatchObject({ differsByCzk: 120, moreDaysToAdd: 1 });
    // Once the later day has its line, nothing is left.
    expect(row(9, waive(360, 12, 8), [invoiced, line(1, 13, { invoiced: true })])).toMatchObject({ differsByCzk: null, moreDaysToAdd: null });
  });

  it("says when the line bills money waived afterwards", () => {
    expect(row(4, waive(480, 12, 4), [line(4, 9)])).toMatchObject({ differsByCzk: null, waived: { onSellingCzk: 480 } });
    // The line for what the waiver left bills none of it.
    expect(row(6, waive(480, 10, 4), [line(2, 12)])).toMatchObject({ differsByCzk: null, waived: { onSellingCzk: 0 } });
    expect(row(10, waive(500, 10, 10), [line(10, 12, { unitPrice: 70, amount: 700 })])).toMatchObject({ differsByCzk: null, waived: { onSellingCzk: 0 } });
  });

  it("says nothing once the line was lowered by what was waived, and what is left while it was lowered by less", () => {
    const lowered = (unitPrice: number) => row(10, waive(500, 12, 10), [line(10, 9, { unitPrice, amount: 10 * unitPrice })]);
    expect(lowered(70)).toMatchObject({ waived: { onSellingCzk: 0 } });
    expect(lowered(100)).toMatchObject({ waived: { onSellingCzk: 300 } });
    expect(lowered(120)).toMatchObject({ waived: { onSellingCzk: 500 } });
    // A line in another currency is not set against crowns.
    expect(row(10, waive(500, 12, 10), [line(10, 9, { unitPrice: 5, amount: 50, currency: "EUR" })])).toMatchObject({ waived: { onSellingCzk: 500 } });
  });

  it("counts a waiver once where the line was added for what an earlier one left", () => {
    // 1,200 due: 500 waived, 700 added; then 480 more waived, of which nothing was given back yet.
    const added = line(10, 11, { unitPrice: 70, amount: 700 });
    const twice = [...waive(500, 10, 10), ...waive(480, 13, 10)];
    expect(row(10, twice, [added])).toMatchObject({ waived: { amountCzk: 980, onSellingCzk: 480 } });
    expect(row(10, twice, [{ ...added, unitPrice: 22, amount: 220 }])).toMatchObject({ waived: { onSellingCzk: 0 } });
    // The second waiver is of days after the line: it bills none of them.
    expect(row(14, [...waive(500, 10, 10), ...waive(480, 13, 14)], [added])).toMatchObject({ dismissed: null, differsByCzk: null, waived: { onSellingCzk: 0, leftCzk: 0 } });
  });

  it("settles the waived days with the billed ones when the line is ticked at the gate", () => {
    const s = (days: number) => ({ days, dailyCzk: 120 });
    expect(storageDaysCovered(s(6), waive(480, 10, 4), [line(2, 12)])).toBe(6);
    expect(storageDaysCovered(s(8), waive(480, 10, 4), [line(2, 12)])).toBe(6);
    // Without a waiver as before: the line's days and those set aside.
    expect(storageDaysCovered(s(9), [aside(5, 9)], [line(2, 12)])).toBe(7);
  });
});
