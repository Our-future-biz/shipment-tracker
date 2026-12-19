"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingAudit = interfaces.TruckingAudit;
export type TruckingAuditKey = interfaces.TruckingAuditKey;
export type TruckingAuditRow = interfaces.TruckingAuditRow;

/** The rows behind a figure of the audit line: read each time its dialog opens, and kept while it closes. */
export function useTruckingManagersAudit(key: TruckingAuditKey | null, open: boolean) {
  const query = useQuery({
    queryKey: truckingKeys.managersAudit(key),
    queryFn: async () => (await api.trucking.truckingManagersAudit({ key: key ?? "" })).list,
    enabled: open && key !== null,
    staleTime: 0,
  });
  return {
    list: query.data ?? null,
    // Also while the request is held back (no connection): no answer yet is not "nothing happened".
    isLoading: query.isPending,
    // A failed read is not "nothing happened".
    isError: query.isError && !query.data,
  };
}
