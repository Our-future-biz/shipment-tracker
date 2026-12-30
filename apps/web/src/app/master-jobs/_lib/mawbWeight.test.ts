import { describe, expect, it } from "vitest";
import { mawbGap, mawbGapText } from "./mawbWeight";

describe("the MAWB's chargeable weight beside its shipments' (E4)", () => {
  it("is worked out from the master job's own weight and volume, and compared", () => {
    // 2.5 t on 14 m³: 2,500 kg gross against 2,333.3 kg by volume.
    const gap = mawbGap({ totalWeightTons: "2.5", totalVolumeCbm: "14" }, [1.6667, 2]);
    expect(gap).toEqual({ mawbKg: 2500, shipmentsKg: 3666.7, gapKg: 1166.7 });
    expect(mawbGapText(gap, "MAWB")).toBe("Chargeable weight: MAWB 2,500.0 kg · shipments 3,666.7 kg · 1,166.7 kg more on the shipments");
    expect(mawbGapText(mawbGap({ totalWeightTons: "4", totalVolumeCbm: "" }, [1.6667, 2]), "MAWB")).toMatch(/333\.3 kg more on the MAWB$/);
    expect(mawbGapText(mawbGap({ totalWeightTons: "2" }, [2]), "MAWB")).toMatch(/· the same$/);
  });

  it("asks for the MAWB's figures while there are none", () => {
    const gap = mawbGap({ totalWeightTons: "", totalVolumeCbm: null }, [2]);
    expect(gap).toEqual({ mawbKg: null, shipmentsKg: 2000, gapKg: null });
    expect(mawbGapText(gap, "MAWB")).toMatch(/^Chargeable weight: shipments 2,000\.0 kg\. Fill in/);
  });
});
