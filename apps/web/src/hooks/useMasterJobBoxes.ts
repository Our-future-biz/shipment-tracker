"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { DETENTION_CODE, detentionLineText } from "@/lib/freeTime";
import { answerLost, writeOrLookAgain } from "@/lib/masterJobLink";
import { useMessages } from "@/lib/toast";
import { uuid } from "@/lib/uuid";
import { masterJobCostsKey, refreshAfterMasterJobCosts } from "./useProcessMasterJobSplit";
import { MASTER_JOB_COSTS_WRITE_KEY, afterMasterJobWrite } from "./useMasterJobs";
import { invalidateShipmentDerivedViews } from "./useShipments";
import { TRACKING_ATTENTION_KEY } from "./useTrackingAttention";

export type MasterJobTrackedBoxes = interfaces.MasterJobTrackedBoxes;
export type MasterJobTrackedBox = interfaces.MasterJobTrackedBox;
export type MasterJobBoxMilestone = interfaces.MasterJobBoxMilestone;
export type MasterJobWarehouseBox = interfaces.MasterJobWarehouseBox;

/** Under "master-jobs": linking a shipment, or a change of the containers, reads them again. */
const boxesKey = (masterJobId: string) => ["master-jobs", "boxes", masterJobId] as const;

/** A master job's containers with their milestones, free time and what the warehouse knows; read anew on each opening of the tab. */
export function useMasterJobBoxes(masterJobId: string) {
  return useQuery({ queryKey: boxesKey(masterJobId), queryFn: () => api.shipments.masterJobBoxes(masterJobId), staleTime: 0 });
}

/** Records on the containers, and so on every shipment in them. Says nothing on failure: the window stays open and shows why. */
export function useMasterJobBoxActions(masterJobId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (now: MasterJobTrackedBoxes) => queryClient.setQueryData(boxesKey(masterJobId), now);
  // Refused too: what a colleague changed is then shown. The shipments' own events, ticks and clocks were written.
  const onSettled = () => {
    void afterMasterJobWrite(queryClient);
    void queryClient.invalidateQueries({ queryKey: ["shipment-tracking"] });
    void queryClient.invalidateQueries({ queryKey: TRACKING_ATTENTION_KEY });
    invalidateShipmentDerivedViews(queryClient);
  };
  return {
    setMilestone: useMutation({ mutationFn: (input: controllers.MasterJobBoxMilestoneRequest) => api.shipments.masterJobBoxMilestoneSet(masterJobId, input), onSuccess, onSettled }),
    setFreeTime: useMutation({ mutationFn: (input: controllers.MasterJobBoxFreeTimeRequest) => api.shipments.masterJobBoxFreeTimeSet(masterJobId, input), onSuccess, onSettled }),
  };
}

/** A master job's cost lines, read only while `enabled`: whether a container's detention is among them. */
export function useMasterJobCostLines(masterJobId: string, enabled: boolean) {
  return useQuery({ queryKey: masterJobCostsKey(masterJobId), queryFn: () => api.invoicing.invoicingMasterJobCosts(masterJobId), enabled });
}

/** Brings a container's detention line to the days counted by now. Held to the days and words it had: a colleague's are not written over. */
export function useUpdateMasterJobDetention(masterJobId: string) {
  const queryClient = useQueryClient();
  const message = useMessages();
  const costsKey = masterJobCostsKey(masterJobId);
  return useMutation({
    mutationKey: [...MASTER_JOB_COSTS_WRITE_KEY, masterJobId],
    scope: { id: `master-job-costs:${masterJobId}` },
    mutationFn: ({ line, box: { containerNumber, clock } }: { line: interfaces.MasterJobCostItem; box: Pick<MasterJobTrackedBox, "containerNumber" | "clock"> }) => {
      const now = { realQty: String(clock.chargeableDays), description: detentionLineText(containerNumber, clock.chargeableDays, clock.lastFreeDay) };
      return writeOrLookAgain(
        () => api.invoicing.invoicingMasterJobCostUpdate(masterJobId, line.id, { ...now, was: { realQty: line.realQty ?? "", description: line.description ?? "" } }),
        () => api.invoicing.invoicingMasterJobCosts(masterJobId),
        (view) => view.lines.some((l) => l.id === line.id && l.description === now.description && Number(l.realQty) === clock.chargeableDays),
      );
    },
    onSuccess: (view) => {
      queryClient.setQueryData(costsKey, view);
      refreshAfterMasterJobCosts(queryClient);
    },
    onError: (err) => {
      message.error(`Could not update the detention: ${apiErrorMessage(err)}`);
      void queryClient.invalidateQueries({ queryKey: costsKey });
    },
  });
}

// The ids of the lines whose adding was not answered, by master job and container: sent again with it, a line is added once.
const unanswered = new Map<string, string>();

/** Adds the detention of a container to the master job's costs: the days, no price. A person fills in the rest and splits it. */
export function useAddMasterJobDetention(masterJobId: string) {
  const queryClient = useQueryClient();
  const message = useMessages();
  const costsKey = masterJobCostsKey(masterJobId);
  return useMutation({
    mutationKey: [...MASTER_JOB_COSTS_WRITE_KEY, masterJobId],
    // With the Costs Breakdown's own saves, one after another.
    scope: { id: `master-job-costs:${masterJobId}` },
    mutationFn: async ({ containerNumber, clock }: Pick<MasterJobTrackedBox, "containerNumber" | "clock">) => {
      const key = `${masterJobId} ${containerNumber}`;
      const lineId = unanswered.get(key) ?? uuid();
      unanswered.set(key, lineId);
      const view = await writeOrLookAgain(
        () =>
          api.invoicing.invoicingMasterJobCostAdd(masterJobId, {
            lineId,
            category: DETENTION_CODE,
            description: detentionLineText(containerNumber, clock.chargeableDays, clock.lastFreeDay),
            realQty: String(clock.chargeableDays),
            splitMethod: "wm",
            containerNumber,
          }),
        () => api.invoicing.invoicingMasterJobCosts(masterJobId),
        (now) => now.lines.some((l) => l.id === lineId),
      );
      unanswered.delete(key);
      return view;
    },
    onSuccess: (view) => {
      queryClient.setQueryData(costsKey, view);
      refreshAfterMasterJobCosts(queryClient);
    },
    onError: (err) => {
      message.error(
        answerLost(err)
          ? `It is not known whether the detention was added: ${apiErrorMessage(err)}. Check the Costs Breakdown before you add it again`
          : `Could not add the detention: ${apiErrorMessage(err)}`,
      );
      void queryClient.invalidateQueries({ queryKey: costsKey });
    },
  });
}
