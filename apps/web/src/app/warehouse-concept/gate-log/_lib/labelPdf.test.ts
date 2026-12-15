import { describe, expect, it } from "vitest";
import { jsPDF } from "jspdf";
import { fitHeaderRef } from "./labelPdf";

// The label header is 86 mm wide (100 mm label, 7 mm margins), courier bold.
const header = () => {
  const doc = new jsPDF({ unit: "mm", format: [100, 150] });
  doc.setFont("courier", "bold");
  return doc;
};

describe("fitHeaderRef (WHC-0443)", () => {
  it("prints a walk-in reference whole, a little smaller than 24 pt", () => {
    const doc = header();
    expect(fitHeaderRef(doc, "WALKIN-261215-001", 86)).toBe("WALKIN-261215-001");
    expect(doc.getFontSize()).toBeLessThan(24);
    expect(doc.getFontSize()).toBeGreaterThanOrEqual(16);
  });

  it("keeps a short warehouse reference at 24 pt", () => {
    const doc = header();
    expect(fitHeaderRef(doc, "WCZ00001234", 86)).toBe("WCZ00001234");
    expect(doc.getFontSize()).toBe(24);
  });

  it("cuts only a reference too long even at 16 pt", () => {
    const doc = header();
    const out = fitHeaderRef(doc, "X".repeat(40), 86);
    expect(doc.getFontSize()).toBe(16);
    expect(out.endsWith("...")).toBe(true);
  });
});
