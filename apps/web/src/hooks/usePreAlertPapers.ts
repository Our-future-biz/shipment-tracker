"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { fileOnce } from "@/lib/fileOnce";
import { useHousesPapersRefresh } from "./useHousePapers";
import { shipmentAttachmentsKey } from "./useShipmentAttachments";

type PreAlertPaper = interfaces.PreAlertPaper;

/** The pages of a paper, or why they could not be had. */
export type PaperFile = { file: interfaces.HblDocument } | { error: string };

/**
 * The files of a pre-alert's invoices and packing lists, by their place in the list. Fetched one after another as soon as
 * the pre-alert is read: the server keeps its pages for half an hour, and they are filed only at the end. Asked again, it
 * fetches only those that failed.
 */
export function usePreAlertPaperFiles(sessionId: string, papers: readonly PreAlertPaper[]) {
  const queryClient = useQueryClient();
  const queryKey = ["pre-alert-papers", sessionId];
  return useQuery({
    queryKey,
    enabled: !!sessionId && papers.length > 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    queryFn: async () => {
      const had = queryClient.getQueryData<PaperFile[]>(queryKey);
      const files: PaperFile[] = [];
      for (const { index } of papers) {
        const before = had?.[index];
        if (before && "file" in before) files.push(before);
        else files.push(await api.extraction.pipelinePaper({ sessionId, index }).then((file) => ({ file }), (err: unknown) => ({ error: apiErrorMessage(err) })));
      }
      return files;
    },
  });
}

/** Files a paper on a shipment, unless the very same file is there already. */
export function useFilePreAlertPaper() {
  const queryClient = useQueryClient();
  const refreshHousesPapers = useHousesPapersRefresh();
  return useMutation({
    mutationFn: ({ shipmentId, documentType, file }: { shipmentId: string; documentType: string; file: interfaces.HblDocument }) =>
      fileOnce(
        { name: file.fileName, size: file.fileSize, documentType, base64: file.fileBase64 },
        {
          list: async () => (await api.shipments.attachmentList(shipmentId)).attachments,
          create: async () =>
            (await api.shipments.attachmentCreate(shipmentId, { fileName: file.fileName, fileSize: file.fileSize, fileType: file.fileType, contentBase64: file.fileBase64, documentType })).attachment,
        },
      ),
    onSettled: (_done, _err, { shipmentId }) => {
      void queryClient.invalidateQueries({ queryKey: shipmentAttachmentsKey(shipmentId) });
      refreshHousesPapers();
    },
  });
}
