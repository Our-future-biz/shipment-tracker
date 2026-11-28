"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";

// "VGM sent" on the sailing's Master Job card (Test Council S5-Q4, answer (b)): the export boxes the
// warehouse made from the Master Job, with the VGM as it was sent there. Read only. `shown` false:
// the company does not work in Warehouse Concept (and the user is no superadmin), or the warehouse did
// not answer - the line is then left out.

export type WarehouseVgmBox = controllers.CoLoadingWarehouseVgmResponse["boxes"][number];

export function useCoLoadingWarehouseVgm(masterJobId: string | null | undefined) {
  const query = useQuery({
    queryKey: ["co-loading", "warehouse-vgm", masterJobId ?? ""] as const,
    queryFn: () => api.shipments.coLoadingWarehouseVgm({ masterJobId: masterJobId! }),
    enabled: !!masterJobId,
    staleTime: 30_000,
  });
  return { shown: query.data?.shown ?? false, boxes: query.data?.boxes ?? [] };
}

/** "VGM sent 4,442 kg by Eva · 26.11.2026 14:05", or "VGM not sent yet". */
export function vgmSentWords(box: Pick<WarehouseVgmBox, "vgmSent">, when: (iso: string) => string): string {
  const v = box.vgmSent;
  if (!v) return "VGM not sent yet";
  return `VGM sent ${v.kg.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg${v.by ? ` by ${v.by}` : ""} · ${when(v.at)}`;
}
