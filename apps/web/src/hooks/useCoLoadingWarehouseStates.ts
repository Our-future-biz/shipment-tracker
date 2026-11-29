"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { CO_LOADING_KEY } from "./useCoLoadingServices";

// Where shipments' cargo stands in our own warehouse (Owl Council 2, T14), for a screen that has no
// Co-Loading read to carry it: the re-weigh notice on a job's Costs (ReweighCostsNotice). A sailing's
// Linked shipments take it from the box's own rows instead. Read only. `shown` false: the company does
// not work in Warehouse Concept (and the user is no superadmin), or the warehouse did not answer.
// Under the Co-Loading key, so a shipment write that marks Co-Loading stale marks this too.
export function useCoLoadingWarehouseStates(shipmentIds: string[]) {
  const ids = [...shipmentIds].sort();
  const query = useQuery({
    queryKey: [...CO_LOADING_KEY, "warehouse-states", ids.join(",")],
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
