"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";

// Two lists of Warehouse Concept → Managers (Test Council, slice S5). Managers only - the server
// refuses anybody else.
//  - Missing after count (S5-Q5 (c)): the stock lines a finished count did not find that are still
//    on hand and that no later count found.
//  - Gate-out overrides (S5-14): the month's export boxes a manager let out with something missing.

export type MissingAfterCountRow = controllers.MissingAfterCountResponse["rows"][number];
export type GateOutOverrideRow = controllers.GateOutOverridesResponse["rows"][number];

export function useMissingAfterCount(enabled = true) {
  const query = useQuery({
    queryKey: ["warehouse-concept", "missing-after-count"] as const,
    queryFn: () => api.warehouseConcept.warehouseMissingAfterCount(),
    enabled,
    staleTime: 30_000,
  });
  return { rows: query.data?.rows ?? [], isLoading: query.isLoading, isError: query.isError };
}

export function useGateOutOverrides(month: string, enabled = true) {
  const query = useQuery({
    queryKey: ["warehouse-concept", "gate-out-overrides", month] as const,
    queryFn: () => api.warehouseConcept.warehouseGateOutOverrides({ month }),
    enabled,
    staleTime: 30_000,
  });
  return { rows: query.data?.rows ?? [], isLoading: query.isLoading, isError: query.isError };
}
