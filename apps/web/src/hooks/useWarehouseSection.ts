"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { APIError, ErrCode, type controllers, type interfaces } from "@/lib/api/client";
import { chatQueryKeys } from "@/lib/informOperations";

export type WarehouseSectionChange = interfaces.WarehouseSectionChange;

/** A section as read: what it holds, and when it was last saved ("" = never). */
export interface WarehouseSectionRead {
  data: unknown;
  updatedAt: string;
}

/** A field someone else saved since this page read it: the section is reloaded, so their version shows. */
export class SectionChangedError extends Error {
  /**
   * The section as read again with the refusal: what the other person saved (what was read before,
   * should that read fail). The hook's `data` and `updatedAt` show it only a moment later (React
   * Query hands new data to React on a timer), so a page that puts their version on screen at once
   * takes it from here. Null when the section was never read.
   */
  readonly latest: WarehouseSectionRead | null;
  constructor(message: string, latest: WarehouseSectionRead | null = null) {
    super(message);
    this.name = "SectionChangedError";
    this.latest = latest;
  }
}

export function useWarehouseSection(shipmentId: string, section: string) {
  const queryClient = useQueryClient();
  const key = ["warehouse-section", shipmentId, section];
  // The section as just read again after a refusal (SectionChangedError.latest).
  const reread = async (): Promise<WarehouseSectionRead | null> => {
    await queryClient.invalidateQueries({ queryKey: key });
    const read = queryClient.getQueryData<controllers.WarehouseSectionGetResponse>(key);
    return read ? { data: read.section?.data ?? null, updatedAt: read.section?.updatedAt ?? "" } : null;
  };

  const query = useQuery({
    queryKey: key,
    queryFn: () => api.warehouse.warehouseSectionGet(shipmentId, section),
    enabled: !!shipmentId,
  });

  // Whole-section save: Pick-up only. Shipment Details ("job") is saved field by field. Sent with
  // `expectedUpdatedAt` (the version this page shows, "" when never saved), a section someone else saved
  // meanwhile is refused and read again, never written over (SHP-1307).
  const mutation = useMutation({
    mutationFn: async ({ data, expectedUpdatedAt }: { data: unknown; expectedUpdatedAt?: string }) => {
      try {
        return await api.warehouse.warehouseSectionUpsert(shipmentId, section, { data, expectedUpdatedAt });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) throw new SectionChangedError(e.message, await reread());
        throw e;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      // Its Plate Numbers are a column of the shipment grids.
      if (section === "pickup") queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
  });

  // Field-by-field save (Shipment Details): only the listed fields are written, each sent with
  // `expected` only if it still holds what this page last saw - so the notes, the remeasured lines
  // and the "sent" marks never take each other back.
  const patch = useMutation({
    mutationFn: async (changes: WarehouseSectionChange[]) => {
      try {
        return await api.warehouse.warehouseSectionPatch(shipmentId, section, { changes });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) throw new SectionChangedError(e.message, await reread());
        throw e;
      }
    },
    onSuccess: (res) => queryClient.setQueryData<controllers.WarehouseSectionGetResponse>(key, { section: res.section }),
  });

  // Inform Operations: the server records when and posts the notice to the shipment's chat in one
  // request (both, or neither). `expected`: when Operations were informed as this page shows it.
  const inform = useMutation({
    mutationFn: async (expected: string) => {
      try {
        return await api.warehouse.warehouseInformOperations(shipmentId, { expected });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) {
          throw new SectionChangedError("Operations were informed meanwhile — the time is shown again; inform again if needed", await reread());
        }
        throw e;
      }
    },
    onSuccess: (res) => {
      queryClient.setQueryData<controllers.WarehouseSectionGetResponse>(key, { section: res.section });
      // The shipment's chat, the bell's mentions and the grid's unread marks show the notice posted.
      for (const queryKey of chatQueryKeys(shipmentId)) queryClient.invalidateQueries({ queryKey });
    },
  });

  return {
    data: query.data?.section?.data ?? null,
    /** When the section was last saved, as read ("" = never saved; null while not read yet). */
    updatedAt: query.data ? (query.data.section?.updatedAt ?? "") : null,
    isLoading: query.isLoading,
    /** The section could not be read: an empty `data` then says nothing about what it holds. */
    isError: query.isError,
    save: (data: unknown, expectedUpdatedAt?: string) => mutation.mutateAsync({ data, expectedUpdatedAt }),
    saveKeys: patch.mutateAsync,
    informOperations: inform.mutateAsync,
    isSaving: mutation.isPending || patch.isPending,
    isInforming: inform.isPending,
  };
}
