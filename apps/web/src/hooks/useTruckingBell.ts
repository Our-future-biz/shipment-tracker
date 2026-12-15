"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingBellNotice = Awaited<ReturnType<typeof api.trucking.truckingBell>>["notices"][number];

const BELL_KEY = truckingKeys.bell();
const CONTACT_KEY = truckingKeys.myContact();
const NO_NOTICES: TruckingBellNotice[] = [];

/**
 * The Trucking bell (Owl Council 3, M7): transport orders the haulier rejected, or has not confirmed
 * by 14:00 the day before the pick-up - the user's own, every one for a manager. Asked only for who
 * sees the Concept modules (`enabled`); the server refuses everybody else.
 */
export function useTruckingBell(enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: BELL_KEY,
    queryFn: async () => (await api.trucking.truckingBell()).notices,
    enabled,
    refetchInterval: 60_000,
  });
  const read = useMutation({
    mutationFn: (ids: string[]) => api.trucking.truckingBellRead({ ids }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BELL_KEY }),
  });
  // Switched off, the cached notices go too: the bell keeps no Trucking line that opens a page now closed (TRC-0175).
  return { notices: enabled ? (query.data ?? NO_NOTICES) : NO_NOTICES, hasLoaded: enabled && query.data !== undefined, markRead: read.mutate };
}

/** The mobile the user gives the hauliers on the transport order (M7). */
export function useMyTruckingContact() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: CONTACT_KEY, queryFn: async () => (await api.trucking.truckingMyContact()).mobile });
  const save = useMutation({
    mutationFn: (mobile: string) => api.trucking.truckingMyContactSave({ mobile }),
    onSuccess: (res) => queryClient.setQueryData(CONTACT_KEY, res.mobile),
  });
  return { mobile: query.data ?? "", hasLoaded: query.data !== undefined, isError: query.isError, save: save.mutateAsync, isSaving: save.isPending };
}
