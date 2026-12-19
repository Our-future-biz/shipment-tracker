"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";
import type { TruckingFile } from "./useTruckingConsignments";

export type TruckingAudit = interfaces.TruckingAudit;
export type TruckingAuditKey = interfaces.TruckingAuditKey;
export type TruckingAuditList = interfaces.TruckingAuditList;
export type TruckingAuditRow = interfaces.TruckingAuditRow;

/** What the audit dialog asks for: a figure (null for all of them), and the days (null for the last 7). */
export interface AuditAsk {
  key: TruckingAuditKey | null;
  period: { from: string; to: string } | null;
}
const params = ({ key, period }: AuditAsk) => ({ key: key ?? undefined, from: period?.from, to: period?.to });

/** The rows behind the audit line: read each time its dialog opens, and kept while it closes or the next ones load. */
export function useTruckingManagersAudit(ask: AuditAsk, open: boolean) {
  const query = useQuery({
    queryKey: truckingKeys.managersAudit(ask.key, ask.period?.from, ask.period?.to),
    queryFn: async () => (await api.trucking.truckingManagersAudit(params(ask))).list,
    enabled: open,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
  return {
    list: query.data ?? null,
    // Also while the request is held back (no connection): no answer yet is not "nothing happened". The rows of the
    // figure or period before stay on screen, marked as loading.
    isLoading: query.isPending || query.isPlaceholderData,
    // A failed read is not "nothing happened".
    isError: query.isError && !query.data,
  };
}

/** The same list as an Excel workbook, made on click. */
export const fetchTruckingManagersAuditExport = async (ask: AuditAsk): Promise<TruckingFile> => (await api.trucking.truckingManagersAuditExport(params(ask))).file;
