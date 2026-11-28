import { describe, expect, it } from "vitest";
import { isSettledGate, nothingDueOffered, sellingPicks, settlementOf, settlementProblem, typedReferenceAllowed, waivedStanding, waiverStands, waiverStartAmount, type SettlementDraft } from "./lineSettlement";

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

  // Test Council S4-06: cargo that left within free time could only be ticked with a made-up invoice or a CZK 0 waiver.
  it("\"nothing due\" is offered on Storage settled only, while no day is chargeable, and needs nothing typed", () => {
    expect(nothingDueOffered("Storage settled", { chargeableDays: 0 })).toBe(true);
    expect(nothingDueOffered("Storage settled", { chargeableDays: 2 })).toBe(false);
    expect(nothingDueOffered("Charges", { chargeableDays: 0 })).toBe(false);
    expect(nothingDueOffered("Storage settled", null)).toBe(false);
    expect(settlementProblem(draft({ how: "nothing_due" }), false)).toBeNull();
    expect(settlementOf(draft({ how: "nothing_due", reference: "left over" }))).toEqual({ how: "nothing_due" });
  });

  // Test Council S4-Q2 (b): "invoiced" names a selling line of the job, picked from the list.
  it("a picked selling line is sent by its id; a typed invoice number still works", () => {
    expect(settlementProblem(draft({ sellingId: "s1" }), false)).toBeNull();
    expect(settlementOf(draft({ sellingId: "s1", reference: "ignored" }))).toEqual({ how: "invoiced", sellingId: "s1" });
    expect(settlementProblem(draft({ sellingId: "" }), false, 2)).toMatch(/Pick the selling line/);
    expect(settlementOf(draft({ sellingId: "", reference: " FV1 " }))).toEqual({ how: "invoiced", reference: "FV1" });
  });

  it("offers the job's selling lines with the accepted storage charge first for Storage settled", () => {
    const line = (sellingId: string, charge: string) => ({ sellingId, description: sellingId, amount: 1, currency: "CZK", charge });
    const selling = [line("freight", ""), line("reweigh", "reweigh"), line("storage", "storage"), line("thc", "")];
    expect(sellingPicks("Storage settled", selling).map((l) => l.sellingId)).toEqual(["storage", "reweigh", "freight", "thc"]);
    // On the Charges line the warehouse's lines come first, in the job's own order.
    expect(sellingPicks("Charges", selling).map((l) => l.sellingId)).toEqual(["reweigh", "storage", "freight", "thc"]);
    expect(sellingPicks("Charges", [])).toEqual([]);
  });

  it("a storage waiver starts from the storage estimate once it is chargeable", () => {
    expect(waiverStartAmount("Storage settled", { chargeableDays: 5, estimatedCzk: 1100 })).toBe(1100);
    expect(waiverStartAmount("Storage settled", { chargeableDays: 0, estimatedCzk: 0 })).toBeNull();
    expect(waiverStartAmount("Charges", { chargeableDays: 5, estimatedCzk: 1100 })).toBeNull();
    expect(waiverStartAmount("Storage settled", null)).toBeNull();
  });
});

// Review of fix step 4, B-M2: a waiver after the storage clock set the line back was the whole estimate again.
describe("a waiver on a line that already has one", () => {
  const waiver = (gate: string, amountCzk: number) => ({ kind: "releaseLineWaived", label: `${gate} waived`, gate, amountCzk });
  const back = (gate: string) => ({ kind: "releaseGate", label: `${gate}: back to Pending` });
  const grew = { kind: "storageSettledGrew", label: "Storage settled back to Pending — storage grew to 15 chargeable days (10 settled)" };

  it("starts from the storage estimate less what is waived and still stands", () => {
    const events = [waiver("Storage settled", 1200), grew];
    expect(waivedStanding(events, "Storage settled")).toBe(1200);
    expect(waiverStartAmount("Storage settled", { chargeableDays: 15, estimatedCzk: 1800 }, 1200)).toBe(600);
    expect(waiverStartAmount("Storage settled", { chargeableDays: 15, estimatedCzk: 1800 }, 2500)).toBe(0);
    expect(waiverStartAmount("Storage settled", { chargeableDays: 15, estimatedCzk: 1800 })).toBe(1800);
  });

  it("counts every waiver since a person last set the line back to Pending, on that line only", () => {
    const events = [waiver("Storage settled", 1200), grew, waiver("Storage settled", 600), waiver("Charges", 50)];
    expect(waivedStanding(events, "Storage settled")).toBe(1800);
    expect(waivedStanding(events, "Charges")).toBe(50);
    expect(waivedStanding([...events, back("Storage settled")], "Storage settled")).toBe(0);
    expect(waivedStanding([...events, back("Storage settled")], "Charges")).toBe(50);
    expect(waiverStands(events, "Storage settled")).toBe(true);
    expect(waiverStands([...events, back("Storage settled")], "Storage settled")).toBe(false);
    expect(waiverStands([waiver("Storage settled", 0)], "Storage settled")).toBe(true);
    expect(waiverStands([], "Storage settled")).toBe(false);
  });
});

// B-M5: "invoiced: ok" passed - a typed word beside a pick-list nobody had to use.
describe("a typed invoice number", () => {
  it("is not taken from a user when the job has selling lines to pick from; a manager may still type one", () => {
    expect(typedReferenceAllowed(false, 3)).toBe(false);
    expect(typedReferenceAllowed(true, 3)).toBe(true);
    expect(typedReferenceAllowed(false, 0)).toBe(true);
    expect(settlementProblem(draft({ reference: "ok" }), false, 3)).toBe("Pick the selling line it is on.");
    expect(settlementProblem(draft({ sellingId: "s1" }), false, 3)).toBeNull();
    expect(settlementProblem(draft({ reference: "FV2026001" }), true, 3)).toBeNull();
    expect(settlementProblem(draft({ reference: "FV2026001" }), false, 0)).toBeNull();
    expect(settlementProblem(draft(), false, 0)).toMatch(/Name the invoice/);
  });
});
