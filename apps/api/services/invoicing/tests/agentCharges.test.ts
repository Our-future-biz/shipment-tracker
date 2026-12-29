import { describe, expect, it } from "vitest";
import { agentChargeLines, agentRef, codeOfWords } from "../lib/agentCharges";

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
