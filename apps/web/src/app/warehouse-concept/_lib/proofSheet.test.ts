import { describe, expect, it } from "vitest";
import { proofLineRows, proofRows, proofSheetHtml, proofSheetReady, type ProofSheetInput } from "./proofSheet";

// Owl Council 2, S5: the one-page proof of a remeasurement (only the survey printed).

const line = (pieces: string, l: string, w: string, h: string, kg: string) => ({ pieces, lengthCm: l, widthCm: w, heightCm: h, weightPerPcKg: kg });
const sheet = (over: Partial<ProofSheetInput> = {}): ProofSheetInput => ({
  ref: "WCZ2026000045",
  jobNumber: "CZ00000283",
  customer: "TEST <b>GmbH</b>",
  containerNumber: "",
  declared: { pieces: 10, kg: 1000, cbm: 4 },
  gate: null,
  measured: { pieces: 10, kg: 1100, cbm: 4.8 },
  lines: [line("10", "120", "80", "50", "110")],
  savedAt: "26.11.2026 10:00",
  reweigh: null,
  tolerance: "5 %",
  note: "",
  printedAt: "26.11.2026 11:00",
  ...over,
});

describe("the remeasurement proof sheet", () => {
  it("sets declared, gate and measured side by side, with measured against declared", () => {
    expect(proofRows({ pieces: 10, kg: 1000, cbm: 4 }, null, { pieces: 10, kg: 1100, cbm: 4.8 })).toEqual([
      ["Colli", "10", "—", "10", "none"],
      ["Gross weight (kg)", "1,000.0", "—", "1,100.0", "+100.0 (+10.0 %)"],
      ["Volume (CBM)", "4.000", "—", "4.800", "+0.800 (+20.0 %)"],
      ["Chargeable W/M", "4.00", "—", "4.80", "+0.80 (+20.0 %)"],
    ]);
  });

  it("lists each measured line as typed, with its weight and volume", () => {
    expect(proofLineRows([line("10", "120", "80", "50", "110"), line("", "", "", "", "")])).toEqual([
      ["1", "10", "120", "80", "50", "110", "1100.0", "4.800"],
      ["2", "—", "—", "—", "—", "—", "—", "—"],
    ]);
  });

  it("prints the re-weigh against the tolerance, and never the customer's text as HTML", () => {
    const html = proofSheetHtml(sheet({ reweigh: { weighedKg: 1062, weighedAt: "26.11.2026 09:00", weighedBy: "Eva", declaredKg: 1000, variancePct: 0.062, flagged: true } }));
    expect(html).toContain("WCZ2026000045 — Remeasurement proof sheet");
    expect(html).toContain("1,062.0 kg on 26.11.2026 09:00 by Eva — declared 1,000.0 kg, +6.2 % (more than 5 %)");
    expect(html).toContain("TEST &lt;b&gt;GmbH&lt;/b&gt;");
    expect(html).not.toContain("<b>GmbH</b>");
    expect(proofSheetHtml(sheet({ lines: [] }))).toContain("No measured lines saved.");
  });

  it("has something to print once lines are saved or the cargo is re-weighed", () => {
    expect(proofSheetReady([], null)).toBe(false);
    expect(proofSheetReady([line("", "", "", "", "")], null)).toBe(false);
    expect(proofSheetReady([line("2", "", "", "", "")], null)).toBe(true);
    expect(proofSheetReady([], { weighedKg: 100 })).toBe(true);
  });
});
