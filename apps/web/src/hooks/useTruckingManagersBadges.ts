"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersBadges = interfaces.TruckingManagersBadges;
export type TruckingTabUrgent = interfaces.TruckingTabUrgent;

/** As the two tabs themselves: read again every five minutes, and at once after a write. */
const EVERY_MS = 5 * 60_000;

/**
 * The URGENT figures beside the Money and the Hauliers and prices tabs' names on every tab of Trucking → Managers: two
 * figures from the server, not the two whole tabs kept read on every tab.
 */
export function useTruckingManagersBadges() {
  const query = useQuery({
    queryKey: truckingKeys.managersBadges(),
    queryFn: async () => (await api.trucking.truckingManagersBadges()).badges,
    refetchInterval: EVERY_MS,
    staleTime: 0,
  });
  return {
    badges: query.data ?? null,
    // A failed load must not read as "nothing urgent".
    isError: query.isError && !query.data,
  };
}
