"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import type { PreviewSource } from "@/hooks/useFilePreview";

export type MasterJobHousePaper = interfaces.MasterJobHousePaper;
export type MasterJobHousePapers = interfaces.MasterJobHousePapers;

/** Which papers each shipment on a master job has, read anew each time the grid is opened. Under "master-jobs": linking a shipment reads it again. */
export function useMasterJobHousePapers(masterJobId: string, enabled: boolean) {
  return useQuery({ queryKey: ["master-jobs", "house-papers", masterJobId], queryFn: () => api.shipments.masterJobHousePapers(masterJobId), enabled, staleTime: 0 });
}

/** The files' links last an hour (hooks/useShipmentAttachments). */
const LINK_REFRESH_MS = 30 * 60 * 1000;

/** The booking and the Master B/L filed on the master job this shipment is on. */
export function useShipmentMasterJobPapers(shipmentId: string, masterJobId: string | null) {
  const queryClient = useQueryClient();
  const options = { queryKey: ["shipment-master-job-papers", shipmentId, masterJobId], queryFn: () => api.shipments.shipmentMasterJobPapers(shipmentId), staleTime: 0 };
  const query = useQuery({ ...options, enabled: !!masterJobId, refetchInterval: LINK_REFRESH_MS });
  const previewSource = (file: interfaces.MasterJobDocumentItem) =>
    ({
      fileName: file.fileName,
      contentUrl: file.contentUrl,
      fileType: file.fileType,
      refreshUrl: async () => (await queryClient.fetchQuery(options)).documents.find((d) => d.id === file.id)?.contentUrl ?? null,
    }) satisfies PreviewSource;
  return { ...query, previewSource };
}

/** After a file was added to a master job or deleted from it: its shipments show its booking and Master B/L, and count the booking as theirs. */
export function useHousesPapersRefresh() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["shipment-master-job-papers"] });
    void queryClient.invalidateQueries({ queryKey: ["shipments"] });
  }, [queryClient]);
}
