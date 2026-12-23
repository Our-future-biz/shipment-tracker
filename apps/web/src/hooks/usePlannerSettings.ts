"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { DEFAULT_RULES, NO_ROAD_WEIGHT, type PlanRules } from "@/app/loading-planner/_lib/containers";

const KEY = ["loading-planner-settings"];

// The version of the settings this browser tab saved last: only a change made elsewhere is news to it.
let savedHere: string | null = null;

/** Whether settings read later are somebody else's change: another version than the one shown before, and not this tab's own save. */
export const settingsChangedElsewhere = (before: string | null | undefined, now: string | null | undefined, ownSave: string | null = savedHere): boolean =>
  before !== undefined && now !== undefined && now !== before && now !== ownSave;

/**
 * The Loading Planner's settings of the company: the clearance left free in standard containers,
 * the limits out-of-gauge cargo is warned about above, the weights of a heavy single piece, and
 * the gross weight a plan warns about the road leg from.
 * Until they are read (or if they cannot be), plans are worked out with the starting figures.
 * A manager may change them while a plan is open anywhere: they are read again every minute, and on
 * coming back to the window (LP30-0279).
 */
export const usePlannerSettings = () => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api.loadingPlanner.plannerSettingsGet(),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const save = useMutation({
    /** `updatedAt`: the version the form was opened with; the save is refused when somebody changed them since. */
    mutationFn: ({ settings, updatedAt }: { settings: PlanRules; updatedAt: string | null }) =>
      api.loadingPlanner.plannerSettingsSet({ settings: { ...settings, roadWeight: settings.roadWeight ?? NO_ROAD_WEIGHT }, updatedAt }),
    onSuccess: (data) => {
      savedHere = data.updatedAt;
      queryClient.setQueryData(KEY, data);
    },
    // Most often refused because somebody changed them first: plans go on with the figures as they are now.
    onError: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });
  return {
    rules: query.data?.settings ?? DEFAULT_RULES,
    /** The version of the settings; null while nobody has changed the starting ones, undefined until they are read. */
    updatedAt: query.data?.updatedAt,
    /** A manager changed the figures; false while the company plans with the starting ones. */
    changed: query.data?.changed ?? false,
    canEdit: query.data?.canEdit ?? false,
    isLoading: query.isLoading,
    /** The settings are being read, also while the starting figures or an older copy stand in. */
    isFetching: query.isFetching,
    /** They could not be read at all: `rules` are the starting figures, which may not be the company's. */
    isError: query.isLoadingError,
    refetch: query.refetch,
    saveRules: save.mutateAsync,
    isSaving: save.isPending,
  };
};
