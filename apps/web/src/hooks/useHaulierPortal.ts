"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { portalApi, type PortalPodBody, type PortalRespondBody } from "@/app/haulier/_lib/portalClient";
import type { PortalOrder, PortalStampKind } from "@/app/haulier/_lib/portal";
import { truckingKeys } from "./truckingKeys";

// The haulier portal's data (/haulier/portal), read with the portal session only (portalClient).
// A missing or ended session already sends the browser to the portal login, so nothing is retried.

export function usePortalMe() {
  const query = useQuery({ queryKey: truckingKeys.portalMe(), queryFn: portalApi.me, retry: false, staleTime: 60_000 });
  return { me: query.data?.me ?? null, isLoading: query.isLoading, error: query.error };
}

/** The order's transport order as a PDF file (read on click; the portal session only). */
export const fetchPortalTransportOrderPdf = async (orderId: string) => (await portalApi.transportOrderPdf(orderId)).file;

export function usePortalOrders(view: "open" | "done") {
  const query = useQuery({ queryKey: truckingKeys.portalOrders(view), queryFn: () => portalApi.orders(view), retry: false });
  return { orders: query.data?.orders ?? [], isLoading: query.isLoading, error: query.error, reload: query.refetch, isFetching: query.isFetching };
}

/** One order and what the haulier does on it; every change answers with the order as stored now. */
export function usePortalOrder(id: string) {
  const queryClient = useQueryClient();
  const key = truckingKeys.portalOrder(id);
  const query = useQuery({ queryKey: key, queryFn: () => portalApi.order(id), enabled: !!id, retry: false });

  const onChanged = (res: { order: PortalOrder }) => {
    queryClient.setQueryData(key, res);
    return queryClient.invalidateQueries({ queryKey: [...truckingKeys.portal(), "orders"] });
  };

  // Test Council X-02: the request types are the API's own, so the plate, the driver and "conditions
  // accepted" of a Confirm, and "clean / with remarks" of a POD, are part of what these calls carry.
  const respond = useMutation({ mutationFn: (req: PortalRespondBody) => portalApi.respond(id, req), onSuccess: onChanged });
  const stamp = useMutation({ mutationFn: (kind: PortalStampKind) => portalApi.stamp(id, { kind, at: null }), onSuccess: onChanged });
  const delivered = useMutation({
    mutationFn: ({ consignmentId, ...req }: { consignmentId: string; at: string | null; receiverName: string }) => portalApi.delivered(id, consignmentId, req),
    onSuccess: onChanged,
  });
  const pod = useMutation({
    mutationFn: ({ consignmentId, ...req }: { consignmentId: string } & PortalPodBody) => portalApi.pod(id, consignmentId, req),
    onSuccess: onChanged,
  });

  return {
    order: query.data?.order ?? null,
    isLoading: query.isLoading,
    error: query.error,
    reload: query.refetch,
    isFetching: query.isFetching,
    loadedAt: query.dataUpdatedAt,
    respond: respond.mutateAsync,
    isResponding: respond.isPending,
    stamp: stamp.mutateAsync,
    stampingKind: stamp.isPending ? stamp.variables : null,
    markDelivered: delivered.mutateAsync,
    isMarkingDelivered: delivered.isPending,
    uploadPod: pod.mutateAsync,
    isUploading: pod.isPending,
  };
}
