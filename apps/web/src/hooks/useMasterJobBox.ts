"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { gateKeys, masterJobBoxKey, warehouseRecordKeys } from "./warehouseKeys";

export type MasterJobBox = interfaces.MasterJobBoxItem;

/**
 * "Container from a master job" (Owl Council 2, L7 / W9): a Master Job's container lines looked up by
 * its MCZ number, and a warehouse container made from one of them.
 */
export function useMasterJobBox() {
  const queryClient = useQueryClient();
  // Read when asked ("Find"), never from the cache: the master job's lines change on its own page.
  const find = useCallback(
    async (mcz: string): Promise<MasterJobBox> =>
      (await queryClient.fetchQuery({ queryKey: masterJobBoxKey(mcz), queryFn: () => api.warehouse.warehouseMasterJobBox({ mcz }), staleTime: 0 })).masterJob,
    [queryClient],
  );
  const make = useMutation({
    mutationFn: (req: { mczNumber: string; containerNumber: string; direction?: string }) => api.warehouse.warehouseContainerFromMasterJob(req),
    onSuccess: (_res, req) =>
      Promise.all([
        // As any new container (useWarehouseContainers): the lists, the report summary, and the positions,
        // which show their containers.
        queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("containers") }),
        queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.reportSummary() }),
        queryClient.invalidateQueries({ queryKey: gateKeys.all }),
        // The line is in the warehouse now.
        queryClient.invalidateQueries({ queryKey: masterJobBoxKey(req.mczNumber) }),
      ]),
  });
  return { find, make: make.mutateAsync };
}
