import { describe, expect, it } from "vitest";
import { inquiryGateMessage } from "../../utils/warehouseInquiry.utils";

// SA30-1330, 1331, 1376, 2892: the gate read only the saved answer, so a piece of 12.5 t went out
// after a "No", past the question, on a copy, or in a larger number than approved.
describe("a piece of 12.5 t or more in the package lines", () => {
  const cargo = (qty: number, weight = 13000) => ({ serviceType: "Sea LCL", packages: [{ qty, weight }] });
  const approved = { id: "i1", status: "approved", pieces: 1, requestedById: "u1", priceEurPerPiece: 650 };
  const fee = { pairId: "heavy-cargo-warehouse", amount: 650, currency: "EUR" };

  it("holds the quote until the warehouse is asked, answered No or not at all", () => {
    expect(inquiryGateMessage(cargo(1), "ready_to_send")).toMatch(/ask the warehouse first/);
    expect(inquiryGateMessage({ ...cargo(1), heavyPieces: { anyOver2t: false } }, "quoted")).toMatch(/ask the warehouse first/);
  });

  it("holds lines without a weight when the typed total makes a piece of them that heavy, not when it need not", () => {
    const typed = (qty: number, weight: number) => ({ serviceType: "Sea LCL", packages: [{ qty }], weight, heavyPieces: { anyOver2t: false } });
    expect(inquiryGateMessage(typed(1, 13000), "ready_to_send")).toMatch(/ask the warehouse first/);
    expect(inquiryGateMessage(typed(2, 25000), "quoted")).toMatch(/ask the warehouse first/);
    expect(inquiryGateMessage(typed(2, 24000), "ready_to_send")).toBeNull();
    // A weight on any line: the lines say it, as the cargo's total does.
    expect(inquiryGateMessage({ ...typed(1, 13000), packages: [{ qty: 1 }, { qty: 1, weight: 500 }] }, "ready_to_send")).toBeNull();
  });

  it("holds a copy, which brings the fee's lines but not the warehouse's approval", () => {
    const copy = { ...cargo(1), heavyPieces: { anyOver2t: true, pieces: { "12500": 1 } }, buyingLines: [fee], sellingLines: [{ ...fee, amount: 700 }] };
    expect(inquiryGateMessage(copy, "ready_to_send")).toMatch(/ask the warehouse first/);
  });

  it("holds more pieces than the warehouse approved, and lets the approved number go", () => {
    const quote = { heavyPieces: { anyOver2t: true, pieces: { "12500": 1 } }, warehouseInquiry: approved, buyingLines: [fee] };
    expect(inquiryGateMessage({ ...cargo(1), ...quote }, "ready_to_send")).toBeNull();
    expect(inquiryGateMessage({ ...cargo(2), ...quote }, "ready_to_send")).toMatch(/approved 1 colli of 12.5 t or more, the quote has 2/);
  });

  it("lets lighter pieces and other freight modes go", () => {
    expect(inquiryGateMessage(cargo(20, 12499), "ready_to_send")).toBeNull();
    expect(inquiryGateMessage({ ...cargo(1), serviceType: "Break Bulk" }, "ready_to_send")).toBeNull();
  });
});
