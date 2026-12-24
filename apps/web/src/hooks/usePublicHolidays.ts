"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { controllers } from "@/lib/api/client";

const PUBLIC_HOLIDAYS_KEY = ["public-holidays"];

/** A save of several files: each is saved on its own, so `error` may come with some of them saved. */
export interface HolidaysSaved {
  added: number;
  skipped: number;
  /** How many of the files, from the first, are in the list now */
  files: number;
  /** Why the next one was not saved; the ones after it were not tried */
  error: unknown;
}

export const usePublicHolidays = () => {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: PUBLIC_HOLIDAYS_KEY,
    queryFn: () => api.holidays.holidayList(),
  });

  // After a refusal too: part of the files may be saved, or the row was deleted by somebody else.
  const invalidate = () => queryClient.invalidateQueries({ queryKey: PUBLIC_HOLIDAYS_KEY });

  const importMutation = useMutation({
    mutationFn: async (batches: controllers.HolidayImportRequest[]): Promise<HolidaysSaved> => {
      const saved: HolidaysSaved = { added: 0, skipped: 0, files: 0, error: null };
      for (const batch of batches) {
        try {
          const res = await api.holidays.holidayImport(batch);
          saved.added += res.added;
          saved.skipped += res.skipped;
          saved.files++;
        } catch (error) {
          return { ...saved, error };
        }
      }
      return saved;
    },
    onSettled: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.holidays.holidayDelete(id),
    onSettled: invalidate,
  });

  return {
    holidays: query.data?.holidays ?? [],
    isLoading: query.isLoading,
    /** Why the list could not be read; null once there is one. An empty list then says nothing about the holidays. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    reload: () => void query.refetch(),
    importHolidays: importMutation.mutateAsync,
    deleteHoliday: deleteMutation.mutateAsync,
  };
};
