"use client";

import { useCallback, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { deleteMessageQuestion, type DocumentSurroundings } from "@/lib/documentQuestions";
import { documentRequestsQuery } from "@/hooks/useDocumentChangeRequests";
import { shipmentAttachmentsKey, type AttachmentItem } from "@/hooks/useShipmentAttachments";
import { shipmentDetailKey } from "@/hooks/useShipment";

/** A read that takes longer (or waits for the network) no longer holds the question up: what the page has is used. */
const READ_MS = 5_000;

/** The read's answer; undefined when it fails or takes longer than `ms`. */
export function inTime<T>(read: Promise<T>, ms = READ_MS): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    read.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/** The shipment, its documents and the requests to change them as they are now, or as the page had them when a read fails. */
async function readSurroundings(queryClient: QueryClient, shipmentId: string) {
  const shipmentQuery = { queryKey: shipmentDetailKey(shipmentId), queryFn: () => api.shipments.shipmentGet(shipmentId) };
  const documentsQuery = { queryKey: shipmentAttachmentsKey(shipmentId), queryFn: () => api.shipments.attachmentList(shipmentId) };
  const requestsQuery = documentRequestsQuery(shipmentId);
  const [shipmentRead, documentsRead, requestsRead] = await Promise.all([
    inTime(queryClient.fetchQuery({ ...shipmentQuery, staleTime: 0 })),
    inTime(queryClient.fetchQuery({ ...documentsQuery, staleTime: 0 })),
    inTime(queryClient.fetchQuery({ ...requestsQuery, staleTime: 0 })),
  ]);
  const shipment = queryClient.getQueryData<Awaited<ReturnType<typeof shipmentQuery.queryFn>>>(shipmentQuery.queryKey)?.shipment;
  const documents = queryClient.getQueryData<Awaited<ReturnType<typeof documentsQuery.queryFn>>>(documentsQuery.queryKey)?.attachments;
  const requests = queryClient.getQueryData<Awaited<ReturnType<typeof requestsQuery.queryFn>>>(requestsQuery.queryKey) ?? [];
  return {
    // Without the documents nobody can say how the status moves.
    customsStatus: documents && shipment?.customsStatus,
    documents,
    waiting: requests.filter((r) => r.status === "pending"),
    // The question says what it could not check; the manager may go on all the same.
    unread: { shipment: !shipmentRead, documents: !documentsRead, requests: !requestsRead },
  };
}

/** Before a chat message is deleted with the files sent with it: what goes with them. */
export async function messageFilesQuestion(queryClient: QueryClient, shipmentId: string, sent: readonly { id: string; fileName: string }[]): Promise<string> {
  const { customsStatus, documents, waiting, unread } = await readSurroundings(queryClient, shipmentId);
  // One no longer among the documents is gone already; with the documents not read, the message says which files they are.
  const files = documents ? documents.filter((d) => sent.some((f) => f.id === d.id)) : sent.map(({ id, fileName }) => ({ id, fileName, documentType: "", customsStatus: "" }));
  return deleteMessageQuestion(files, {
    customsStatus,
    documents: documents ?? [],
    unread,
    waitingFor: files.filter((f) => waiting.some((r) => r.attachmentId === f.id)).map((f) => f.fileName),
  });
}

interface Asked {
  document: AttachmentItem;
  /** Undefined while it is being read. */
  around?: DocumentSurroundings;
}

/**
 * Asking before a verdict is taken back or a document deleted (lib/documentQuestions): the shipment, its documents and
 * the requests to change them are read as the question opens, as a colleague may have released the shipment, judged a
 * document or asked about it since the page was read. The page behind gets the same answers.
 */
export function useDocumentQuestion(shipmentId: string) {
  const queryClient = useQueryClient();
  const [asked, setAsked] = useState<Asked | null>(null);

  const ask = useCallback(
    async (document: AttachmentItem) => {
      const opened: Asked = { document };
      setAsked(opened);
      const { customsStatus, documents, waiting, unread } = await readSurroundings(queryClient, shipmentId);
      const request = waiting.find((r) => r.attachmentId === document.id);
      const around: DocumentSurroundings = {
        customsStatus,
        documents: documents ?? [],
        waitingRequestBy: request ? request.requestedByName || "a colleague" : undefined,
        unread,
      };
      // Not when it was closed, or asked about another document, meanwhile.
      setAsked((now) => (now === opened ? { document: documents?.find((d) => d.id === document.id) ?? document, around } : now));
    },
    [queryClient, shipmentId],
  );
  const close = useCallback(() => setAsked(null), []);

  return { asked, ask, close, reading: !!asked && !asked.around };
}
