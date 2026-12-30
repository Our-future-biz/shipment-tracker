"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";

export type MasterJobCostState = interfaces.MasterJobCostState;

/** The most master jobs one request takes (the server's limit). */
const IDS_PER_REQUEST = 500;

/**
 * How far the costs of the listed master jobs are, by master job. Under "invoicing": a cost line, a split processed or
 * an invoice issued has it read again; anew each time the list is shown.
 */
export function useMasterJobCostStates(masterJobIds: readonly string[]) {
  return useQuery({
    queryKey: ["invoicing", "master-job-cost-states", ...masterJobIds],
    queryFn: async () => {
      const byId = new Map<string, MasterJobCostState>();
      for (let from = 0; from < masterJobIds.length; from += IDS_PER_REQUEST) {
        const { states } = await api.invoicing.invoicingMasterJobCostStates({ masterJobIds: masterJobIds.slice(from, from + IDS_PER_REQUEST) });
        for (const s of states) byId.set(s.masterJobId, s);
      }
      return byId;
    },
    enabled: masterJobIds.length > 0,
    staleTime: 0,
    // The list grown or filtered: what is known stays shown until the new answer is in.
    placeholderData: (before) => before,
  });
}

/** What a master job earned over all its shipments (managers only). */
export function useMasterJobResult(masterJobId: string, { enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: ["invoicing", "master-job-result", masterJobId] as const,
    queryFn: () => api.invoicing.invoicingMasterJobResult(masterJobId),
    enabled,
    staleTime: 0,
  });
}
