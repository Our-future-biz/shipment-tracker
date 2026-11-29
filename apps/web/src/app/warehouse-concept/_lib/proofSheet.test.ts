import { describe, expect, it } from "vitest";
import { declaredChanged, proofDeclaredAsTold, proofLineRows, proofRows, proofSheetHtml, proofSheetReady, type ProofSheetInput } from "./proofSheet";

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

// Test Council S4-09: after Operations amended the shipment to the measured figures, the sheet printed
// "Declared 4.2, Measured 4.2" - the difference the customer disputes was gone from the evidence.
describe("the proof sheet's Declared column", () => {
  // Read on the server with the job section (review of system-26: read from the browser, a failed read printed the
  // shipment's figures of today as the ones told).
  it("is what the shipment declared when Operations was last informed, as the job section carries it", () => {
    const figures = { pieces: 10, kg: 1000, cbm: 3.1, toldAt: "2026-11-22T09:00:00.000Z" };
    expect(proofDeclaredAsTold(true, { state: "told", figures })).toEqual({ ok: true, asTold: { totals: { pieces: 10, kg: 1000, cbm: 3.1 }, toldAt: "2026-11-22T09:00:00.000Z" } });
    // Never informed: the shipment's figures of today are the declared ones.
    expect(proofDeclaredAsTold(true, { state: "none", figures: null })).toEqual({ ok: true, asTold: null });
    // A stand-alone position has no shipment: nothing to read.
    expect(proofDeclaredAsTold(false, undefined)).toEqual({ ok: true, asTold: null });
  });

  it("is not printed while it is not known, nor when it could not be read - never today's figures as told", () => {
    expect(proofDeclaredAsTold(true, undefined)).toMatchObject({ ok: false, why: expect.stringMatching(/still being read/) });
    expect(proofDeclaredAsTold(true, { state: "unread", figures: null })).toMatchObject({ ok: false, why: expect.stringMatching(/could not be read just now/) });
  });

  it("prints those figures and the difference, with what the shipment says now beside them", () => {
    const base = { ref: "WCZ2026000045", jobNumber: "CZ00000045", customer: "ACME", containerNumber: "", gate: null, lines: [], savedAt: "", reweigh: null, tolerance: "5 %", note: "", printedAt: "" };
    const amended = { pieces: 10, kg: 1000, cbm: 4.2 };
    const html = proofSheetHtml({ ...base, declared: amended, measured: amended, declaredAsTold: { totals: { pieces: 10, kg: 1000, cbm: 3 }, toldAt: "22.11.2026 10:00" } });
    expect(html).toContain("<td>3.000</td>");
    expect(html).toContain("+1.200 (+40.0 %)");
    expect(html).toContain("Declared as told to Operations on 22.11.2026 10:00. Now on the shipment: 10 colli · 1,000.0 kg · 4.200 CBM — changed since.");
    // Not amended since: said once, without "now".
    const same = proofSheetHtml({ ...base, declared: { pieces: 10, kg: 1000, cbm: 3 }, measured: amended, declaredAsTold: { totals: { pieces: 10, kg: 1000, cbm: 3 }, toldAt: "22.11.2026 10:00" } });
    expect(same).toContain("Declared as told to Operations on 22.11.2026 10:00.</div>");
    expect(same).not.toContain("Now on the shipment");
    // Operations never informed: the shipment as it is, as before.
    const never = proofSheetHtml({ ...base, declared: amended, measured: amended });
    expect(never).not.toContain("as told to Operations");
    expect(never).toContain("<td>4.200</td>");
  });

  it("tells a changed figure from rounding", () => {
    expect(declaredChanged({ pieces: 10, kg: 1000, cbm: 3 }, { pieces: 10, kg: 1000.01, cbm: 3.0001 })).toBe(false);
    expect(declaredChanged({ pieces: 10, kg: 1000, cbm: 3 }, { pieces: 11, kg: 1000, cbm: 3 })).toBe(true);
    expect(declaredChanged({ pieces: 10, kg: 1000, cbm: 3 }, null)).toBe(false);
  });
});
