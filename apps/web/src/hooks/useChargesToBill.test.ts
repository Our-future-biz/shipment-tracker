import { describe, expect, it } from "vitest";
import { toAcceptCount, type PositionCharges } from "./useChargesToBill";

describe("warehouse charges to bill", () => {
  it("counts what is still to add to the job's Selling", () => {
    const charge = (accepted: boolean) => ({ accepted: accepted ? { sellingId: "s", qty: 1, unitPrice: 1, amount: 1, currency: "CZK", addedAt: "" } : null }) as PositionCharges["charges"][number];
    const positions = [
      { movementId: "a", ref: "WCZ1", left: false, charges: [charge(true), charge(false)] },
      { movementId: "b", ref: "WCZ2", left: true, charges: [charge(false)] },
    ];
    expect(toAcceptCount(positions)).toBe(2);
    expect(toAcceptCount([])).toBe(0);
  });
});
