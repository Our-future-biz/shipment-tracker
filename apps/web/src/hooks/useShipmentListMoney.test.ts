import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ api: {}, apiErrorMessage: String }));

import { listMoneyOf } from "./useShipmentListMoney";

const item = { shipmentId: "a", currency: "EUR", selling: 10, buying: 4, profit: 6, missingCurrencies: [] };

describe("what a shipment's money columns can show", () => {
  it("tells no costs, a missing rate and a job the user may not see from a figure", () => {
    expect(listMoneyOf(item)).toEqual({ state: "known", currency: "EUR", selling: 10, buying: 4, profit: 6 });
    expect(listMoneyOf({ ...item, selling: null, buying: null, profit: null })).toEqual({ state: "none" });
    expect(listMoneyOf({ ...item, selling: null, buying: null, profit: null, missingCurrencies: ["GBP"] })).toEqual({ state: "no-rate", currencies: ["GBP"] });
    expect(listMoneyOf(undefined)).toEqual({ state: "hidden" });
  });
});
