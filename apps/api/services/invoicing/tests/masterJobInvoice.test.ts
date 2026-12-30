import { describe, expect, it } from "vitest";
import { linesForInvoice, placeForInvoice } from "../lib/masterJobInvoice";

const line = (id: string, over: Partial<{ category: string; realAmount: string | null; invoiceNumber: string }> = {}) => ({ id, category: "ocean_freight", realAmount: null as string | null, invoiceNumber: "", ...over });

describe("the lines a master job's invoice may go onto", () => {
  it("are those of its charge with no invoice on them, and one with its number typed ahead of the amount", () => {
    const lines = [
      line("estimate"),
      line("other charge", { category: "customs" }),
      line("billed", { realAmount: "500.00", invoiceNumber: "MSC-1" }),
      line("typed", { realAmount: "480.00" }),
      line("number ahead", { invoiceNumber: " msc-2 " }),
      line("another's number", { invoiceNumber: "MSC-3" }),
      line("posted already", { realAmount: "10.00", invoiceNumber: "MSC-2" }),
    ];
    expect(linesForInvoice(lines, "ocean_freight", "MSC-2").map((l) => l.id)).toEqual(["estimate", "typed", "number ahead"]);
  });

  it("are matched by the charge, however it was written", () => {
    expect(linesForInvoice([line("a", { category: "Ocean freight" })], "ocean_freight", "X").map((l) => l.id)).toEqual(["a"]);
  });
});

describe("where the real cost goes", () => {
  it("onto the first line waiting for one, a line with its number before any other", () => {
    expect(placeForInvoice([line("typed", { realAmount: "1.00" }), line("a"), line("b")], undefined)).toEqual({ line: line("a") });
    expect(placeForInvoice([line("a"), line("b", { invoiceNumber: "MSC-2" })], undefined)).toEqual({ line: line("b", { invoiceNumber: "MSC-2" }) });
  });

  it("onto a new line when the charge has none", () => {
    expect(placeForInvoice([], undefined)).toEqual({ line: null });
  });

  it("is asked while the only line has a real cost with no invoice number: it may be this invoice's", () => {
    expect(placeForInvoice([line("typed", { realAmount: "480.00" })], undefined)).toEqual({ ask: true });
  });

  it("where a person says: a line, or a new one", () => {
    const typed = line("typed", { realAmount: "480.00" });
    expect(placeForInvoice([line("a"), typed], "TYPED")).toEqual({ line: typed });
    expect(placeForInvoice([line("a")], "")).toEqual({ line: null });
    expect(placeForInvoice([line("a")], "gone")).toEqual({ gone: true });
  });
});
