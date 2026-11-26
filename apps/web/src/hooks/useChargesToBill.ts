"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";
import { invoicingKey } from "@/hooks/useInvoicing";

// "Charges to bill" of a job (Owl Council 2, F5): what the warehouse did that may be charged, as
// proposed selling lines Operations accept. Read from Warehouse Concept, so only who may open it
// (a superadmin, or a company switched to it) asks - the caller says so with `enabled`.

export type ChargeToBill = controllers.ChargeToBill;
export type PositionCharges = controllers.PositionCharges;

export const chargesToBillKey = (shipmentId: string) => ["warehouse-concept", "charges-to-bill", shipmentId] as const;

export function useChargesToBill(shipmentId: string | null | undefined, enabled = true) {
  const queryClient = useQueryClient();
  const id = shipmentId ?? "";
  const query = useQuery({
    queryKey: chargesToBillKey(id),
    queryFn: () => api.warehouseConcept.warehouseChargesToBill(id),
    enabled: enabled && !!id,
    staleTime: 30_000,
  });
  const accept = useMutation({
    mutationFn: (req: { movementId: string; key: string; unitPriceCzk?: number }) => api.warehouseConcept.warehouseChargeAccept(id, req),
    onSuccess: (res) => {
      queryClient.setQueryData(chargesToBillKey(id), { positions: res.positions, invoicingRead: res.invoicingRead });
      // The job's Costs Breakdown shows the new selling line.
      queryClient.invalidateQueries({ queryKey: invoicingKey(id) });
    },
  });
  return {
    positions: query.data?.positions ?? [],
    invoicingRead: query.data?.invoicingRead ?? true,
    isLoading: query.isLoading,
    isError: query.isError,
    accept: accept.mutateAsync,
    acceptingKey: accept.isPending ? `${accept.variables?.movementId}:${accept.variables?.key}` : null,
  };
}

/** How many proposed charges are still to accept. */
export const toAcceptCount = (positions: readonly PositionCharges[]): number => positions.reduce((n, p) => n + p.charges.filter((c) => !c.accepted).length, 0);
