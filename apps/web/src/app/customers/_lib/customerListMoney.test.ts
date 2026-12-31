import { describe, expect, it } from "vitest";
import type { CustomerItem } from "@/hooks/useCustomers";
import { customerCellText, customerCsvRows } from "./customerListColumns";
import { compareMargin, compareRevenue, missingLast, rowMoney, type CustomerListRow, type RowMoney } from "./customerListMoney";

const READ = { isLoading: false, isError: false };
const answer = { customerId: "c1", currency: "EUR", revenue: 200, profit: 50, unvalued: 0, missingCurrencies: [] };
// The figures stored with the customer: of the amounts typed on its shipments, never shown.
const row = (money: RowMoney | undefined, over: Partial<CustomerItem> = {}): CustomerListRow =>
  ({ companyName: "Acme", currency: "EUR", totalRevenue: 999, totalProfit: 999, ...over, money }) as CustomerListRow;
const known = (currency: string, revenue: number, profit: number): RowMoney => ({ state: "known", currency, revenue, profit });

describe("the money of the Customer Database list", () => {
  it("is what the server worked out from Costs, in the currency it did it in - also in the CSV", () => {
    // The company's currency was changed after the figures were read: they are not relabelled.
    const c = row(rowMoney(answer, READ), { currency: "CZK" });
    expect(customerCsvRows([c], ["totalRevenue", "totalProfit", "margin"], "Customer")[1]).toEqual(["200,00", "EUR", "50,00", "EUR", "25"]);
  });

  it("is never a 0 while it is not known: loading, failed, or a shipment with no rate", () => {
    expect(rowMoney(undefined, { isLoading: true, isError: false })).toEqual({ state: "loading" });
    expect(rowMoney(undefined, { isLoading: false, isError: true })).toEqual({ state: "failed" });
    const noRate = rowMoney({ ...answer, revenue: null, profit: null, unvalued: 2, missingCurrencies: ["USD"] }, READ);
    expect(noRate).toEqual({ state: "unknown", why: "2 shipments could not be valued: no ČNB rate for USD" });
    for (const key of ["totalRevenue", "totalProfit", "margin"]) expect(customerCellText(row(noRate), key)).toBe("not known");
    expect(customerCsvRows([row(noRate)], ["totalRevenue"], "Customer")[1]).toEqual(["not known", ""]);
  });

  it("has no margin without revenue, as on the company's page", () => {
    expect(customerCellText(row(known("CZK", 0, -100)), "margin")).toBe("");
  });

  it("sorts revenue within a currency, and what is not known last whichever way", () => {
    const eur = row(known("EUR", 10, 1));
    const czk = row(known("CZK", 5000, 4000));
    const none = row({ state: "failed" });
    expect(compareRevenue(czk, eur)).toBeLessThan(0);
    expect(compareRevenue(row(known("EUR", 20, 1)), eur)).toBeGreaterThan(0);
    expect(compareMargin(czk, eur)).toBeGreaterThan(0);
    expect(missingLast("revenue", none, eur)).toBeGreaterThan(0);
    expect(missingLast("margin", row(known("CZK", 0, 0)), eur)).toBeGreaterThan(0);
    expect(missingLast("revenue", czk, eur)).toBe(0);
  });
});
