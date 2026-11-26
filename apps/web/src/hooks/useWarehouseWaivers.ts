"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";

// The month's waiver list (Owl Council 2, F6): every "Storage settled" or "Charges" line a manager
// waived. Managers only - the server refuses anybody else.

export type WaiverList = controllers.WarehouseWaiversResponse;
export type WaiverRow = WaiverList["rows"][number];

export const waiversKey = (month: string) => ["warehouse-concept", "waivers", month] as const;

export function useWarehouseWaivers(month: string, enabled = true) {
  const query = useQuery({
    queryKey: waiversKey(month),
    queryFn: () => api.warehouseConcept.warehouseWaivers({ month }),
    enabled,
    staleTime: 30_000,
  });
  return { list: query.data ?? null, isLoading: query.isLoading, isError: query.isError };
}
