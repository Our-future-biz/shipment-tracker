"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { warehouseTaskKeys } from "./warehouseKeys";

/** Warehouse keeps its truck references (TCZ…) in the positions table; they are not positions. */
export const TRUCK_TYPE = "Truck";

/** The job's live warehouse position among those listed for it, or null: a truck reference is none. */
export function livePositionOf<T extends { type: string }>(tasks: T[] | undefined): T | null {
  return tasks?.find((t) => t.type !== TRUCK_TYPE) ?? null;
}

/**
 * Whether a job is in the warehouse: its live position (its pick-up and PIN are then set up), or null.
 * Positions read once decide, also while a later refetch fails. `isError` only while none were read.
 */
export function useJobPosition(shipmentId: string) {
  const query = useQuery({
    queryKey: warehouseTaskKeys.byShipment(shipmentId),
    queryFn: () => api.warehouse.warehouseList({ shipmentId }),
    enabled: !!shipmentId,
  });
  return {
    position: livePositionOf(query.data?.tasks),
    isLoading: query.isLoading,
    isError: query.isError && !query.data,
    error: query.error,
    reread: query.refetch,
  };
}
