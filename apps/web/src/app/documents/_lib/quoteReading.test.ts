import { describe, expect, it } from "vitest";
import { blockedAfterChange, quoteAfterReading, quoteReadingPatch, quoteTargetBlocked } from "./quoteReading";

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

// A colleague's quote was read into and refused only on Write, after the paid read: said as it is picked.
describe("quoteTargetBlocked", () => {
  const picked = (over: object = {}) =>
    ({ quoteNumber: "QCZ20261010001", status: "draft", storedStatus: "draft", data: {}, allowedTransitions: [], canEdit: true, ...over }) as unknown as Parameters<typeof quoteTargetBlocked>[0];

  it("is nothing for an open quote the user may change, or one read without its permissions", () => {
    expect(quoteTargetBlocked(picked())).toBeNull();
    expect(quoteTargetBlocked(picked({ canEdit: undefined }))).toBeNull();
  });

  it("says who may change a quote the user may only read, in the quote page's words", () => {
    expect(quoteTargetBlocked(picked({ canEdit: false, editBlockedReason: "only a@b.cz (Quoted by) or a manager can change this quote" }))).toBe(
      "Only a@b.cz (Quoted by) or a manager can change this quote.",
    );
    expect(quoteTargetBlocked(picked({ canEdit: false }))).toBe("Only the person in Quoted by or a manager can change this quote.");
  });

  it("names a closed quote first", () => {
    expect(quoteTargetBlocked(picked({ status: "lost", storedStatus: "lost", canEdit: false }))).toBe("QCZ20261010001 is Lost: it stays as it is.");
  });
});

// Review of system-30: a write refused as changed meanwhile read the quote again, but only asked whether it went out or
// was decided - one given to a colleague meanwhile was compared again, and its next Write refused once more.
describe("blockedAfterChange", () => {
  const quote = (over: object = {}) =>
    ({ quoteNumber: "QCZ20261010001", status: "draft", storedStatus: "draft", data: {}, allowedTransitions: [], canEdit: true, ...over }) as unknown as Parameters<typeof blockedAfterChange>[0];

  it("is nothing for a quote that still takes the reading", () => {
    expect(blockedAfterChange(quote())).toBeNull();
  });

  it("says a quote given to someone else meanwhile takes nothing, as it is said before the read", () => {
    expect(blockedAfterChange(quote({ canEdit: false }))).toBe("Nothing was written. Only the person in Quoted by or a manager can change this quote.");
  });

  it("says a quote decided meanwhile takes nothing", () => {
    expect(blockedAfterChange(quote({ status: "lost", storedStatus: "lost" }))).toBe("Nothing was written. QCZ20261010001 is Lost: it stays as it is.");
  });
});
