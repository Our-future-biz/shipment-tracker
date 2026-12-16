"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers } from "@/lib/api/client";
import { invalidateAfterGateEvent, warehouseImportKeys, warehouseTaskKeys } from "./warehouseKeys";

export const useWarehouse = () => {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: warehouseTaskKeys.list(),
    queryFn: () => api.warehouseConcept.warehouseList({}),
  });

  const createMutation = useMutation({
    mutationFn: (params: controllers.WarehouseConceptCreateRequest) => api.warehouseConcept.warehouseCreate(params),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: warehouseTaskKeys.all }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: controllers.WarehouseConceptUpdateRequest }) => api.warehouseConcept.warehouseUpdate(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: warehouseTaskKeys.all }),
  });

  // A position whose gate record has stamps is removed only by a manager with a reason; its gate
  // records are archived with it (their stock lines close, their bonded entries go), so everything
  // built from gate records is read again. The reason travels in the request body (not the URL).
  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => api.warehouseConcept.warehousePositionRemove(id, reason ? { reason } : {}),
    onSuccess: () => void invalidateAfterGateEvent(queryClient),
  });

  const importShipments = useImportShipments();

  return {
    tasks: query.data?.tasks ?? [],
    isLoading: query.isLoading,
    // A failed read must not read as "no positions".
    isError: query.isError,
    createTask: createMutation.mutateAsync,
    updateTask: updateMutation.mutateAsync,
    deleteTask: deleteMutation.mutateAsync,
    importShipments,
    isCreating: createMutation.isPending,
  };
};

/**
 * Brings shipments into the warehouse: several in one request, one result per shipment (created / already /
 * failed). Each new position brings a gate record, which the stock, sections and cockpit count. On its own, so
 * a page that only brings a job in (the job's Warehouse tab → Pick-up) does not read every position.
 */
export const useImportShipments = () => {
  const queryClient = useQueryClient();
  const importMutation = useMutation({
    mutationFn: (shipmentIds: string[]) => api.warehouseConcept.warehouseImport({ shipmentIds }),
    onSettled: () => void invalidateAfterGateEvent(queryClient),
  });
  return importMutation.mutateAsync;
};

/** Shipments to copy a new position from (job search, debounced by the caller). */
export const useCopyJobSearch = (query: string, enabled: boolean) =>
  useQuery({
    queryKey: warehouseImportKeys.copyJobs(query),
    queryFn: () => api.shipments.shipmentList({ limit: 50, search: query || undefined }),
    enabled,
  });

/** Sales quotes to copy a new position from (newest first). */
export const useCopyQuotes = (enabled: boolean) =>
  useQuery({
    queryKey: warehouseImportKeys.copyQuotes(),
    queryFn: () => api.quotes.salesQuoteList({ limit: 200, sortDirection: "desc" }),
    enabled,
  });

/**
 * A new position with its gate record; the server builds its stock from that record at once, so
 * everything built from gate records is read again (positions and the Gate Log among them).
 */
export const useCreatePosition = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: controllers.WarehousePositionCreateRequest) => api.warehouseConcept.warehousePositionCreate(values),
    onSuccess: () => invalidateAfterGateEvent(queryClient),
  });
};
