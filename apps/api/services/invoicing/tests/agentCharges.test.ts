import { describe, expect, it } from "vitest";
import { agentChargeLines, agentRef, codeOfWords, planAgentLines } from "../lib/agentCharges";

describe("an accepted agent booking's charges as selling lines", () => {
  it("ticks what the agent pays for the invoice, and marks what is collected for the agent and leaves it out", () => {
    expect(agentChargeLines([{ type: "revenue", what: " Ocean freight ", amount: 1250, currency: "USD" }, { type: "collectable", what: "Origin charges", amount: 80.5, currency: "EUR" }])).toEqual([
      { category: "ocean_freight", description: "Ocean freight", qty: "1.00", amount: "1250.00", currency: "USD", invoice: true, sortOrder: 0 },
      { category: "other", description: "Collect for agent: Origin charges", qty: "1.00", amount: "80.50", currency: "EUR", invoice: false, sortOrder: 1 },
    ]);
  });
  it("knows a charge by its plain name only, and a booking by its id in any case", () => {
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
    expect(planAgentLines(lines, none, [freight, origin], [{ ...freight, amount: 120 }, origin])).toEqual({ outcome: "written", update: [{ id: "a", amount: "120.00" }], remove: [], add: [] });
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
