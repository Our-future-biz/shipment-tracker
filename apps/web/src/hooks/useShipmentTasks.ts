"use client";

import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import type { interfaces } from "@/lib/api/client";

export type TaskItem = interfaces.TaskItem;

export function useShipmentTasks(shipmentId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const queryKey = ["shipment-tasks", shipmentId];

  const query = useQuery({
    queryKey,
    queryFn: () => api.shipments.taskList(shipmentId),
    enabled: !!shipmentId,
  });

  const upsert = useMutation({
    // completedById is derived server-side from the authenticated user; kept in the
    // mutation vars only for optimistic rendering.
    mutationFn: ({ taskKey, completed }: { taskKey: string; completed: boolean; completedById?: string }) =>
      api.shipments.taskUpsert(shipmentId, { taskKey, completed }),
    onMutate: async ({ taskKey, completed, completedById }) => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData(queryKey);
      const nowIso = completed ? new Date().toISOString() : null;
      queryClient.setQueryData(queryKey, (old: { tasks: TaskItem[] } | undefined) => {
        const tasks = old?.tasks ?? [];
        const existing = tasks.find((t) => t.taskKey === taskKey);
        const next: TaskItem = existing
          ? { ...existing, completed, completedAt: nowIso, completedById: completed ? completedById ?? null : null }
          : { id: `optimistic-${taskKey}`, shipmentId, taskKey, completed, completedAt: nowIso, completedById: completed ? completedById ?? null : null };
        const others = tasks.filter((t) => t.taskKey !== taskKey);
        return { tasks: [...others, next] };
      });
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(queryKey, ctx.prev);
      toast.error(apiErrorMessage(err));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const tasks = useMemo(() => query.data?.tasks ?? [], [query.data?.tasks]);

  const byKey = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) map.set(t.taskKey, t);
    return map;
  }, [tasks]);

  return {
    tasks,
    byKey,
    isLoading: query.isLoading,
    /** Why the ticks could not be read, while none are known: not a job with nothing ticked. */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    reload: query.refetch,
    setCompleted: (taskKey: string, completed: boolean, completedById?: string) =>
      upsert.mutate({ taskKey, completed, completedById }),
  };
}
