"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import { truckingKeys } from "./truckingKeys";

export type TruckingBellNotice = Awaited<ReturnType<typeof api.trucking.truckingBell>>["notices"][number];

const BELL_KEY = truckingKeys.bell();
const CONTACT_KEY = truckingKeys.myContact();
const NO_NOTICES: TruckingBellNotice[] = [];

/**
 * The Trucking bell (Owl Council 3, M7): transport orders the haulier rejected, or has not confirmed
 * by 14:00 the day before the pick-up - the user's own, every one for a manager.
 */
export function useTruckingBell() {
  const queryClient = useQueryClient();
  useBellBeat(BELL_KEY, 60_000);
  const query = useQuery({
    queryKey: BELL_KEY,
    queryFn: async () => (await bellRead("truckingNotices", () => api.trucking.truckingBell())).notices,
  });
  const read = useMutation({
    mutationFn: (ids: string[]) => api.trucking.truckingBellRead({ ids }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BELL_KEY }),
  });
  return { notices: query.data ?? NO_NOTICES, hasLoaded: query.data !== undefined, markRead: read.mutate };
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
