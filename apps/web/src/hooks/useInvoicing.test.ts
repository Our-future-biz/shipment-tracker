import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";

const { invoicingGet } = vi.hoisted(() => ({ invoicingGet: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { invoicing: { invoicingGet } } }));

import { billingCurrencyNow, invoicingKey, invoicingKeys } from "./useInvoicing";

const billedIn = (billingCurrency: string) => ({ billingSettings: { billingCurrency } });

// A line added right after the customer was picked went in the currency of before (OR30-1488).
describe("the currency a new line starts in", () => {
  beforeEach(() => {
    invoicingGet.mockReset();
  });

  it("is read again even when nothing here marked it out of date: someone else may have picked the customer", async () => {
    const client = new QueryClient();
    client.setQueryData(invoicingKey("j1"), billedIn("CZK"));
    invoicingGet.mockResolvedValue(billedIn("EUR"));
    expect(await billingCurrencyNow(client, "j1")).toBe("EUR");
    expect(invoicingGet).toHaveBeenCalledTimes(1);
  });

  it("is read again once a new customer marked it out of date", async () => {
    const client = new QueryClient();
    client.setQueryData(invoicingKey("j1"), billedIn("CZK"));
    await client.invalidateQueries({ queryKey: invoicingKeys.all });
    invoicingGet.mockResolvedValue(billedIn("EUR"));
    expect(await billingCurrencyNow(client, "j1")).toBe("EUR");
  });

  it("is never the old one when it can't be read again", async () => {
    const client = new QueryClient();
    client.setQueryData(invoicingKey("j1"), billedIn("CZK"));
    await client.invalidateQueries({ queryKey: invoicingKeys.all });
    invoicingGet.mockRejectedValue(new Error("down"));
    await expect(billingCurrencyNow(client, "j1")).rejects.toThrow("down");
  });

  it("is CZK for a shipment without billing settings", async () => {
    invoicingGet.mockResolvedValue({ billingSettings: null });
    expect(await billingCurrencyNow(new QueryClient(), "j1")).toBe("CZK");
  });
});
