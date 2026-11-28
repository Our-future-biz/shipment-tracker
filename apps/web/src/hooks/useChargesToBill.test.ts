import { describe, expect, it } from "vitest";
import { chargesSummary, chargeToAdd, toAcceptCount, type PositionCharges } from "./useChargesToBill";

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

  // Test Council S4-05: the card proposed what the job's Selling already held and could only add it.
  const row = (over: Partial<PositionCharges["charges"][number]> = {}) => ({ accepted: null, dismissed: null, sameCode: [], ...over }) as PositionCharges["charges"][number];
  const onSelling = { sellingId: "s", qty: 1, unitPrice: 1, amount: 1, currency: "CZK", addedAt: "" };
  const sameCode = [{ sellingId: "q", description: "CFS deconsolidation", amount: 1850, currency: "CZK" }];
  const dismissed = { how: "billed", reason: "on the quote's line", by: "Jana", at: "" };

  it("does not count a proposal set aside, or one whose charge code the job's Selling holds already", () => {
    expect(chargeToAdd(row())).toBe(true);
    expect(chargeToAdd(row({ dismissed }))).toBe(false);
    expect(chargeToAdd(row({ sameCode }))).toBe(false);
    expect(chargeToAdd(row({ accepted: onSelling }))).toBe(false);
    expect(toAcceptCount([{ movementId: "a", ref: "WCZ1", left: false, charges: [row(), row({ dismissed }), row({ sameCode }), row({ accepted: onSelling })] }])).toBe(1);
  });

  it("says what is left beside the card's title, and that it is read-only before the cut-over (S4-16)", () => {
    const of = (...charges: PositionCharges["charges"]) => [{ movementId: "a", ref: "WCZ1", left: false, charges }];
    expect(chargesSummary(of(row(), row({ dismissed })), true)).toBe("1 to add");
    expect(chargesSummary(of(row({ accepted: onSelling })), true)).toBe("all on the job’s Selling");
    expect(chargesSummary(of(row({ accepted: onSelling }), row({ sameCode })), true)).toBe("nothing left to add");
    expect(chargesSummary(of(row()), false)).toBe("read-only until the warehouse works in Warehouse Concept");
  });
});
