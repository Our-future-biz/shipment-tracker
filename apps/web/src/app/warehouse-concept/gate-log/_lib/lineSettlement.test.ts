import { describe, expect, it } from "vitest";
import { isSettledGate, settlementOf, settlementProblem, waiverStartAmount, type SettlementDraft } from "./lineSettlement";

// Owl Council 2, F6: a tick of "Storage settled" or "Charges" says invoiced or waived. The server
// decides (warehouseConcept/services/lineSettlement.ts); the dialog only keeps what is sent honest.

const draft = (over: Partial<SettlementDraft> = {}): SettlementDraft => ({ how: "invoiced", reference: "", reason: "", amountCzk: null, ...over });

describe("how a money line is settled, in the dialog", () => {
  it("asks only for the money lines", () => {
    expect(isSettledGate("Storage settled")).toBe(true);
    expect(isSettledGate("Charges")).toBe(true);
    expect(isSettledGate("B/L / release order")).toBe(false);
  });

  it("invoiced needs the invoice or the selling line", () => {
    expect(settlementProblem(draft(), false)).toMatch(/Name the invoice/);
    expect(settlementProblem(draft({ reference: " FV2026001 " }), false)).toBeNull();
    expect(settlementOf(draft({ reference: " FV2026001 " }))).toEqual({ how: "invoiced", reference: "FV2026001" });
  });

  it("a waiver is a manager's, with a reason and the amount (0 counts)", () => {
    const waive = draft({ how: "waived", reason: "we rolled the cargo", amountCzk: 1240.456 });
    expect(settlementProblem(waive, false)).toMatch(/Only a manager/);
    expect(settlementProblem(waive, true)).toBeNull();
    expect(settlementProblem({ ...waive, reason: "ok" }, true)).toMatch(/at least 5 characters/);
    expect(settlementProblem({ ...waive, amountCzk: null }, true)).toMatch(/amount waived/);
    expect(settlementProblem({ ...waive, amountCzk: 0 }, true)).toBeNull();
    expect(settlementOf(waive)).toEqual({ how: "waived", reason: "we rolled the cargo", amountCzk: 1240.46 });
  });

  it("a storage waiver starts from the storage estimate once it is chargeable", () => {
    expect(waiverStartAmount("Storage settled", { chargeableDays: 5, estimatedCzk: 1100 })).toBe(1100);
    expect(waiverStartAmount("Storage settled", { chargeableDays: 0, estimatedCzk: 0 })).toBeNull();
    expect(waiverStartAmount("Charges", { chargeableDays: 5, estimatedCzk: 1100 })).toBeNull();
    expect(waiverStartAmount("Storage settled", null)).toBeNull();
  });
});
