"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";
import { invalidateAfterTruckingWrite, invalidateTruckingApprovals } from "./truckingRefresh";

export type TruckingManagersApprovals = interfaces.TruckingManagersApprovals;
export type TruckingApprovalQueue = interfaces.TruckingApprovalQueue;
export type TruckingApprovalRow = interfaces.TruckingApprovalRow;
export type TruckingApprovalNoteQueue = interfaces.TruckingApprovalNoteQueue;

const PAGE_EVERY_MS = 60_000;
/** The bell is on every page: it asks less often, and a write only leaves its figure stale (truckingKeys.managersApprovalsBell). */
const BELL_EVERY_MS = 5 * 60_000;

/**
 * What waits for a manager in Trucking (Council Outlay 16, step 4): one read for the Approvals tab, its badge and the
 * bell. Managers only: `enabled: false` asks nothing. The bell keeps its own copy, which no write reads again at once;
 * the tab's read, fresh after each write, fills that copy too, so the two never show different figures on the tab.
 */
export function useTruckingApprovals({ enabled = true, bell = false }: { enabled?: boolean; bell?: boolean } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: bell ? truckingKeys.managersApprovalsBell() : truckingKeys.managersApprovals(),
    queryFn: async () => {
      const { approvals } = await api.trucking.truckingManagersApprovals();
      if (!bell) queryClient.setQueryData(truckingKeys.managersApprovalsBell(), approvals);
      return approvals;
    },
    refetchInterval: bell ? BELL_EVERY_MS : PAGE_EVERY_MS,
    staleTime: bell ? BELL_EVERY_MS : 0,
    enabled,
  });
  return {
    approvals: query.data ?? null,
    isLoading: query.isPending,
    // A failed load must not read as "nothing waiting".
    isError: query.isError && !query.data,
  };
}

/** The two answers given on the page itself (D14): any other row opens its record. */
export function useTruckingApprovalAnswers() {
  const queryClient = useQueryClient();
  const onSettled = () => invalidateAfterTruckingWrite(queryClient);
  const approveMargin = useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.trucking.truckingConsignmentApproveMargin(id, { reason }), onSettled });
  const clearNotice = useMutation({ mutationFn: ({ id, key, reason }: { id: string; key: string; reason: string }) => api.trucking.truckingConsignmentClearNotice(id, { key, reason }), onSettled });
  return { approveMargin: approveMargin.mutateAsync, clearNotice: clearNotice.mutateAsync };
}

/** The optional note for the manager, on the consignment (margin) or the trip (goods above cover). */
export function useTruckingApprovalNote(queue: TruckingApprovalNoteQueue, id: string) {
  const queryClient = useQueryClient();
  const queryKey = truckingKeys.approvalNote(queue, id);
  const query = useQuery({ queryKey, queryFn: async () => (await api.trucking.truckingApprovalNoteGet(queue, id)).note });
  const save = useMutation({
    mutationFn: (text: string) => api.trucking.truckingApprovalNoteSave(queue, id, { text }),
    onSuccess: (res) => {
      queryClient.setQueryData(queryKey, res.note);
      return invalidateTruckingApprovals(queryClient);
    },
  });
  return { note: query.data ?? null, hasLoaded: query.data !== undefined, isError: query.isError, save: save.mutateAsync };
}
