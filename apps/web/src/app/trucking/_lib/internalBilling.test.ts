import { describe, expect, it } from "vitest";
import { closeMonthState, internalPriceLine, internalPriceShown, monthLabel, monthOf, monthTotal } from "./internalBilling";
import { formatMoney } from "./tariffs";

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
  it("shows the ledger's charges of every month once written, else the price booked from the Internal tariff (TRC-2287, TRC-2908)", () => {
    // Delivered in November at 0, an exception of 300 charged in December: the server sums every month.
    expect(internalPriceShown({ bookedCzk: 10_000, exceptionsCzk: 0, charged: { amount: 300, notPriced: false } })).toEqual({ amount: 300, notPriced: false, charged: true });
    expect(internalPriceShown({ bookedCzk: 10_000, exceptionsCzk: 0, charged: null })).toEqual({ amount: 10_000, notPriced: false, charged: false });
    expect(internalPriceShown({ bookedCzk: null, exceptionsCzk: 0, charged: { amount: 0, notPriced: true } })).toEqual({ amount: 0, notPriced: true, charged: true });
    expect(internalPriceShown({ bookedCzk: null, exceptionsCzk: 0, charged: null })).toBeNull();
    // An exception charged before the delivery is: in the booked price, and named as charged already.
    expect(internalPriceShown({ bookedCzk: 9_500, exceptionsCzk: 2_000, charged: null })).toEqual({ amount: 9_500, notPriced: false, charged: false, exceptions: 2_000 });
    expect(internalPriceShown(null)).toBeNull();
  });
});

describe("the Money card's internal price line", () => {
  const notPriced = [{ code: "INTERNAL_NOT_PRICED" as const }];

  it("reads Not priced in red while the Internal tariff gives the booking no price and nothing is charged", () => {
    expect(internalPriceLine(null, notPriced)).toEqual({ text: "Not priced — the Internal tariff gives no price", notPriced: true });
  });

  it("says it is priced on delivery when nothing tells it is not", () => {
    expect(internalPriceLine(null, [{ code: "HAULIER_CREDIT" }])).toEqual({ text: "Priced from the internal tariff on delivery", notPriced: false });
  });

  it("shows the price once there is one: booked, charged, or charged not priced", () => {
    expect(internalPriceLine({ amount: 10_000, notPriced: false, charged: false }, notPriced)).toEqual({ text: `${formatMoney(10_000, "CZK")} · internal tariff at booking, charged at the POD check`, notPriced: false });
    expect(internalPriceLine({ amount: 9_500, notPriced: false, charged: false, exceptions: 2_000 }, [])).toEqual({
      text: `${formatMoney(9_500, "CZK")} · internal tariff at booking, charged at the POD check; ${formatMoney(2_000, "CZK")} of it exceptions, charged already`,
      notPriced: false,
    });
    expect(internalPriceLine({ amount: 300, notPriced: false, charged: true }, [])).toEqual({ text: `${formatMoney(300, "CZK")} · charged`, notPriced: false });
    expect(internalPriceLine({ amount: 0, notPriced: true, charged: true }, [])).toEqual({ text: `${formatMoney(0, "CZK")} · Not priced`, notPriced: true });
  });
});
