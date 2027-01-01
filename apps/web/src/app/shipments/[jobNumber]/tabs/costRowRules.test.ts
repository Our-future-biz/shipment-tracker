import { describe, expect, it } from "vitest";
import { billedDeleteOpen, billedRealCostOpen, closesRow, copiedWithoutAmount, curBoxAfter, leftToQuote, ownDirectionFirst, placeForNewRow, pricedByQuote, typedNumbersAfterSave } from "./costRowRules";
import { chargeOptions } from "@/lib/chargeCodes";

// A stand-in for an element: its tag, its type and the selectors it sits inside.
const field = (tagName: string, inside: string[] = [], type = "text") => ({
  tagName,
  type,
  closest: (selector: string) => (selector.split(",").some((s) => inside.includes(s.trim())) ? {} : null),
});
const rowHolding = (...held: unknown[]) => ({ contains: (node: unknown) => held.includes(node) });

describe("an Enter in an open cost row (User Council B3, O7)", () => {
  it("closes the row from a plain text or amount box of the row", () => {
    const box = field("INPUT");
    expect(closesRow(box as unknown as EventTarget, rowHolding(box))).toBe(true);
  });

  it("leaves it open from the category or currency Select, or the vendor field", () => {
    const select = field("INPUT", [".ant-select"], "search");
    expect(closesRow(select as unknown as EventTarget, rowHolding(select))).toBe(false);
    // The vendor field is an AutoComplete: a Select too, with a text input in it.
    const vendor = field("INPUT", [".ant-select"]);
    expect(closesRow(vendor as unknown as EventTarget, rowHolding(vendor))).toBe(false);
    const day = field("INPUT", [".ant-picker"]);
    expect(closesRow(day as unknown as EventTarget, rowHolding(day))).toBe(false);
  });

  it("leaves it open from a pop-up of the row, from a checkbox or from the row itself", () => {
    const inPopUp = field("INPUT");
    expect(closesRow(inPopUp as unknown as EventTarget, rowHolding())).toBe(false);
    const tick = field("INPUT", [], "checkbox");
    expect(closesRow(tick as unknown as EventTarget, rowHolding(tick))).toBe(false);
    const button = field("BUTTON");
    expect(closesRow(button as unknown as EventTarget, rowHolding(button))).toBe(false);
    expect(closesRow(null, rowHolding())).toBe(false);
  });
});

describe("a billed shipment's buying row (User Council Q1)", () => {
  const line = (invoiceNumber: string, realAmount = "") => ({ invoiceNumber, realAmount });

  it("takes its real cost once the supplier's invoice number is on it", () => {
    expect(billedRealCostOpen(line("TESTUC-AP-001"), false)).toBe(true);
    expect(billedRealCostOpen(line(""), false)).toBe(false);
    expect(billedRealCostOpen(line("   "), false)).toBe(false);
  });

  it("as soon as the number is typed in the row, before its save is back", () => {
    expect(billedRealCostOpen(line(""), false, "TESTUC-AP-001")).toBe(true);
    // The number being cleared shuts it again.
    expect(billedRealCostOpen(line("TESTUC-AP-001"), false, "")).toBe(false);
  });

  it("not on a line that has a real amount already: it stays as billed", () => {
    expect(billedRealCostOpen(line("X-1", "1000.00"), false)).toBe(false);
    expect(billedRealCostOpen(line("X-1", "0.00"), false)).toBe(false);
    expect(billedRealCostOpen(line("", "1000.00"), false, "X-2")).toBe(false);
  });

  it("not on a line of an invoice marked paid", () => {
    expect(billedRealCostOpen(line("TESTUC-AP-001"), true)).toBe(false);
  });

  it("on a late real cost still waiting for approval, as the server keeps it open (mock council M1)", () => {
    const late = { invoiceNumber: "DHL-7781", realAmount: "1450.00", lateRealCostOpen: true };
    expect(billedRealCostOpen(late, false)).toBe(true);
    // Not without its number, nor once paid; approved, the server stops naming it late-open.
    expect(billedRealCostOpen(late, false, "")).toBe(false);
    expect(billedRealCostOpen(late, true)).toBe(false);
    expect(billedRealCostOpen({ ...late, lateRealCostOpen: false }, false)).toBe(false);
  });

  it("follows the line's own number again once the typed one is saved: a number cleared from elsewhere since shuts it", () => {
    const typed = new Map([["a", "TESTUC-AP-001"], ["b", "X-9"]]);
    const saved = typedNumbersAfterSave(typed, "a", "TESTUC-AP-001");
    expect([...saved]).toEqual([["b", "X-9"]]);
    // Another user (or Document Reading) took the number off the line after the save.
    expect(billedRealCostOpen(line(""), false, saved.get("a"))).toBe(false);
    // A number typed on since stays until its own save is back.
    const typedOn = new Map([["a", "TESTUC-AP-0012"]]);
    expect(typedNumbersAfterSave(typedOn, "a", "TESTUC-AP-001")).toBe(typedOn);
  });
});

describe("an Enter in an amount box (mock council R4)", () => {
  // A stand-in for an amount box in its cell, and the next cell holding the picker's input or not.
  const boxBefore = (next: { input: unknown } | null) => ({
    closest: (selector: string) =>
      selector === "td" ? { nextElementSibling: next && { querySelector: (s: string) => (s.includes(".ant-select") ? next.input : null) } } : null,
  });

  it("goes on to the Cur box in the next cell", () => {
    const cur = { focus: () => undefined };
    expect(curBoxAfter(boxBefore({ input: cur }))).toBe(cur);
  });

  it("does what it did where the next cell has no open currency box, or there is none", () => {
    expect(curBoxAfter(boxBefore({ input: null }))).toBeNull();
    expect(curBoxAfter(boxBefore(null))).toBeNull();
    expect(curBoxAfter({ closest: () => null })).toBeNull();
  });
});

describe("the cost categories in the job's direction (user council O25)", () => {
  const customs = (dir: string) =>
    ownDirectionFirst(chargeOptions(undefined, "Sea Freight"), dir)
      .filter((o) => o.label.toLowerCase().includes("customs"))
      .map((o) => o.value);
  it("lists the export customs fee first on an export, the import one on an import", () => {
    expect(customs("Export").indexOf("customs_export")).toBeLessThan(customs("Export").indexOf("customs_import"));
    expect(customs("Import").indexOf("customs_import")).toBeLessThan(customs("Import").indexOf("customs_export"));
  });
  it("moves only the twin: every other category keeps its place, and no direction keeps the list", () => {
    const all = chargeOptions(undefined, "Air");
    const exp = ownDirectionFirst(all, "Export");
    expect(exp.map((o) => o.value).sort()).toEqual(all.map((o) => o.value).sort());
    expect(exp.findIndex((o) => o.value === "air_export_handling")).toBeLessThan(exp.findIndex((o) => o.value === "air_import_handling"));
    const imp = ownDirectionFirst(all, "Import");
    expect(imp.findIndex((o) => o.value === "air_import_handling")).toBeLessThan(imp.findIndex((o) => o.value === "air_export_handling"));
    expect(ownDirectionFirst(all, "")).toBe(all);
  });
});

// Test run of system-29, #21: a copy went under its row, but took the own rows below a master job's share above it.
describe("the place of a copied or restored cost row", () => {
  type Row = { id: string; sortOrder: number };
  // "T…" is one of Trucking's rows or a master job's share: it never moves.
  const own = (r: Row) => !r.id.startsWith("T");
  const rows = (...list: [string, number][]): Row[] => list.map(([id, sortOrder]) => ({ id, sortOrder }));
  /** The list as the server then gives it: by number, the new row last among equals. */
  const after = (list: Row[], at: number): string[] => {
    const { sortOrder, moves } = placeForNewRow(list, at, own);
    expect(moves.every(own)).toBe(true);
    const moved = new Map(moves.map((m) => [m.id, m.sortOrder]));
    return [...list.map((r) => ({ ...r, sortOrder: moved.get(r.id) ?? r.sortOrder })), { id: "new", sortOrder }]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((r) => r.id);
  };

  it("leaves a share and the rows below it where they are", () => {
    const list = rows(["A", 0], ["T", 100000], ["B", 200000]);
    expect(placeForNewRow(list, 1, own)).toEqual({ sortOrder: 1, moves: [] });
    expect(after(list, 1)).toEqual(["A", "new", "T", "B"]);
    expect(after(list, 3)).toEqual(["A", "T", "B", "new"]);
  });

  it("moves the job's own rows down, only as far as they must", () => {
    expect(placeForNewRow(rows(["A", 0], ["B", 1], ["C", 2], ["D", 9]), 1, own)).toEqual({
      sortOrder: 1,
      moves: [{ id: "B", sortOrder: 2 }, { id: "C", sortOrder: 3 }],
    });
  });

  it("parts rows of an equal number", () => {
    expect(after(rows(["A", 0], ["B", 0], ["C", 0]), 1)).toEqual(["A", "new", "B", "C"]);
    expect(after(rows(["A", 0], ["B", 0], ["T", 0], ["C", 0]), 1)).toEqual(["A", "new", "B", "T", "C"]);
  });

  it("makes room above a row that can't move, below zero if need be", () => {
    expect(placeForNewRow(rows(["A", 0], ["T", 1], ["B", 2]), 1, own)).toEqual({ sortOrder: 0, moves: [{ id: "A", sortOrder: -1 }] });
    expect(after(rows(["A", 0], ["B", 1], ["T", 2], ["C", 3]), 1)).toEqual(["A", "new", "B", "T", "C"]);
    expect(after(rows(["A", 0], ["B", 1], ["T", 2], ["C", 3]), 2)).toEqual(["A", "B", "new", "T", "C"]);
  });

  it("copies a row that can't move under it, with room beside it or none", () => {
    expect(after(rows(["T1", 0], ["T2", 1], ["A", 2]), 1)).toEqual(["T1", "new", "T2", "A"]);
    expect(after(rows(["T1", 0], ["A", 1], ["T2", 2]), 1)).toEqual(["T1", "new", "A", "T2"]);
    expect(after(rows(["A", 0], ["T1", 1]), 2)).toEqual(["A", "T1", "new"]);
  });

  it("brings a row back to the top, and into an empty list", () => {
    expect(after(rows(["T", 0], ["A", 1]), 0)).toEqual(["new", "T", "A"]);
    expect(placeForNewRow([], 0, own)).toEqual({ sortOrder: 0, moves: [] });
    // rows deleted since: its place is past the end
    expect(after(rows(["A", 0]), 4)).toEqual(["A", "new"]);
  });
});

describe("copiedWithoutAmount (MJ30-1988)", () => {
  it("says how many copied rows had no estimate to copy, and nothing when all had one", () => {
    expect(copiedWithoutAmount([{ estAmount: "100.00" }, { estAmount: "0.00" }])).toBe("");
    // A master job's share of 120.00 EUR real, with no estimate.
    expect(copiedWithoutAmount([{ estAmount: "100.00" }, { estAmount: "" }])).toBe("1 copied row has no estimate, so its selling amount is empty: type it in");
    expect(copiedWithoutAmount([{ estAmount: "" }, { estAmount: null }])).toMatch(/^2 copied rows have no estimate/);
  });
});

// Shipments faults of 28 Dec 2026.
describe("Copy from buying after Copy from quote (no. 17)", () => {
  const quoted = { id: "q", sourceQuoteNumber: "QCZ1" };
  const byHand = { id: "h", sourceQuoteNumber: "" };

  it("leaves the quote's buying rows out while its selling lines are here, and copies the others", () => {
    expect(pricedByQuote([quoted, byHand], [{ sourceQuoteNumber: "QCZ1" }, { sourceQuoteNumber: "" }])).toEqual([quoted]);
  });

  it("copies them too when selling has no line of a quote", () => {
    expect(pricedByQuote([quoted, byHand], [{ sourceQuoteNumber: "" }])).toEqual([]);
    expect(pricedByQuote([quoted, byHand], [])).toEqual([]);
  });

  it("says how many were left out", () => {
    expect(leftToQuote(0)).toBe("");
    expect(leftToQuote(1)).toBe("1 buying row from the quote was not copied: the quote's selling lines are here already");
    expect(leftToQuote(3)).toMatch(/^3 buying rows from the quote were not copied/);
  });
});

describe("a cost agreed with the agent after the invoicing (Council Outlay 19, F2)", () => {
  const line = { afterInvoicing: true, realAmount: "", invoiceNumber: "" };
  it("is a manager's to take off a billed shipment while no invoice of it is in, and no other line is anyone's", () => {
    expect(billedDeleteOpen(line, true)).toBe(true);
    expect(billedDeleteOpen(line, false)).toBe(false);
    expect(billedDeleteOpen({ ...line, realAmount: "60" }, true)).toBe(false);
    expect(billedDeleteOpen({ ...line, invoiceNumber: "FV1" }, true)).toBe(false);
    expect(billedDeleteOpen({ realAmount: "", invoiceNumber: "" }, true)).toBe(false);
  });
});
