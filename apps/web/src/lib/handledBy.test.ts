import { describe, expect, it } from "vitest";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { emptiedHandledByText, emptiesHandledBy } from "./handledBy";

describe("emptying Handled By", () => {
  it("is asked about only when somebody is taken out of it", () => {
    expect(emptiesHandledBy("personInCharge", "", "jan@cto.cz")).toBe(true);
    expect(emptiesHandledBy("personInCharge", "eva@cto.cz", "jan@cto.cz")).toBe(false);
    expect(emptiesHandledBy("personInCharge", "", "")).toBe(false);
    expect(emptiesHandledBy("holidayCover", "", "jan@cto.cz")).toBe(false);
  });

  it("says who may change the shipment then, as the edit rule has it", () => {
    const user = { role: "user", email: "petr@cto.cz" };
    expect(emptiedHandledByText("")).toContain("any user can then change its details");
    expect(canChangeShipmentDetails(user, { personInCharge: "", holidayCover: "" })).toBe(true);
    expect(emptiedHandledByText("Eva Malá")).toContain("Only its Holiday Cover (Eva Malá) and managers");
    expect(canChangeShipmentDetails(user, { personInCharge: "", holidayCover: "eva@cto.cz" })).toBe(false);
    expect(emptiedHandledByText("", "its Handled By and Holiday Cover")).toContain("any user can then change its Handled By and Holiday Cover.");
  });
});
