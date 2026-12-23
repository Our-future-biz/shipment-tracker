import { describe, expect, it } from "vitest";
import { missingWm, splitAddsToOwnPart, splitLines, splitPosts, type MasterInvoiceRow } from "./masterInvoice";

const rows: MasterInvoiceRow[] = [
  { shipmentId: "a", jobNumber: "CZ1", freightTon: 2.5 },
  { shipmentId: "b", jobNumber: "CZ2", freightTon: 0 },
  { shipmentId: "c", jobNumber: "CZ3", freightTon: 1 },
];

describe("splitLines", () => {
  it("takes only the ticked shipments, weighted by their W/M", () => {
    expect(splitLines(rows, new Set(["a", "c"]), "wm")).toEqual([
      { shipmentId: "a", weight: 2.5 },
      { shipmentId: "c", weight: 1 },
    ]);
  });

  it("per shipment, weighs every ticked shipment the same, W/M or not", () => {
    expect(splitLines(rows, new Set(["a", "b"]), "shipment")).toEqual([
      { shipmentId: "a", weight: 1 },
      { shipmentId: "b", weight: 1 },
    ]);
  });
});

describe("missingWm", () => {
  it("names a ticked shipment without W/M only for a W/M split", () => {
    expect(missingWm(rows, new Set(["a", "b"]), "wm").map((r) => r.jobNumber)).toEqual(["CZ2"]);
    expect(missingWm(rows, new Set(["a", "b"]), "shipment")).toEqual([]);
  });

  it("ignores an unticked shipment without W/M", () => {
    expect(missingWm(rows, new Set(["a", "c"]), "wm")).toEqual([]);
  });
});

describe("splitPosts", () => {
  const had = { realAmount: "10.00", realCurrency: "EUR", invoiceNumber: "OLD" };
  const line = { shipmentId: "a", amount: "50.00", existing: null, beside: false, billed: false };
  const posts = (over: Partial<Parameters<typeof splitPosts>[0]>, ...replaced: string[]) => splitPosts({ ...line, ...over }, new Set(replaced));

  it("counts a shipment with no cost, and one whose cost is another invoice's, billed or not", () => {
    expect(posts({})).toBe(true);
    expect(posts({ existing: had, beside: true })).toBe(true);
    expect(posts({ existing: had, beside: true, billed: true })).toBe(true);
    expect(posts({ amount: null })).toBe(false);
  });

  it("counts one keeping its cost only once it is replaced, never a billed one", () => {
    expect(posts({ existing: had })).toBe(false);
    expect(posts({ existing: had }, "a")).toBe(true);
    expect(posts({ existing: had, billed: true }, "a")).toBe(false);
  });
});

describe("splitAddsToOwnPart", () => {
  const own = { realAmount: "50.00", realCurrency: "EUR", invoiceNumber: "INV-1" };
  const line = (shipmentId: string, over = {}) => ({ shipmentId, amount: "50.00", existing: null, beside: false, billed: false, ...over });

  it("is true when the invoice's part stays on one shipment and another gets a new one", () => {
    expect(splitAddsToOwnPart([line("a", { existing: own }), line("b")], new Set())).toBe(true);
    expect(splitAddsToOwnPart([line("a", { existing: own, billed: true }), line("b")], new Set(["a"]))).toBe(true);
  });

  it("is false once the part is replaced, when nothing is added, or when what stays is another cost", () => {
    expect(splitAddsToOwnPart([line("a", { existing: own }), line("b")], new Set(["a"]))).toBe(false);
    expect(splitAddsToOwnPart([line("a", { existing: own }), line("b", { existing: own })], new Set(["b"]))).toBe(false);
    expect(splitAddsToOwnPart([line("a", { existing: { ...own, invoiceNumber: "" } }), line("b")], new Set())).toBe(false);
    expect(splitAddsToOwnPart([line("a", { existing: own, beside: true }), line("b")], new Set())).toBe(false);
  });
});
