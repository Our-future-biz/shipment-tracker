"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Whether the costs of a shipment's master job are split to its shipments, read afresh each time it is asked: anyone may
 * have changed them since. Under the invoicing key, so what a master job's Costs Breakdown writes marks it out of date.
 * `watch`: read again every 15 seconds and on coming back to the window, for a dialog that stays open. `checked`: read
 * since the caller opened (or there is nothing to read), so `standing` is not the one held from before.
 */
export function useMasterJobSplitStanding(masterJobId: string | null | undefined, { watch = false }: { watch?: boolean } = {}) {
  const query = useQuery({
    queryKey: ["invoicing", "split-standing", masterJobId],
    queryFn: () => api.invoicing.invoicingMasterJobSplitStanding(masterJobId!),
    enabled: !!masterJobId,
    staleTime: 0,
    ...(watch ? { refetchInterval: 15_000, refetchOnWindowFocus: "always" as const } : {}),
  });
  return { standing: query.data?.standing, checked: !masterJobId || query.isFetchedAfterMount, isLoading: query.isLoading, isFetching: query.isFetching, isError: query.isError };
}
