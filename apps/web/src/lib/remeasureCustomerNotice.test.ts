import { describe, expect, it } from "vitest";
import { chargeableWm, remeasureCustomerNotice } from "./remeasureCustomerNotice";

// Owl Council 2, S5: the notice for the customer, declared against measured, figure by figure.

describe("the remeasurement notice for the customer", () => {
  const declared = { colli: 20, weightKg: 3000, volumeCbm: 10 };
  const measured = { colli: 20, weightKg: 2750, volumeCbm: 31.68 };

  it("says each figure as declared and as measured, with the difference", () => {
    const text = remeasureCustomerNotice({ reference: "CZ00000053", declared, measured, measuredOn: "26.11.2026" });
    expect(text.split("\n")).toEqual([
      "Remeasurement notice — CZ00000053",
      "",
      "Our warehouse has measured your cargo (26.11.2026). The measured figures differ from the declared ones:",
      "",
      "Colli: declared 20, measured 20 (no difference)",
      "Gross weight: declared 3,000.0 kg, measured 2,750.0 kg (−250.0 kg)",
      "Volume: declared 10.000 CBM, measured 31.680 CBM (+21.680 CBM)",
      "Chargeable W/M: declared 10.000, measured 31.680 (+21.680)",
      "",
      "Charges calculated by weight or measure are based on the measured figures. A proof sheet with the measurements is available on request.",
    ]);
  });

  it("names a figure only one side has, and leaves out one neither has", () => {
    const text = remeasureCustomerNotice({ reference: "", declared: { colli: 0, weightKg: 1000, volumeCbm: 0 }, measured: { colli: 0, weightKg: 1000, volumeCbm: 4.8 } });
    expect(text).toContain("Remeasurement notice\n");
    expect(text).not.toContain("Colli:");
    expect(text).toContain("Volume: declared —, measured 4.800 CBM");
    expect(text).toContain("Chargeable W/M: declared 1.000, measured 4.800 (+3.800)");
  });

  it("charges by the larger of cubic metres and tonnes", () => {
    expect(chargeableWm({ colli: 1, weightKg: 3000, volumeCbm: 2 })).toBe(3);
    expect(chargeableWm({ colli: 1, weightKg: 500, volumeCbm: 2 })).toBe(2);
  });
});
