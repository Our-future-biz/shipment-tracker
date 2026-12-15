import { describe, expect, it } from "vitest";
import { orderStatusText } from "./portal";

describe("an order's status in the portal's Done list (TRC-1088)", () => {
  it("a rejected order says so in both languages, not its code", () => {
    expect(orderStatusText("REJECTED")).toEqual({ cs: "Odmítnuto", en: "Rejected" });
  });
});
