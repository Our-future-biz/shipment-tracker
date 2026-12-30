"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { afterHousesWrite } from "./useMasterJobTelling";

export type MasterJobFiling = interfaces.MasterJobFiling;

/** Under "master-jobs": a new deadline, a new vessel or a linked shipment reads them again. */
const filingsKey = (masterJobId: string) => ["master-jobs", "filings", masterJobId] as const;

export function useMasterJobFilings(masterJobId: string) {
  return useQuery({ queryKey: filingsKey(masterJobId), queryFn: () => api.shipments.masterJobFilings(masterJobId), staleTime: 0 });
}

/** Marks a filing as sent, or takes the mark shown back. Says nothing on failure: the card does. */
export function useMarkMasterJobFiling(masterJobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ filing, markId }: { filing: MasterJobFiling["filing"]; markId?: string }) =>
      markId ? api.shipments.masterJobFilingTakeBack(masterJobId, filing, markId) : api.shipments.masterJobFilingSent(masterJobId, filing),
    onSuccess: (now) => queryClient.setQueryData(filingsKey(masterJobId), now),
    // Refused too: what a colleague did is then shown. The shipments' checklists and alerts follow it.
    onSettled: () => afterHousesWrite(queryClient),
  });
}

/** What the papers for the carrier are made from, read anew each time the window opens. */
export function useCarrierPapers(masterJobId: string) {
  return useQuery({ queryKey: ["master-jobs", "carrier-papers", masterJobId], queryFn: () => api.shipments.masterJobCarrierPapers(masterJobId), staleTime: 0, gcTime: 0 });
}
