"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersResult = interfaces.TruckingManagersResult;

/** How the last 7 days went (Trucking → Managers, under the cards). It moves by the day: read again every 10 minutes, not every minute. */
export function useTruckingManagersResult() {
  const query = useQuery({
    queryKey: truckingKeys.managersResult(),
    queryFn: async () => (await api.trucking.truckingManagersResult()).result,
    refetchInterval: 600_000,
    staleTime: 60_000,
  });
  // A failed read is not "nothing delivered".
  return { result: query.data ?? null, isError: query.isError && !query.data };
}
