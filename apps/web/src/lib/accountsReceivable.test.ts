import { describe, expect, it } from "vitest";
import { markChips, type MarkFacts } from "./accountsReceivable";

describe("the marks beside an invoice's status", () => {
  const base = { currency: "CZK", promisedOn: null, lastRemindedOn: null, reminderLevel: 0, daysOverdue: 0 };
  const refund = (over: Partial<MarkFacts>) => markChips({ ...base, leftToPay: -12100, marks: ["to_refund"], ...over } as MarkFacts)[0]!.title;

  it("says why money is to be refunded", () => {
    expect(refund({ status: "cancelled" })).toBe("Cancelled after it was paid: we owe the customer 12,100.00 CZK. Refund the payment, or move it to the invoice issued instead");
    expect(refund({ status: "credited" })).toBe("Credited after it was paid: we owe the customer 12,100.00 CZK");
    expect(refund({ status: "paid" })).toBe("More was paid than is owed: we owe the customer 12,100.00 CZK");
  });

  it("keeps the highest reminder and the last day apart", () => {
    const [chip] = markChips({ ...base, leftToPay: 100, marks: ["reminded"], lastRemindedOn: "2026-12-01", reminderLevel: 2 } as MarkFacts);
    expect(chip!.title).toBe("Last reminded on 01.12.2026. Highest so far: reminder 2");
  });
});
