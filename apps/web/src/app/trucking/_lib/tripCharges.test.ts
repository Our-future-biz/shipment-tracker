import { describe, expect, it } from "vitest";
import { chargesDraft, chargesLine, chargesProblems, chargesRequest } from "./tripCharges";

// The trip's Charges dialog (Owl Council 3, R7 · H6).
describe("charges for a truck that did not run as booked", () => {
  const draft = { haulierAmount: 3500, haulierCurrency: "CZK" as const, customerAmount: 4000, customerCurrency: "CZK" as const, reason: "Called off late" };

  it("starts from what was recorded, else empty in the trip's currency", () => {
    expect(chargesDraft({ charges: null, buy: { currency: "EUR" } as never })).toEqual({ haulierAmount: null, haulierCurrency: "EUR", customerAmount: null, customerCurrency: "EUR", reason: "" });
    expect(
      chargesDraft({
        charges: { kind: "CANCELLED", haulier: { amount: 150, currency: "EUR", amountCzk: 3750 }, customer: null, reason: "x", by: "J", at: "", consignmentId: "c", consignmentRef: "T" },
        buy: null,
      }),
    ).toMatchObject({ haulierAmount: 150, haulierCurrency: "EUR", customerAmount: null, customerCurrency: "CZK" });
  });

  it("asks for a reason, amounts above 0, and a return's haulier charge in the trip's currency", () => {
    expect(chargesProblems(draft, "CANCELLED", "EUR")).toEqual([]);
    expect(chargesProblems({ ...draft, reason: "" }, "CANCELLED", null)).toEqual(["Give a reason (3 characters or more)"]);
    expect(chargesProblems({ ...draft, haulierAmount: 0 }, "CANCELLED", null)).toEqual(["The haulier's charge must be above 0, or left empty"]);
    expect(chargesProblems(draft, "RETURNED", "EUR")).toEqual(["The haulier's return charge is added to its price: give it in EUR"]);
  });

  it("sends empty amounts as nothing, and says the charges in words", () => {
    expect(chargesRequest({ ...draft, customerAmount: null }, 4)).toEqual({ haulier: { amount: 3500, currency: "CZK" }, customer: null, reason: "Called off late", version: 4 });
    expect(chargesLine({ kind: "CANCELLED", haulier: { amount: 3500, currency: "CZK", amountCzk: 3500 }, customer: null, reason: "", by: "", at: "", consignmentId: "", consignmentRef: "" })).toBe(
      "Cancellation charge: haulier 3,500 CZK (instead of its price), nothing to the customer",
    );
  });

  it("shows cents as two digits, through lib/money", () => {
    const line = chargesLine({ kind: "RETURNED", haulier: null, customer: { amount: 1250.5, currency: "EUR", amountCzk: 31000 }, reason: "", by: "", at: "", consignmentId: "", consignmentRef: "" } as never);
    expect(line).toBe("Return to sender: nothing from the haulier, customer 1,250.50 EUR");
  });
});
