"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, services } from "@/lib/api/client";
import { WAREHOUSE_MODE_KEY } from "./useWarehouseMode";
import { chargesToBillKeys, warehouseSwitchKey } from "./warehouseKeys";

export type WarehouseSwitch = services.WarehouseSwitchItem;

/**
 * The company's switch-over (Owl Council 2, M6): which warehouse it works in, from which day, and the
 * history of its changes. A superadmin changes it, for the company they work as.
 */
export function useWarehouseSwitch() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: warehouseSwitchKey, queryFn: () => api.warehouseConcept.warehouseSwitchGet() });
  const save = useMutation({
    mutationFn: (req: controllers.WarehouseSwitchSetRequest) => api.warehouseConcept.warehouseSwitchSet(req),
    onSuccess: (res) => {
      queryClient.setQueryData(warehouseSwitchKey, res);
      // Who sees the module follows the switch (menu, gate, bell), and so does whether a job's warehouse
      // charges may be added to its Selling (the card's `switched`).
      void queryClient.invalidateQueries({ queryKey: WAREHOUSE_MODE_KEY });
      void queryClient.invalidateQueries({ queryKey: chargesToBillKeys.all });
    },
  });
  return {
    current: query.data?.switch,
    isLoading: query.isLoading,
    /** No answer at all: the read failed and none is kept. */
    isError: query.isError && query.data === undefined,
    retry: () => void query.refetch(),
    save,
  };
}
