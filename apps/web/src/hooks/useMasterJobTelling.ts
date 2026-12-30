"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { BELL_KEY, afterCustomerNotice } from "./useShipmentTracking";
import { masterJobDocumentsKey } from "./useMasterJobDocuments";
import { afterMasterJobWrite } from "./useMasterJobs";
import { invalidateShipmentDerivedViews } from "./useShipments";
import { TRACKING_ATTENTION_KEY } from "./useTrackingAttention";

// A master job's customers to tell, its carrier's new schedule and a carrier's notice read for all of it (Council Outlay
// 17, step 7). None says anything on failure: the window or the card shows why.

/** What reaches the shipments of a master job: their dates, events and notices, wherever they are shown. */
export function afterHousesWrite(queryClient: QueryClient) {
  afterMasterJobWrite(queryClient);
  void queryClient.invalidateQueries({ queryKey: ["shipment-tracking"] });
  void queryClient.invalidateQueries({ queryKey: ["shipment-tasks"] });
  void queryClient.invalidateQueries({ queryKey: TRACKING_ATTENTION_KEY });
  void queryClient.invalidateQueries({ queryKey: BELL_KEY });
  invalidateShipmentDerivedViews(queryClient);
}

/** Under "master-jobs": a new date, a link or a notice recorded anywhere here reads them again. */
export function useMasterJobCustomers(masterJobId: string) {
  return useQuery({ queryKey: ["master-jobs", "customers", masterJobId], queryFn: () => api.shipments.masterJobCustomersToTell(masterJobId), staleTime: 0 });
}

export function useRecordCustomersTold(masterJobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: controllers.MasterJobCustomersRecordRequest) => api.shipments.masterJobCustomersRecord(masterJobId, input),
    // Refused too: somebody else told them meanwhile, and the list then says so.
    onSettled: (_data, _err, { told }) => afterCustomerNotice(queryClient, told.find((t) => t.kind === "rolled")?.kind ?? "", () => afterHousesWrite(queryClient)),
  });
}

/** Saves a new schedule on one master job; the window saves the others on the vessel the same way, each by itself. */
export function useSaveSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ masterJobId, ...request }: controllers.MasterJobScheduleRequest & { masterJobId: string }) => api.shipments.masterJobScheduleSave(masterJobId, request),
    onSettled: () => afterHousesWrite(queryClient),
  });
}

/** The other master jobs on the same vessel that have not left yet. */
export function useMasterJobsOnVessel(masterJobId: string) {
  return useQuery({ queryKey: ["master-jobs", "same-vessel", masterJobId], queryFn: async () => (await api.shipments.masterJobsOnSameVessel(masterJobId)).masterJobs, staleTime: 0 });
}

/** A carrier's notice as read (`extracted`), beside the master job. */
export type MasterJobNotice = interfaces.MasterJobReadingPreview & { extracted: Record<string, string>; warnings: string[] };

/** What a pasted text or a file says about the master job. Nothing is kept yet. */
export async function readMasterJobNotice(masterJobId: string, source: { text: string } | { fileBase64: string; fileName: string }): Promise<MasterJobNotice> {
  const { extracted, warnings } = "text" in source ? await api.extraction.extractText({ text: source.text, destination: "tracking" }) : await api.extraction.extractTracking(source);
  return { ...(await api.shipments.masterJobReadingPreview(masterJobId, { extracted })), extracted, warnings: (warnings ?? []).map((w) => w.text) };
}

/** The same notice beside the master job as it is now, without reading it again (each reading is a paid AI call). */
export const masterJobNoticeAsNow = async (masterJobId: string, notice: MasterJobNotice): Promise<MasterJobNotice> => ({
  ...notice,
  ...(await api.shipments.masterJobReadingPreview(masterJobId, { extracted: notice.extracted })),
});

export function useKeepMasterJobNotice(masterJobId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: controllers.MasterJobReadingKeepRequest) => api.shipments.masterJobReadingKeep(masterJobId, request),
    // Its file goes into the master job's Documents.
    onSettled: () => {
      afterHousesWrite(queryClient);
      void queryClient.invalidateQueries({ queryKey: masterJobDocumentsKey(masterJobId) });
    },
  });
}
