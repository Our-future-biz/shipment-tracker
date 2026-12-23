import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { refreshCustomerLists } from "./useCustomers";

describe("refreshCustomerLists", () => {
  it("reads the Customer Database and the Tariffs suppliers again, so a new rail operator, haulier or shipping line shows there", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();

    refreshCustomerLists(queryClient);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["customers"] });
    // The list's money too, or the new company's row says "Not worked out yet" instead of 0.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["customer-shipment-financials"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["rail-tariffs"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["collection-tariffs"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["ocean-tariffs"] });
  });
});
