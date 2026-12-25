"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Whether the costs of a shipment's master job are split to its shipments, read afresh each time it is asked: anyone may
 * have changed them since. Under the invoicing key, so what a master job's Costs Breakdown writes marks it out of date.
 */
export function useMasterJobSplitStanding(masterJobId: string | null | undefined) {
  const query = useQuery({
    queryKey: ["invoicing", "split-standing", masterJobId],
    queryFn: () => api.invoicing.invoicingMasterJobSplitStanding(masterJobId!),
    enabled: !!masterJobId,
    staleTime: 0,
  });
  return { standing: query.data?.standing, isLoading: query.isLoading, isFetching: query.isFetching, isError: query.isError };
}
