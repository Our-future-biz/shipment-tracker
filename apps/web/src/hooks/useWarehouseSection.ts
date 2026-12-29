"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { APIError, ErrCode, type controllers, type services } from "@/lib/api/client";
import { gateKeys, sectionKeys } from "./warehouseKeys";
import { chatQueryKeys } from "@/lib/informOperations";

export type SectionKeyChange = services.SectionKeyChange;

// A field someone else saved since this page read it. The section is reloaded; the caller keeps
// the user's own edit, shows the other version next to it and saves again only once the user
// has chosen which to keep.
export class SectionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SectionConflictError";
  }
}

export const SECTION_CONFLICT_TEXT = "Someone else saved this meanwhile — their version is shown, choose which to keep";

/** Error text for a failed section save: a conflict asks to choose and save again, any other failure says the server's reason. */
export function sectionSaveError(e: unknown, fallback = "Failed to save"): string {
  if (e instanceof SectionConflictError) return SECTION_CONFLICT_TEXT;
  return e instanceof APIError ? e.message : fallback;
}

export function useWarehouseSection(shipmentId: string, section: string) {
  const queryClient = useQueryClient();
  const key = sectionKeys.ofShipment(shipmentId, section);

  const query = useQuery({
    queryKey: key,
    queryFn: () => api.warehouse.warehouseSectionGet(shipmentId, section),
    enabled: !!shipmentId,
  });

  // Refused, as someone else saved meanwhile: what they saved is read before the caller is told.
  const rereadOnConflict = async (e: unknown) => {
    if (e instanceof APIError && e.code === ErrCode.Aborted) {
      await queryClient.invalidateQueries({ queryKey: key });
      throw new SectionConflictError(e.message);
    }
    throw e;
  };

  // Pick-up's save: its rows, who collects, or both (the server keeps its PIN fields). `expected`: the rows as
  // this page last read them - a colleague's saved since are not written over.
  const mutation = useMutation({
    mutationFn: ({ data, expected }: { data: unknown; expected?: string }) => api.warehouse.warehouseSectionUpsert(shipmentId, section, { data, expected }).catch(rereadOnConflict),
    onSuccess: (res) => {
      // Shown at once, so an edit begun right after the save starts from what was saved.
      queryClient.setQueryData<controllers.WarehouseSectionGetResponse>(key, { section: res.section });
      void queryClient.invalidateQueries({ queryKey: key });
      // Its plates are the shipment's Plate number and a column of the shipment grids.
      if (section === "pickup") void queryClient.invalidateQueries({ queryKey: ["shipments"] });
    },
  });

  // Field-by-field save (Shipment Details): only the listed keys are written, each only if it
  // still holds the value this page last saw (`expected`), so screens never overwrite each other.
  const patch = useMutation({
    mutationFn: (changes: SectionKeyChange[]) => api.warehouse.warehouseSectionPatch(shipmentId, section, { changes }).catch(rereadOnConflict),
    onSuccess: (res) => queryClient.setQueryData<controllers.WarehouseSectionGetResponse>(key, { section: res.section }),
  });

  // Inform Operations: the server records when and posts the notice to the shipment's chat in one
  // request (both, or neither); the answer says whom it tagged. `seen`: when this page says they
  // were last informed ("" for never) - informed by a colleague meanwhile, they are not told twice.
  const inform = useMutation({
    mutationFn: ({ note, seen }: { note: string; seen: string }) => api.warehouse.warehouseInformOperations(shipmentId, { note, informedSeen: seen }).catch(rereadOnConflict),
    onSuccess: (res) => {
      queryClient.setQueryData<controllers.WarehouseSectionGetResponse>(key, { section: res.section });
      queryClient.invalidateQueries({ queryKey: sectionKeys.summary() });
      for (const queryKey of chatQueryKeys(shipmentId)) queryClient.invalidateQueries({ queryKey });
    },
  });

  const item = query.data?.section ?? null;
  return {
    data: (item?.data as unknown) ?? null,
    version: item?.version ?? 0,
    isLoading: query.isLoading,
    /** The section could not be read: an empty `data` then says nothing about what it holds. */
    isError: query.isError,
    /** Read at least once: only then does an empty `data` mean nothing is entered. */
    isRead: query.data !== undefined,
    error: query.error,
    reread: query.refetch,
    save: mutation.mutateAsync,
    saveKeys: patch.mutateAsync,
    informOperations: inform.mutateAsync,
    isSaving: mutation.isPending || patch.isPending,
    isInforming: inform.isPending,
  };
}

// Pick-up PIN: made by the server (six digits). A new one only once the old one is locked at
// the gate. The answer is the saved section; the Gate Log refreshes so its PIN state follows.
// Called with when the PIN on the page was made ("" for none): one a colleague made meanwhile is not
// replaced unseen - refused, the section is read again and shows it.
export function useGeneratePickupPin(shipmentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pinSeen: string) => {
      try {
        return await api.warehouse.pickupPinGenerate(shipmentId, { pinSeen: pinSeen || "none" });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) {
          await queryClient.invalidateQueries({ queryKey: sectionKeys.ofShipment(shipmentId, "pickup") });
          throw new SectionConflictError(e.message);
        }
        throw e;
      }
    },
    onSuccess: (res) => {
      queryClient.setQueryData(sectionKeys.ofShipment(shipmentId, "pickup"), res);
      queryClient.invalidateQueries({ queryKey: gateKeys.all });
    },
  });
}

export type SentWhat = "vgm" | "survey" | "remeasurement" | "inform_operations";

// A section of a warehouse POSITION (linked to a shipment or stand-alone) — the warehouse's own
// way in. Same field-by-field save and conflict rules as by shipment; a save refreshes every
// cached section (the Shipments view of the same rows included) and the gate records (History).
export function usePositionSection(taskId: string | null | undefined, section: string) {
  const queryClient = useQueryClient();
  const key = sectionKeys.ofTask(taskId ?? "", section);

  const query = useQuery({
    queryKey: key,
    queryFn: () => api.warehouse.warehousePositionSectionGet(taskId!, section),
    enabled: !!taskId,
  });

  const refreshOthers = () => {
    queryClient.invalidateQueries({ queryKey: sectionKeys.all, predicate: (q) => q.queryKey[1] !== "task" || q.queryKey[2] !== taskId });
    queryClient.invalidateQueries({ queryKey: sectionKeys.summary() });
    queryClient.invalidateQueries({ queryKey: gateKeys.all });
  };

  const patch = useMutation({
    mutationFn: async (changes: SectionKeyChange[]) => {
      try {
        return await api.warehouse.warehousePositionSectionPatch(taskId!, section, { changes });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) {
          await queryClient.invalidateQueries({ queryKey: key });
          throw new SectionConflictError(e.message);
        }
        throw e;
      }
    },
    onSuccess: (res) => {
      // The section as saved; what the shipment declared when Operations was informed stays as read.
      queryClient.setQueryData<controllers.PositionSectionResponse>(key, (old) => ({ ...old, section: res.section }));
      refreshOthers();
    },
  });

  // "Mark as sent" / "Inform Operations": a resend is allowed and kept in the history. Inform
  // Operations also posts the notice to the shipment's chat (the answer says whom it tagged).
  const markSent = useMutation({
    mutationFn: async ({ what, note }: { what: SentWhat; note?: string }) => {
      // Operations a colleague informed since this page read the section are not told twice.
      const read = queryClient.getQueryData<controllers.PositionSectionResponse>(key);
      const at = read?.section?.data?.inform_operations_sent;
      const informedSeen = !read ? undefined : typeof at === "string" ? at : "";
      try {
        return await api.warehouse.warehousePositionMarkSent(taskId!, { what, note, ...(what === "inform_operations" ? { informedSeen } : {}) });
      } catch (e) {
        if (e instanceof APIError && e.code === ErrCode.Aborted) await queryClient.invalidateQueries({ queryKey: key });
        throw e;
      }
    },
    onSuccess: (res, { what }) => {
      queryClient.setQueryData<controllers.PositionSectionResponse>(key, (old) => ({ ...old, section: res.section }));
      refreshOthers();
      if (what === "inform_operations") {
        for (const queryKey of chatQueryKeys(res.section.shipmentId)) queryClient.invalidateQueries({ queryKey });
        // Operations were told the shipment's figures of now: the proof sheet's "Declared as told" is read again.
        void queryClient.invalidateQueries({ queryKey: key, exact: true });
      }
    },
  });

  const item = query.data?.section ?? null;
  const data = item?.data && typeof item.data === "object" && !Array.isArray(item.data) ? (item.data as Record<string, unknown>) : {};
  return {
    data,
    version: item?.version ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    /** The job section of a position of a shipment: what the shipment declared when Operations was last informed. */
    declaredAsTold: query.data?.declaredAsTold,
    saveKeys: patch.mutateAsync,
    markSent: markSent.mutateAsync,
    isSaving: patch.isPending,
    isMarking: markSent.isPending,
  };
}

// Per position: remeasured lines saved, last remeasurement sent, operations informed (worklist).
export function useWarehouseSectionSummary(enabled = true) {
  const query = useQuery({
    queryKey: sectionKeys.summary(),
    queryFn: () => api.warehouse.warehouseSectionSummary(),
    enabled,
  });
  return { positions: query.data?.positions ?? [], isLoading: query.isLoading };
}
