import { describe, expect, it } from "vitest";
import { closeMonthState, consignmentInternalAmount, monthLabel, monthOf, monthTotal } from "./internalBilling";

describe("months", () => {
  it("read as words", () => {
    expect(monthLabel("2026-10")).toBe("October 2026");
    expect(monthLabel("2027-01")).toBe("January 2027");
    expect(monthLabel("2026-13")).toBe("2026-13");
  });

  it("follow the Prague calendar", () => {
    // 31 Oct 23:30 UTC is already 1 November in Prague (CET, +1).
    expect(monthOf("2026-10-31T23:30:00Z")).toBe("2026-11");
    expect(monthOf(null)).toBe("");
  });

  it("sum their departments", () => {
    expect(monthTotal({ totals: [{ department: "Ocean", count: 2, amount: 3000 }, { department: "Air", count: 1, amount: 1200 }] })).toBe(4200);
  });
});

describe("closing a month", () => {
  const open = { status: "OPEN" as const, month: "2026-09" };

  it("is for a manager, after the month, with every charge priced", () => {
    expect(closeMonthState(open, [{ notPriced: false }], true, "2026-10")).toEqual({ allowed: true, reason: "" });
    expect(closeMonthState(open, [], false, "2026-10").reason).toBe("Only a manager closes a month");
    expect(closeMonthState({ ...open, month: "2026-10" }, [], true, "2026-10").reason).toBe("The month is not over yet");
    expect(closeMonthState({ ...open, status: "CLOSED" }, [], true, "2026-10").reason).toBe("Already closed");
    expect(closeMonthState(open, [{ notPriced: true }, { notPriced: true }], true, "2026-10").reason).toMatch(/^2 charges are not priced/);
  });

  // TC-1349: a reversed charge keeps "Not priced" in its text; the server's flag says it no longer waits.
  it("opens once the not-priced charges are reversed", () => {
    const reversed = [
      { notPriced: false, description: "Not priced: no valid Internal tariff" },
      { notPriced: false, description: "Reversal of the 2026-09 charge: POD voided" },
    ];
    expect(closeMonthState(open, reversed, true, "2026-10").allowed).toBe(true);
  });
});

describe("internal price of a consignment", () => {
  it("sums its charges and adjustments of the month", () => {
    const charges = [
      { consignmentId: "c1", amount: 2400, notPriced: false },
      { consignmentId: "c1", amount: -400, notPriced: false },
      { consignmentId: "c2", amount: 900, notPriced: false },
    ];
    expect(consignmentInternalAmount(charges, "c1")).toEqual({ amount: 2000, notPriced: false });
    expect(consignmentInternalAmount(charges, "c3")).toBeNull();
  });
});
