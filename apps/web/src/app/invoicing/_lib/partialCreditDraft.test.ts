import { describe, expect, it } from "vitest";
import { partialCreditDraft } from "./partialCreditDraft";

const THC = { lineId: "l1", remainingAmount: 300, remainingNet: 300, fxRate: 1, vatCode: "S21" as const, vatRate: 21, unitCurrency: "EUR" };
const CUSTOMS = { lineId: "l2", remainingAmount: 2500, remainingNet: 100, fxRate: 0.04, vatCode: "Z69" as const, vatRate: 0, unitCurrency: "CZK" };

describe("partialCreditDraft", () => {
  it("adds up the picked lines in the invoice currency, with VAT", () => {
    const d = partialCreditDraft([THC, CUSTOMS], { l1: "100", l2: "500" });
    expect(d).toMatchObject({ ok: true, wholeInvoice: false, net: 120, vat: 21, gross: 141 });
    expect(d.lines).toEqual([{ lineId: "l1", amount: "100.00" }, { lineId: "l2", amount: "500.00" }]);
  });

  it("refuses an empty, too large or too precise amount, line by line", () => {
    const d = partialCreditDraft([THC, CUSTOMS], { l1: "", l2: "2500.01" });
    expect(d.ok).toBe(false);
    expect(d.rows.l1!.problem).toBe("Enter an amount above 0");
    expect(d.rows.l2!.problem).toBe("Only 2,500.00 CZK left");
    expect(partialCreditDraft([THC], { l1: "1.005" }).rows.l1!.problem).toBe("Enter an amount like 1,234.56, two decimals at most");
  });

  it("reads an amount as the app writes it, with the thousands apart", () => {
    const BIG = { ...THC, remainingAmount: 5000, remainingNet: 5000 };
    for (const typed of ["1,234.50", "1 234,50", "1234.5"]) expect(partialCreditDraft([BIG], { l1: typed }).lines).toEqual([{ lineId: "l1", amount: "1234.50" }]);
    expect(partialCreditDraft([BIG], { l1: "1,234" }).lines).toEqual([{ lineId: "l1", amount: "1234.00" }]);
  });

  it("works VAT out on the sum of a VAT code, as the credit note does", () => {
    const line = (lineId: string) => ({ ...THC, lineId, remainingAmount: 10, remainingNet: 10 });
    // 21 % of 0.02 + 0.02 + 0.02 = 0.01; line by line it was 0.00.
    expect(partialCreditDraft([line("a"), line("b"), line("c")], { a: "0.02", b: "0.02", c: "0.02" })).toMatchObject({ net: 0.06, vat: 0.01, gross: 0.07 });
  });

  it("takes a decimal comma", () => {
    expect(partialCreditDraft([THC], { l1: "12,5" }).lines).toEqual([{ lineId: "l1", amount: "12.50" }]);
  });

  it("sees the whole invoice credited, which needs no approval", () => {
    const d = partialCreditDraft([THC, CUSTOMS], { l1: "300", l2: "2500" });
    expect(d).toMatchObject({ wholeInvoice: true, ok: false });
    // a line with nothing left does not count
    expect(partialCreditDraft([THC, { ...CUSTOMS, remainingAmount: 0, remainingNet: 0 }], { l1: "300" }).wholeInvoice).toBe(true);
  });

  it("refuses more than is left of an invoice with a line below zero, as the API does", () => {
    const DISCOUNT = { lineId: "l3", remainingAmount: -150, remainingNet: -150, fxRate: 1, vatCode: "S21" as const, vatRate: 21, unitCurrency: "EUR" };
    // 300 + 100 - 150 = 250 left; THC 200 and customs 2 000 CZK (80 EUR) take 280.
    expect(partialCreditDraft([THC, CUSTOMS, DISCOUNT], { l1: "200", l2: "2000" })).toMatchObject({ ok: false, overInvoice: true, wholeInvoice: false, left: 250 });
    expect(partialCreditDraft([THC, CUSTOMS, DISCOUNT], { l1: "200" })).toMatchObject({ ok: true, overInvoice: false });
    // the THC and customs to their end: the whole invoice, not more than it
    expect(partialCreditDraft([THC, CUSTOMS, DISCOUNT], { l1: "300", l2: "2500" })).toMatchObject({ wholeInvoice: true, overInvoice: false, ok: false });
  });

  it("is nothing while no line is picked", () => {
    expect(partialCreditDraft([THC], {})).toMatchObject({ ok: false, wholeInvoice: false, gross: 0 });
  });
});
