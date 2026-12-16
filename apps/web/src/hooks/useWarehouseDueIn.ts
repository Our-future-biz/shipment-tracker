"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { warehouseDueInKey } from "./warehouseKeys";

/** The jobs due at the warehouse (less than 7 days to ETA Warehouse, or passed) that are not positions yet. */
export const useWarehouseDueIn = () =>
  useQuery({
    queryKey: warehouseDueInKey,
    queryFn: () => api.warehouseConcept.warehouseDueIn(),
  });
