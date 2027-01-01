import { describe, expect, it } from "vitest";
import { buyTagOf, sellTagOf, typedTwice } from "./agentLines";
import { computeCosts, type BuyingRow, type SellingRow } from "./costsCalc";
import { buyRowsOf, sellRowsOf } from "./costsRows";

const buy = (more: Partial<BuyingRow>): BuyingRow => ({ id: "b", category: "other", description: "", vendor: "", supplierCustomerId: null, estQty: "", estAmount: "", estCurrency: "EUR", realQty: "", realAmount: "", realCurrency: "EUR", invoiceNumber: "", received: false, receivedAt: null, paidOn: "", paidBy: "", paidAt: null, supplierInvoiceId: null, ...more });
const sell = (more: Partial<SellingRow>): SellingRow => ({ id: "s", category: "other", description: "", customer: "", qty: "", amount: "", currency: "EUR", invoice: true, sourceBuyId: null, ...more });

describe("the handling agent's lines on Costs Breakdown", () => {
  it("shows what is collected for the agent and owed on, and counts neither", () => {
    const own = [buy({ id: "b1", estAmount: "10" })];
    const sold = [sell({ id: "s1", amount: "50" })];
    const plain = computeCosts(own, sold, "EUR", { CZK: 1, EUR: 25 });
    const t = computeCosts([...own, buy({ id: "b2", estAmount: "80", collectedSellingId: "s2" })], [...sold, sell({ id: "s2", amount: "80", collect: true })], "EUR", { CZK: 1, EUR: 25 });
    expect([t.sellRowTotals.s2, t.buyRowTotals.b2]).toEqual([80, 80]);
    expect({ ...t, sellRowTotals: 0, buyRowTotals: 0, buyRowOver: 0, buyRowUnder: 0 }).toEqual({ ...plain, sellRowTotals: 0, buyRowTotals: 0, buyRowOver: 0, buyRowUnder: 0 });
    // One without a rate leaves nothing out of the totals: it was never in them.
    expect(computeCosts([], [sell({ amount: "5", currency: "CNY", collect: true })], "EUR", { CZK: 1, EUR: 25 })).toMatchObject({ missingCurrencies: [], unconvertibleRowCount: 0 });
  });

  it("names them, with how far the consignee's money is", () => {
    const owed = (state: "not_billed" | "open" | "paid") => buyTagOf({ collectedSellingId: "s", collected: { state, invoiceNumber: "INV-9" } })?.note;
    expect([owed("not_billed"), owed("open"), owed("paid")]).toEqual(["Not invoiced to the consignee yet", "Not collected yet: INV-9 is not paid", "Collected: INV-9 is paid"]);
    expect([buyTagOf({ fromAgent: true })?.text, sellTagOf({ fromAgent: true })?.text, sellTagOf({ fromAgent: true, collect: true })?.text]).toEqual(["Agent's charge", "From agent booking", "Collected for the agent"]);
    expect([buyTagOf({}), sellTagOf({})]).toEqual([null, null]);
  });

  it("takes their marks over from the server's rows", () => {
    const server = { id: "x", collect: true, fromAgent: true, collectedSellingId: "s", collected: { state: "open", invoiceNumber: "I" } };
    expect(buyRowsOf([server] as never)[0]).toMatchObject({ collectedSellingId: "s", collected: { state: "open" }, fromAgent: true });
    expect(sellRowsOf([server] as never)[0]).toMatchObject({ collect: true, fromAgent: true });
  });

  it("warns of a charge typed a second time, by its code, or by its words when it is Other", () => {
    const rows = [
      { id: "a1", category: "ocean_freight", description: "x", fromAgent: true },
      { id: "a2", category: "other", description: "Fumigation", fromAgent: true },
      { id: "h1", category: "Ocean freight", description: "y" },
      { id: "h2", category: "other", description: " fumigation " },
      { id: "h3", category: "other", description: "Else" },
      { id: "h4", category: "", description: "" },
      { id: "kept", category: "ocean_freight", description: "" },
    ];
    expect([...typedTwice(rows, (r) => r.id !== "kept")]).toEqual(["h1", "h2"]);
  });
});

it("marks a charge agreed after the invoicing in place of the plain mark (Council Outlay 19, F2)", () => {
  const line = { collectedSellingId: null, collected: undefined, fromAgent: true } as unknown as Parameters<typeof buyTagOf>[0];
  expect(buyTagOf(line)?.text).toBe("Agent's charge");
  expect(buyTagOf({ ...line, afterInvoicing: true })).toMatchObject({ text: "After invoicing", tone: "amber" });
});
