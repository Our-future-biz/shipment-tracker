import { describe, expect, it } from "vitest";
import { agentChargeLines, agentLineChange, agentRef, changedByUs, codeOfWords, collectText, owedOf, planAgentLines } from "../lib/agentCharges";

describe("an accepted agent booking's charges as selling lines", () => {
  it("ticks both for an invoice, marks what is collected for the agent, and keeps what was agreed", () => {
    expect(agentChargeLines([{ type: "revenue", what: " Ocean freight ", amount: 1250, currency: "USD" }, { type: "collectable", what: "Origin charges", amount: 80.5, currency: "EUR" }])).toEqual([
      { category: "ocean_freight", description: "Ocean freight", qty: "1.00", amount: "1250.00", currency: "USD", invoice: true, collect: false, agentCharge: { type: "revenue", what: "Ocean freight", amount: 1250, currency: "USD" }, sortOrder: 0 },
      { category: "other", description: "Collect for agent: Origin charges", qty: "1.00", amount: "80.50", currency: "EUR", invoice: true, collect: true, agentCharge: { type: "collectable", what: "Origin charges", amount: 80.5, currency: "EUR" }, sortOrder: 1 },
    ]);
  });
  it("knows a charge by its plain name only, and a booking by its id in any case", () => {
    expect(agentChargeLines([{ type: "revenue", code: "cfs_origin", what: "Handling", amount: 1, currency: "EUR" }])[0]!.category).toBe("cfs_origin");
    expect(codeOfWords("something else")).toBe("other");
    expect(agentRef("AB-1")).toBe("agent-booking:ab-1");
  });
});

describe("a change of the agreed charges (Council Outlay 18, K2)", () => {
  const freight = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
  const origin = { type: "collectable" as const, what: "Origin", amount: 50, currency: "USD" };
  const line = (id: string, c: typeof freight | typeof origin, over: object = {}) => {
    const [l] = agentChargeLines([c]);
    return { id, description: l!.description, qty: l!.qty, amount: l!.amount, currency: l!.currency, ...over };
  };
  const lines = [line("a", freight), line("b", origin)];
  const none = new Set<string>();

  it("touches only the lines of the charges that changed", () => {
    expect(planAgentLines(lines, none, [freight, origin], [{ ...freight, amount: 120 }, origin])).toEqual({ outcome: "written", update: [{ id: "a", amount: "120.00", agentCharge: { ...freight, amount: 120 } }], remove: [], add: [] });
    expect(planAgentLines(lines, none, [freight, origin], [freight, { ...freight, what: "THC" }])).toEqual({ outcome: "written", update: [], remove: ["b"], add: [{ ...freight, what: "THC" }] });
    expect(planAgentLines(lines, none, [freight, origin], [origin, freight])).toEqual({ outcome: "same" });
  });

  it("stops at an invoice, and at a line one of us changed or deleted", () => {
    const now = [{ ...freight, amount: 120 }, origin];
    expect(planAgentLines(lines, new Set(["b"]), [freight, origin], now)).toEqual({ outcome: "invoiced" });
    expect(planAgentLines([line("a", freight, { amount: "99.00" }), lines[1]!], none, [freight, origin], now)).toEqual({ outcome: "by_hand" });
    expect(planAgentLines([lines[1]!], none, [freight, origin], now)).toEqual({ outcome: "by_hand" });
    // A line changed by hand that the change is not about stays as it is.
    expect(planAgentLines([lines[0]!, line("b", origin, { amount: "60.00" })], none, [freight, origin], now)).toMatchObject({ outcome: "written", update: [{ id: "a" }] });
  });
});

describe("an agreed amount one of us changed", () => {
  const agentCharge = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
  const line = { qty: "1.00", amount: "100.00", currency: "EUR", agentCharge };
  const at = new Date("2026-12-31T10:00:00Z");

  it("is told by its value or currency, never by what the agent agreed itself nor on a line we added", () => {
    expect(changedByUs(line, { ...line, amount: "120.00" })).toBe(true);
    expect(changedByUs(line, { ...line, qty: "2.00" })).toBe(true);
    expect(changedByUs(line, { ...line, currency: "USD" })).toBe(true);
    expect(changedByUs(line, { ...line, qty: "2.00", amount: "50.00" })).toBe(false);
    expect(changedByUs(line, { ...line, amount: "120.00", agentCharge: { ...agentCharge, amount: 120 } })).toBe(false);
    expect(changedByUs({ ...line, agentCharge: null }, { ...line, agentCharge: null, amount: "120.00" })).toBe(false);
  });

  it("is read beside what was agreed, until it is the same again", () => {
    const read = { ...line, agentChangedAt: at, deletedAt: null };
    expect(agentLineChange({ ...read, amount: "120.00" })).toEqual({ ...agentCharge, now: 120, nowCurrency: "EUR", changedAt: at.toISOString() });
    expect(agentLineChange(read)).toBeNull();
    expect(agentLineChange({ ...read, deletedAt: at })).toMatchObject({ now: null });
    expect(agentLineChange({ ...read, agentCharge: null })).toBeNull();
  });

  it("our words for a collectable stay off the consignee's invoice", () => {
    expect(collectText("Collect for agent: Pick-up")).toBe("Pick-up");
    expect(owedOf({ category: "other", description: "Collect for agent: Pick-up", qty: "1.00", amount: "5.00", currency: "EUR" })).toMatchObject({ description: "Collected for agent: Pick-up", estAmount: "5.00" });
  });
});
