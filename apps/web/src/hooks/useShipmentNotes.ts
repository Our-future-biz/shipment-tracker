"use client";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { changedMeanwhile } from "@/lib/changedMeanwhile";
import { useBellBeat } from "@/hooks/useBellBeat";
import { useToast } from "@/lib/toast";
import type { interfaces } from "@/lib/api/client";

export type ShipmentNote = interfaces.ShipmentNoteItem;
export type CoverNotesNotice = interfaces.CoverNotesNotice;
export type CoverMasterJobNotice = interfaces.CoverMasterJobNotice;

const key = (shipmentId: string) => ["shipment-notes", shipmentId];
const COVER_BELL_KEY = ["cover-notes-bell"] as const;
const NONE: CoverNotesNotice[] = [];
const NO_MASTER_JOBS: CoverMasterJobNotice[] = [];

/** The shipment's notepad: its notes, how many are still open, and the ways to change them. */
export function useShipmentNotes(shipmentId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isLoadingError, error, refetch } = useQuery({
    queryKey: key(shipmentId),
    queryFn: () => api.shipments.noteList(shipmentId),
    enabled: !!shipmentId,
  });
  const notes = data?.notes ?? [];
  // The bell says how many to-dos are open on a shipment someone was made to cover.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: COVER_BELL_KEY });
    return queryClient.invalidateQueries({ queryKey: key(shipmentId) });
  };
  const failed = (what: string) => (e: unknown) => toast.error(`${what}: ${apiErrorMessage(e)}`);

  const add = useMutation({
    mutationFn: (input: { text: string; details?: string; dueDate?: string }) => api.shipments.noteCreate(shipmentId, input),
    onSuccess: refresh,
    onError: failed("Could not add the note"),
  });
  const change = useMutation({
    mutationFn: ({ id, ...input }: { id: string; text?: string; details?: string; dueDate?: string; done?: boolean; pinned?: boolean; expected?: Record<string, string> }) => api.shipments.noteUpdate(shipmentId, id, input),
    // After a refusal too: the list shows what the colleague made of it.
    onSettled: refresh,
    // What a colleague changed meanwhile is said in the dialog, beside what was typed.
    onError: (e) => (changedMeanwhile(e).length > 0 ? undefined : failed("Could not save the note")(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.shipments.noteDelete(shipmentId, id),
    onSuccess: refresh,
    onError: failed("Could not delete the note"),
  });

  return {
    notes,
    openCount: notes.filter((n) => !n.done).length,
    isLoading,
    /** Why the notes could not be read, while none are known. */
    loadError: isLoadingError ? apiErrorMessage(error) : null,
    reload: refetch,
    add,
    change,
    remove,
  };
}

/**
 * The bell: shipments somebody else made this user the Handled By or Holiday Cover of, with their
 * open to-dos if any, until the user opens the line or the shipment's Notes To-Do tab. Polled like the bell's other requests.
 */
export function useCoverNotesBell() {
  useBellBeat(COVER_BELL_KEY, 30_000);
  const query = useQuery({
    queryKey: COVER_BELL_KEY,
    queryFn: () => bellRead("coverNotes", () => api.shipments.coverNotesForMe()),
  });
  return { notices: query.data?.notices ?? NONE, masterJobs: query.data?.masterJobs ?? NO_MASTER_JOBS, hasLoaded: query.data !== undefined };
}

/** The bell's line of these shipments or master jobs was opened: the bell lists them no longer. */
export function useCoverLineRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ shipmentIds, masterJobIds = [] }: { shipmentIds: string[]; masterJobIds?: string[] }) => api.shipments.coverNotesMarkAllRead({ shipmentIds, masterJobIds }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: COVER_BELL_KEY }),
  });
}

/** The shipment's page is open: a hand-over with no to-dos is seen with it. One with to-dos waits for its Notes To-Do tab. */
export function useHandOverSeen(shipmentId: string) {
  const { notices } = useCoverNotesBell();
  const { mutate } = useCoverLineRead();
  const at = notices.find((n) => n.shipmentId === shipmentId && n.openCount === 0)?.at;
  useEffect(() => {
    if (at) mutate({ shipmentIds: [shipmentId] });
  }, [at, shipmentId, mutate]);
}

/** The master job's page is open: that it was handed over to the user is seen. */
export function useMasterJobHandOverSeen(masterJobId: string) {
  const { masterJobs } = useCoverNotesBell();
  const { mutate } = useCoverLineRead();
  const at = masterJobs.find((n) => n.masterJobId === masterJobId)?.at;
  useEffect(() => {
    if (at) mutate({ shipmentIds: [], masterJobIds: [masterJobId] });
  }, [at, masterJobId, mutate]);
}

/** The shipment's Notes To-Do tab was opened: the bell lists it no longer. */
export function useCoverNotesMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (shipmentId: string) => api.shipments.coverNotesMarkRead(shipmentId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: COVER_BELL_KEY }),
  });
}
