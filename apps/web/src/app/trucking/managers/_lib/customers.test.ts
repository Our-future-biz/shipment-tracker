import { describe, expect, it } from "vitest";
import { customerFigures, customerName, customerOptions, worstCustomers } from "./customers";

const customer = (id: string, urgent: number, attention = 0, inWork = 10) => ({ id, name: id, inWork, urgent, attention });

describe("the Cockpit by customer", () => {
  const all = [customer("f", 9), customer("e", 8), customer("d", 7), customer("c", 6), customer("b", 5), customer("a", 4), customer("z", 0, 3)];
  it("names the five with the most URGENT rows, none without one", () => {
    expect(worstCustomers(all).map((c) => c.id)).toEqual(["f", "e", "d", "c", "b"]);
    expect(worstCustomers([customer("z", 0, 3)])).toEqual([]);
  });
  it("lists them by name with their rows, and keeps a chosen one with nothing left", () => {
    expect(customerOptions([customer("b", 1, 2), customer("a", 0)], null)).toEqual([{ value: "a", label: "a (0 of 10)" }, { value: "b", label: "b (3 of 10)" }]);
    expect(customerOptions([], "gone")).toEqual([{ value: "gone", label: "Nothing in work" }]);
    expect(customerName([], "gone")).toBe("a customer with nothing in work");
    expect(customerFigures(customer("b", 1, 2))).toBe("10 in work, 1 URGENT, 2 ATTENTION");
  });
});
