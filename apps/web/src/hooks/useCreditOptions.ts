"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { creditNoteRequestKeys, creditOptionsKeys } from "./billingApprovalKeys";

export type CreditOptions = interfaces.CreditOptionsItem;
export type CreditableLine = interfaces.CreditableLineItem;
export type CreditNoteRequest = interfaces.CreditNoteRequestItem;

/** The credit dialog: what is left of each line of the invoice, and a partial credit note already waiting. */
export function useCreditOptions(invoiceId: string | null) {
  return useQuery({
    queryKey: creditOptionsKeys.of(invoiceId ?? ""),
    queryFn: async () => (await api.invoicing.invoiceCreditOptions(invoiceId!)).options,
    enabled: !!invoiceId,
  });
}

/** A shipment's partial credit note requests, newest first (its invoices show the one waiting). */
export function useShipmentCreditRequests(shipmentId: string) {
  return useQuery({
    queryKey: creditNoteRequestKeys.ofShipment(shipmentId),
    queryFn: async () => (await api.invoicing.invoicingCreditNoteRequestsOfShipment(shipmentId)).requests,
  });
}

/** Asking for a partial credit note, and taking one back. */
export function useCreditRequestMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: creditOptionsKeys.all });
    void queryClient.invalidateQueries({ queryKey: creditNoteRequestKeys.all });
  };
  const ask = useMutation({
    mutationFn: ({ invoiceId, lines, reason }: { invoiceId: string; lines: { lineId: string; amount: string }[]; reason: string }) =>
      api.invoicing.invoicePartialCreditAsk(invoiceId, { lines, reason }),
    // Refused too: a request answered or a document issued meanwhile is then what the screen has to show.
    onSettled: refresh,
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.invoicing.creditNoteRequestWithdraw(id),
    // Refused too: a request answered or a document issued meanwhile is then what the screen has to show.
    onSettled: refresh,
  });
  return { ask: ask.mutateAsync, isAsking: ask.isPending, withdraw: withdraw.mutateAsync, isWithdrawing: withdraw.isPending };
}
