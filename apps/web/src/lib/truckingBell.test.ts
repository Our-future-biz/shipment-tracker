import { describe, expect, it } from "vitest";
import { truckingApprovalsTitle, truckingBellTitle, truckingNobodyTitle } from "./truckingBell";

describe("the title of a Trucking bell line", () => {
  it("names a contract list ending as one, not as an order not confirmed (Test Council S12-07)", () => {
    expect(truckingBellTitle("REJECTED", "LCZ2026000001")).toBe("Rejected · LCZ2026000001");
    expect(truckingBellTitle("NOT_CONFIRMED", "LCZ2026000001")).toBe("Not confirmed · LCZ2026000001");
    expect(truckingBellTitle("SELL_LIST_ENDING", "Alfa 2026")).toBe("Contract list ends · Alfa 2026");
    expect(truckingBellTitle("SOMETHING_NEW", "Alfa 2026")).toBe("Alfa 2026");
    expect(truckingBellTitle("ANSWERED", "Margin approved · TCZ1")).toBe("Margin approved · TCZ1");
  });

  it("has one line for a manager who may answer something, and none for nothing (Council Outlay 16, D16)", () => {
    expect([truckingApprovalsTitle(0), truckingApprovalsTitle(3)]).toEqual([null, "Trucking: 3 waiting for a manager"]);
  });

  it("has one line for an admin about what nobody at work can approve (Owl Council 4, K31)", () => {
    expect([truckingNobodyTitle(0), truckingNobodyTitle(2)]).toEqual([null, "Trucking: nobody at work can approve 2"]);
  });
});
