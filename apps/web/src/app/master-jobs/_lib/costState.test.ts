import { describe, expect, it } from "vitest";
import { COST_STATES, billedWords, compareCostStates, costStateMarks, costStateText } from "./costState";

type State = Parameters<typeof costStateMarks>[0];
const state = (over: Partial<State> = {}): State => ({ masterJobId: "m", costs: 3, invoicesMissing: 0, split: "processed", notShared: false, shipments: 6, billed: 3, ...over });
const texts = (s: State) => costStateMarks(s).map((m) => m.text);

describe("the state of a master job's costs", () => {
  it("names each thing still open, else that it is complete", () => {
    expect(texts(state())).toEqual(["Complete"]);
    expect(texts(state({ invoicesMissing: 2, split: "not_processed" }))).toEqual(["Invoices missing 2 of 3", "Split not processed"]);
    expect(texts(state({ split: "out_of_date" }))).toEqual(["Changed since split"]);
    expect(texts(state({ costs: 0, split: "none" }))).toEqual(["No costs yet"]);
    // Its only line deleted while the shipments still carry it.
    expect(texts(state({ costs: 0, split: "out_of_date" }))).toEqual(["Changed since split"]);
  });

  it("is not complete while a part of a cost is on no shipment, said once the split is as it is now", () => {
    expect(texts(state({ notShared: true }))).toEqual(["Not all shared out"]);
    expect(texts(state({ notShared: true, split: "none", shipments: 0, billed: 0 }))).toEqual(["Not all shared out"]);
    for (const [split, text] of [["not_processed", "Split not processed"], ["out_of_date", "Changed since split"]] as const) expect(texts(state({ notShared: true, split }))).toEqual([text]);
  });

  it("says beside it how many shipments are billed", () => {
    expect(billedWords(state())).toBe("3 of 6 billed");
    expect(billedWords(state({ shipments: 0 }))).toBe("");
    expect(costStateText(state())).toBe("Complete; 3 of 6 billed");
    expect(costStateText(undefined)).toBe("");
  });

  it("sorts what is furthest from complete first, one not read last", () => {
    const by = { missing: state({ invoicesMissing: 1 }), more: state({ invoicesMissing: 2 }), split: state({ split: "not_processed" }), part: state({ notShared: true }), done: state(), none: state({ costs: 0, split: "none" }) };
    expect([undefined, by.done, by.none, by.part, by.split, by.missing, by.more].sort(compareCostStates).map((s) => s && texts(s)[0])).toEqual([
      "Invoices missing 2 of 3", "Invoices missing 1 of 3", "Split not processed", "Not all shared out", "No costs yet", "Complete", undefined,
    ]);
    // Every first word is one the column's filter offers.
    for (const s of Object.values(by)) expect(COST_STATES.some((name) => texts(s)[0]!.startsWith(name))).toBe(true);
  });
});
