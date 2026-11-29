"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { canSeeConcepts, canSeeWarehouseConcept } from "@/lib/concepts";

export const WAREHOUSE_MODE_KEY = ["warehouse-mode"] as const;

/**
 * Which warehouse the signed-in user's company works in (the switch-over, Owl Council 2, M6): the
 * live Warehouse, or Warehouse Concept from its cut-over day. Asked once and kept a while. `switched`
 * is false while it loads or when it can't be read; `unknown` tells a failed read with no answer kept
 * apart from "not switched", so the module's gate and the menu say "could not be read" instead of
 * closing the module (review of system-26).
 */
export function useWarehouseMode() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: WAREHOUSE_MODE_KEY,
    queryFn: () => api.warehouse.warehouseMode(),
    enabled: !!user,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    // A switch change reaches an open screen when it is looked at again, not only after minutes (Test Council X-08).
    refetchOnWindowFocus: true,
  });
  // While a read fails the last answer stands (Test Council S4-11: the server now answers an error,
  // not "live", when it can't read the switch) - `data` is kept through a failed refetch.
  return {
    mode: query.data?.mode ?? "live",
    cutoverDay: query.data?.cutoverDay ?? "",
    switched: query.data?.switched ?? false,
    isLoading: query.isLoading,
    /** No answer at all: the read failed and none is kept. Not "live" - nothing is known (review of fix step 4). */
    unknown: query.isError && query.data === undefined,
    retry: () => void query.refetch(),
  };
}

/** Whether the signed-in user sees Warehouse Concept: a superadmin, or anybody of a switched company. */
export function useCanSeeWarehouseConcept(): { allowed: boolean; isLoading: boolean; unknown: boolean; retry: () => void } {
  const { user } = useAuth();
  const mode = useWarehouseMode();
  // A superadmin needs no answer; anybody else waits for the company's switch.
  if (canSeeConcepts(user)) return { allowed: true, isLoading: false, unknown: false, retry: mode.retry };
  return { allowed: canSeeWarehouseConcept(user, mode.switched), isLoading: !!user && mode.isLoading, unknown: !!user && mode.unknown, retry: mode.retry };
}
