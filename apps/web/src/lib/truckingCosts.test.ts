import { describe, expect, it } from "vitest";
import { truckingCostTag } from "./truckingCosts";

const ctx = { consignments: [{ id: "c1", ref: "TCZ1" }], tripRefs: new Map([["t1", "LCZ1"]]), shipmentId: "s1" };

describe("truckingCostTag without Trucking", () => {
  it("keeps the label and drops the link when the company has Trucking hidden", () => {
    expect(truckingCostTag("trucking:consignment:c1", { ...ctx, linkable: false })).toMatchObject({ label: "Kept by Trucking · TCZ1", href: null });
    expect(truckingCostTag("trucking:trip:t1", ctx)?.href).toBe("/trucking/trips/t1");
  });
});

describe("a trip's charge to the customer and a recharged haulier charge (Test Council S11-01)", () => {
  it("links a cancelled truck's or a return's charge to its trip, and names a recharge", () => {
    expect(truckingCostTag("trucking:trip-charges:t1", ctx)).toMatchObject({ label: "Kept by Trucking · charge of trip LCZ1", href: "/trucking/trips/t1" });
    expect(truckingCostTag("trucking:trip-charges:t9", ctx)).toMatchObject({ label: "Kept by Trucking · trip charge", href: "/trucking/trips/t9" });
    expect(truckingCostTag("trucking:recharge:l1", ctx)?.label).toBe("Kept by Trucking · recharged haulier charge");
    // A trip's own buying rows are still the trip's, and a difference line of a charge keeps its tag.
    expect(truckingCostTag("trucking:trip:t1", ctx)?.label).toBe("Kept by Trucking · trip LCZ1");
    expect(truckingCostTag("trucking:trip-charges:t1:diff:1", ctx)?.href).toBe("/trucking/trips/t1");
  });
});
