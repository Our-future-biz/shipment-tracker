"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useMessages } from "@/lib/toast";
import { isUuid } from "@/lib/uuid";
import { AGENT_WORK_KEY, CO_LOADING_KEY, refreshFailed } from "./useCoLoadingServices";
import type { PreviewSource } from "./useFilePreview";
import { masterJobDocumentsKey } from "./useMasterJobDocuments";
import { shipmentAttachmentsKey } from "./useShipmentAttachments";

export type AgentFile = interfaces.AgentFile;
export type AgentFileKind = interfaces.AgentFileKind;
export type AgentFileToCheck = interfaces.AgentFileToCheck;
export type AgentShownFile = interfaces.AgentShownFile;
export type ServiceShownFile = interfaces.ServiceAgentFiles["shown"][number];

/** The links in the lists last an hour, and the portal's pages stay open: read again as the rest of the portal. */
const REFRESH_MS = 60_000;
const VISIBILITY_KEY = "agent-visibility";

type Linked = { id: string; fileName: string; fileType: string; contentUrl: string };
/** A file as the app's preview opens it; an expired link is renewed by reading the list again. */
const previewWith =
  (again: () => Promise<readonly Linked[]>) =>
  (file: Linked): PreviewSource => ({ fileName: file.fileName, contentUrl: file.contentUrl, fileType: file.fileType, refreshUrl: async () => (await again()).find((f) => f.id === file.id)?.contentUrl });

/** The papers between us and an agent (`agent`: whose, for our own people). */
export function useAgentFiles(agent?: string) {
  const query = useQuery({ queryKey: [...CO_LOADING_KEY, "agent", agent ?? "own", "files"], queryFn: () => api.shipments.coLoadingAgentFiles({ agent }), staleTime: 0, refetchInterval: REFRESH_MS, refetchOnWindowFocus: true });
  const previewSource = previewWith(async () => {
    const { data } = await query.refetch();
    return data ? [...data.sent, ...data.shown] : [];
  });
  return { files: query.data ?? null, isLoading: query.isLoading, isError: query.isError && query.data === undefined, refreshFailed: refreshFailed(query), refetch: query.refetch, previewSource };
}

/** The agent's own files: sent one by one, and taken back while they wait. */
export function useAgentFileActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: CO_LOADING_KEY });
  // Read again once all of a pick are sent, not after each.
  const send = useMutation({ mutationFn: (file: Parameters<typeof api.shipments.coLoadingAgentFileSend>[0]) => api.shipments.coLoadingAgentFileSend(file) });
  const withdraw = useMutation({ mutationFn: ({ id, expected }: { id: string; expected: string }) => api.shipments.coLoadingAgentFileWithdraw(id, { expected }), onSettled: refresh });
  return { send, withdraw, refresh };
}

/** What a service's agent sent and waits for us, and what it sees of our documents. */
export function useServiceAgentFiles(serviceId: string) {
  const query = useQuery({ queryKey: [...CO_LOADING_KEY, "agent-files", serviceId], queryFn: () => api.shipments.coLoadingServiceAgentFiles(serviceId), enabled: isUuid(serviceId), staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true });
  const previewSource = previewWith(async () => {
    const { data } = await query.refetch();
    return data ? [...data.waiting, ...data.shown] : [];
  });
  return { waiting: query.data?.waiting ?? [], shown: query.data?.shown ?? [], isError: query.isError && query.data === undefined, error: query.error, refreshFailed: refreshFailed(query), refetch: query.refetch, previewSource };
}

/** Our answer to an agent's file. Accepted, it is a document: the lists of them, and what a shipment shows by them, are read again. */
export function useDecideAgentFile() {
  const qc = useQueryClient();
  const refresh = (files: readonly Pick<AgentFileToCheck, "shipmentId" | "masterJob">[]) => {
    void qc.invalidateQueries({ queryKey: AGENT_WORK_KEY });
    for (const id of new Set(files.flatMap((f) => f.shipmentId ?? []))) void qc.invalidateQueries({ queryKey: shipmentAttachmentsKey(id) });
    for (const id of new Set(files.flatMap((f) => f.masterJob?.id ?? []))) void qc.invalidateQueries({ queryKey: masterJobDocumentsKey(id) });
    if (files.some((f) => f.shipmentId)) void qc.invalidateQueries({ queryKey: ["shipments"] });
    return qc.invalidateQueries({ queryKey: CO_LOADING_KEY });
  };
  type Of = { file: AgentFileToCheck };
  /** One of several: `refresh` follows once, after the last. */
  const acceptOne = ({ file, ...said }: Of & { documentType?: string; how?: "add" | "replace" }) => api.shipments.coLoadingAgentFileAccept(file.id, { expected: file.updatedAt, ...said });
  const accept = useMutation({ mutationFn: acceptOne, onSettled: (_d, _e, { file }) => refresh([file]) });
  const refuse = useMutation({ mutationFn: ({ file, reason }: Of & { reason: string }) => api.shipments.coLoadingAgentFileRefuse(file.id, { expected: file.updatedAt, reason }), onSettled: (_d, _e, { file }) => refresh([file]) });
  return { accept, acceptOne, refuse, refresh };
}

type DocumentsOf = { shipmentId: string } | { masterJobId: string };

/** Switches one document on or off for the handling agent. */
export function useShowToAgent() {
  const qc = useQueryClient();
  const message = useMessages();
  return useMutation({
    mutationFn: ({ of, documentId, on }: { of: DocumentsOf; documentId: string; on: boolean }) =>
      "shipmentId" in of ? api.shipments.shipmentAgentVisibilitySet(of.shipmentId, documentId, { on }) : api.shipments.masterJobAgentVisibilitySet(of.masterJobId, documentId, { on }),
    onSuccess: (_d, { on }) => void message.success(on ? "The agent sees this document now" : "The agent no longer sees this document"),
    onError: (err) => void message.error(apiErrorMessage(err)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [VISIBILITY_KEY] });
      return qc.invalidateQueries({ queryKey: CO_LOADING_KEY });
    },
  });
}

/** Which documents of a shipment or a Master Job its handling agent sees. `agent` is null when no agent's portal shows it: nothing is offered then. */
export function useAgentVisibility(of: DocumentsOf) {
  const ofShipment = "shipmentId" in of;
  const id = ofShipment ? of.shipmentId : of.masterJobId;
  const query = useQuery({
    queryKey: [VISIBILITY_KEY, ofShipment ? "shipment" : "master-job", id],
    queryFn: () => (ofShipment ? api.shipments.shipmentAgentVisibility(id) : api.shipments.masterJobAgentVisibility(id)),
    enabled: isUuid(id),
    staleTime: 0,
  });
  const show = useShowToAgent();
  const seen = new Set(query.data?.documentIds ?? []);
  return { agent: query.data?.agent ?? null, sees: (documentId: string) => seen.has(documentId), set: (documentId: string, on: boolean) => show.mutate({ of, documentId, on }) };
}
