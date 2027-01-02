import { describe, expect, it } from "vitest";
import { detentionDaysBehind, detentionLineOf, detentionLineText } from "./freeTime";

const BOX = "MSKU1234565";
const line = (over: object = {}) => ({ category: "det", description: detentionLineText(BOX, 3, "2026-12-20"), realQty: "3", invoiceNumber: "", received: false, containerNumber: "", ...over });

describe("a container's detention line on Costs", () => {
  it("is found by the container it names, or as the only one", () => {
    const [mine, other] = [line(), line({ description: "Detention TCLU1234568" })];
    expect(detentionLineOf([other, mine], BOX, 2, "det")).toBe(mine);
    expect(detentionLineOf([other], BOX, 2, "det")).toBeUndefined();
    expect(detentionLineOf([line({ description: "As agreed" })], BOX, 1, "det")).toBeDefined();
  });

  it("is behind once the clock counted more days since it was added", () => {
    expect(detentionDaysBehind(line(), 5)).toBe(3);
    expect(detentionDaysBehind(line(), 3)).toBeNull();
  });

  it("is a person's own once they changed it, or the carrier's invoice is in", () => {
    for (const own of [{ description: "Detention as agreed" }, { realQty: "2" }, { invoiceNumber: "F1" }, { received: true }]) expect(detentionDaysBehind(line(own), 5), JSON.stringify(own)).toBeNull();
  });
});
