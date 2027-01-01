import { describe, expect, it } from "vitest";
import { boxStatusOptions } from "./statuses";

describe("the statuses offered for a whole box (Council Outlay 19, K2)", () => {
  it("are those of the service's direction, never Cancelled", () => {
    const values = (direction: string | null) => boxStatusOptions(direction).map((o) => o.value);
    expect(values("import")).toContain("Billing [IMP]");
    expect(values("import").some((s) => s.includes("[EXP]"))).toBe(false);
    expect(values("export")).toContain("Pre-Alert Sent [EXP]");
    for (const d of ["import", "export", null]) expect(values(d)).not.toContain("Cancelled Shipment");
  });
});
