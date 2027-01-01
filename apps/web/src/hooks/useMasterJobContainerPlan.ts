"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { writeOrLookAgain } from "@/lib/masterJobLink";
import { afterMasterJobWrite } from "./useMasterJobs";
import { afterHousesWrite } from "./useMasterJobTelling";

export type MasterJobContainerPlan = interfaces.MasterJobContainerPlan;
export type PlannedContainer = interfaces.PlannedContainer;

/** Under "master-jobs": a number corrected in Container Details or a shipment taken off reads it again. */
const planKey = (masterJobId: string) => ["master-jobs", "container-plan", masterJobId] as const;

export function useMasterJobContainerPlan(masterJobId: string) {
  return useQuery({ queryKey: planKey(masterJobId), queryFn: () => api.shipments.masterJobContainerPlan(masterJobId), staleTime: 0, refetchOnWindowFocus: true });
}

const typedOf = (rows: readonly interfaces.PlannedContainerInput[]) =>
  JSON.stringify(rows.map((r) => [r.type, [...r.shipmentIds].sort(), r.emptyPickup, r.loadingDay, r.gateIn, r.tareKg, r.vgmKg]));

/** Saves the whole plan, held to the one the page started from. Says nothing on failure: the card does. */
export function useSaveContainerPlan(masterJobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rows, expected }: { rows: interfaces.PlannedContainerInput[]; expected: PlannedContainer[] }) =>
      writeOrLookAgain(
        () => api.shipments.masterJobContainerPlanSave(masterJobId, { rows, expected }),
        () => api.shipments.masterJobContainerPlan(masterJobId),
        (now) => typedOf(now.rows) === typedOf(rows),
      ),
    onSuccess: (now) => queryClient.setQueryData(planKey(masterJobId), now),
    onSettled: () => afterMasterJobWrite(queryClient),
  });
}

/** Gives a planned container its number: it is then one of the master job's containers, on its shipments too. */
export function useGiveContainerNumber(masterJobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, containerNumber, sealNumber }: { rowId: string; containerNumber: string; sealNumber: string }) =>
      api.shipments.masterJobPlannedContainerNumber(masterJobId, rowId, { containerNumber, sealNumber }),
    onSuccess: ({ notWritten: _, ...now }) => queryClient.setQueryData<MasterJobContainerPlan>(planKey(masterJobId), now),
    onSettled: () => afterHousesWrite(queryClient),
  });
}
