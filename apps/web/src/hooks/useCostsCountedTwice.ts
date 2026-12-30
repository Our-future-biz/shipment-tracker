"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * The shipments that may carry a master job's cost twice (managers only). Under "invoicing": a cost line changed on a
 * shipment or a master job, and a split processed, have the list read again; anew each time it is shown, as a cost put
 * right on the shipment's own page refreshes that shipment only.
 */
export function useCostsCountedTwice({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: ["invoicing", "costs-counted-twice"] as const,
    queryFn: async () => (await api.invoicing.invoicingCostsCountedTwice()).items,
    enabled,
    staleTime: 0,
  });
}
