import { describe, expect, it } from "vitest";
import { asksNextStep, nextStepProblem, nextStepText, redeliveryMovesPromise } from "./nextStep";

describe("what next after a failed delivery", () => {
  it("is asked only of a failed delivery not closed, the goods not delivered", () => {
    const c = { status: "PICKED_UP", stamps: { delivered: null } } as never;
    expect(asksNextStep({ kind: "FAILED_DELIVERY", closedAt: null }, c)).toBe(true);
    expect(asksNextStep({ kind: "DAMAGE", closedAt: null }, c)).toBe(false);
    expect(asksNextStep({ kind: "FAILED_DELIVERY", closedAt: "2026-12-18T10:00:00Z" }, c)).toBe(false);
    expect(asksNextStep({ kind: "FAILED_DELIVERY", closedAt: null }, { status: "DELIVERED", stamps: { delivered: { at: "x" } } } as never)).toBe(false);
    expect(asksNextStep({ kind: "FAILED_DELIVERY", closedAt: null }, { status: "CANCELLED", stamps: {} } as never)).toBe(false);
  });

  it("moves a promise that holds, only to a later day", () => {
    const c = { scope: "FTL", serviceLevel: "D1", promisedFinal: false, promisedDate: "2026-12-18" } as const;
    expect([redeliveryMovesPromise(c, "2026-12-21"), redeliveryMovesPromise(c, "2026-12-18"), redeliveryMovesPromise(c, null)]).toEqual([true, false, false]);
    expect([redeliveryMovesPromise({ ...c, scope: "LTL" }, "2026-12-21"), redeliveryMovesPromise({ ...c, scope: "LTL", promisedFinal: true }, "2026-12-21")]).toEqual([false, true]);
  });

  it("needs the day of a redelivery and the reason of a return", () => {
    expect([nextStepProblem(null, null, ""), nextStepProblem("REDELIVER", null, ""), nextStepProblem("RETURN", null, " x ")].every(Boolean)).toBe(true);
    expect([nextStepProblem("REDELIVER", "2026-12-21", ""), nextStepProblem("RETURN", null, "Refused"), nextStepProblem("STORE", null, "")]).toEqual([null, null, null]);
  });

  it("says a redelivery that did not happen, while the goods are out", () => {
    const n = { step: "REDELIVER", day: "2026-12-18", note: "Gate 2", at: "", by: "Eva" } as const;
    expect(nextStepText(n, "2026-12-18", true)).not.toContain("did not happen");
    expect(nextStepText(n, "2026-12-19", true)).toMatch(/^Deliver again on .*, which did not happen — Gate 2$/);
    expect(nextStepText(n, "2026-12-19", false)).not.toContain("did not happen");
  });
});
