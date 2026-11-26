"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

// Where each linked shipment's cargo stands in our own warehouse (Owl Council 2, T14). Read only.
// `shown` false: the company does not work in Warehouse Concept (and the user is no superadmin), or
// the warehouse did not answer - the column is then left out.
export function useCoLoadingWarehouseStates(shipmentIds: string[]) {
  const ids = [...shipmentIds].sort();
  const query = useQuery({
    queryKey: ["co-loading", "warehouse-states", ids.join(",")],
    queryFn: () => api.shipments.coLoadingWarehouseStates({ shipmentIds: ids }),
    enabled: ids.length > 0,
    staleTime: 30_000,
  });
  return {
    shown: query.data?.shown ?? false,
    byShipment: new Map((query.data?.states ?? []).map((s) => [s.shipmentId, s])),
    /** The warehouse's tolerance on weight and volume, in percent. */
    tolerancePct: query.data?.tolerancePct ?? 5,
  };
}
