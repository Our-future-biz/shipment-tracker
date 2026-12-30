import { describe, expect, it } from "vitest";
import { type CustomsDraft, draftKey, draftState, savedText, withoutDrafts } from "./customsDrafts";

const saved = {
  lines: [{ id: "l1", shipmentId: "s1", category: "Duty", currency: "CZK", value: null, sortOrder: 0 }],
  issuedInvoiceNumber: "FV-1",
  numberAlsoOn: [], conversion: { currency: "CZK", rates: [], rateDate: null, roePct: 100, kept: false, problem: "", warning: "" },
};
const value = (text: string, seen: string): CustomsDraft => ({ field: { lineId: "l1", part: "value" }, text, seen });
const number = (text: string, seen: string): CustomsDraft => ({ field: "number", text, seen });

describe("savedText", () => {
  it("is what the field holds, nothing for an empty value, undefined for a line that is gone", () => {
    expect(savedText(saved, { lineId: "l1", part: "category" })).toBe("Duty");
    expect(savedText(saved, { lineId: "l1", part: "value" })).toBe("");
    expect(savedText(saved, "number")).toBe("FV-1");
    expect(savedText(saved, { lineId: "gone", part: "value" })).toBeUndefined();
    expect(savedText(undefined, "number")).toBeUndefined();
  });
});

describe("draftState", () => {
  it("compares amounts as amounts", () => {
    expect(draftState(value("1250,50", "100.00"), "1250.50")).toBe("same");
    expect(draftState(value("7", "100"), "100.00")).toBe("ready");
    expect(draftState(value("", ""), "")).toBe("same");
    expect(draftState(value("0", ""), "")).toBe("ready");
  });

  it("does not take a value that can't be read", () => {
    expect(draftState(value("12.345", ""), "")).toBe("unreadable");
    expect(draftState(value("abc", "1.00"), "2.00")).toBe("unreadable");
  });

  it("asks when someone else saved another one since the typing began (CU30-2621)", () => {
    expect(draftState(value("90", "100.00"), "120.00")).toBe("changed");
    expect(draftState(number("FV-3", ""), "FV-2")).toBe("changed");
    // Theirs is what was typed here: nothing to choose.
    expect(draftState(number(" FV-2 ", ""), "FV-2")).toBe("same");
  });
});

it("withoutDrafts takes off one line's drafts and leaves the rest", () => {
  const drafts = Object.fromEntries([value("1", ""), number("FV-2", "FV-1")].map((d) => [draftKey(d.field), d]));
  expect(Object.keys(withoutDrafts(drafts, (d) => d.field !== "number" && d.field.lineId === "l1"))).toEqual(["number"]);
});
