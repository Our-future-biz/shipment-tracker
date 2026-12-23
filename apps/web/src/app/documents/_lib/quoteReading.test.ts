import { describe, expect, it } from "vitest";
import { quoteAfterReading, quoteReadingPatch } from "./quoteReading";

const row = (column: string, extractedValue: string) => ({ column, extractedValue, existingValue: "", hasConflict: false, approved: true });

describe("a document read into a quote", () => {
  it("puts the prices per W/M on the new cargo, so the list has the right total (DR30-2148)", () => {
    const quote = { serviceType: "Sea LCL", weight: 7000, cbm: 5, buyingLines: [], sellingLines: [{ basis: "wm" as const, unitPrice: 10, qty: 7, amount: 70 }] };
    const { patch } = quoteReadingPatch([row("Gross weight (kg)", "14400")]);
    const line = quoteAfterReading(quote as never, patch).sellingLines![0]!;
    expect(line.qty).toBe(14.4);
    expect(line.amount).toBe(144);
  });

  it("asks about a weight whose dot may group thousands, not about a volume", () => {
    expect(quoteReadingPatch([row("Gross weight (kg)", "12.500")]).problems).toHaveLength(1);
    expect(quoteReadingPatch([row("Volume (cbm)", "14.500")]).problems).toEqual([]);
    expect(quoteReadingPatch([row("Cargo Readiness Date", "05/04/2027")]).problems).toHaveLength(1);
  });
});
