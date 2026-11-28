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
    mutationFn: (req: { movementId: string; key: string; unitPriceCzk?: number; allDays?: boolean }) => api.warehouseConcept.warehouseChargeAccept(id, req),
    onSuccess: (res) => {
      queryClient.setQueryData(chargesToBillKey(id), { positions: res.positions, invoicingRead: res.invoicingRead, switched: res.switched, selling: res.selling });
      // The job's Costs Breakdown shows the new selling line.
      queryClient.invalidateQueries({ queryKey: invoicingKey(id) });
    },
  });
  // Sets a proposal aside as billed already or not chargeable, or proposes it again (Test Council S4-05).
  const dismiss = useMutation({
    mutationFn: (req: { movementId: string; key: string; how?: string; reason?: string; again?: boolean }) => api.warehouseConcept.warehouseChargeDismiss(id, req),
    onSuccess: (res) => queryClient.setQueryData(chargesToBillKey(id), res),
  });
  return {
    positions: query.data?.positions ?? [],
    invoicingRead: query.data?.invoicingRead ?? true,
    /** The company works in Warehouse Concept now; until then the card is read-only (Test Council S4-16). */
    switched: query.data?.switched ?? false,
    /** The job's selling lines, for the release gates' "invoiced" tick. */
    selling: query.data?.selling ?? [],
    dismiss: dismiss.mutateAsync,
    dismissingKey: dismiss.isPending ? `${dismiss.variables?.movementId}:${dismiss.variables?.key}` : null,
    isLoading: query.isLoading,
    isError: query.isError,
    accept: accept.mutateAsync,
    acceptingKey: accept.isPending ? `${accept.variables?.movementId}:${accept.variables?.key}` : null,
  };
}

/**
 * Whether a proposal is still for somebody to decide (the server's chargeToAdd): not on the job's
 * Selling, not set aside, and nothing of its charge code on the job already (Test Council S4-05).
 */
export const chargeToAdd = (c: Pick<ChargeToBill, "accepted" | "dismissed" | "sameCode">): boolean => !c.accepted && !c.dismissed && (c.sameCode ?? []).length === 0;

/** How many proposed charges are still to accept. */
export const toAcceptCount = (positions: readonly PositionCharges[]): number => positions.reduce((n, p) => n + p.charges.filter(chargeToAdd).length, 0);

/** The card's summary beside its title. */
export function chargesSummary(positions: readonly PositionCharges[], switched: boolean): string {
  if (!switched) return "read-only until the warehouse works in Warehouse Concept";
  const open = toAcceptCount(positions);
  if (open > 0) return `${open} to add`;
  const all = positions.flatMap((p) => p.charges);
  return all.every((c) => c.accepted) ? "all on the job’s Selling" : "nothing left to add";
}
