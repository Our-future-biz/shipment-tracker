"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { warehouseSettingsKey } from "./warehouseKeys";

// Warehouse settings (supplier e-mail recipients per message type, docks and hours).

export type WarehouseSettings = interfaces.WarehouseSettingsItem;
export type SupplierKind = "vgm" | "survey" | "remeasurement";
export type SupplierRecipients = interfaces.SupplierRecipientsItem;

export const WAREHOUSE_SETTINGS_KEY = warehouseSettingsKey;

export function useWarehouseSettings(enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: WAREHOUSE_SETTINGS_KEY,
    queryFn: () => api.warehouseConcept.warehouseSettingsGet(),
    enabled,
    staleTime: 30_000,
    // Another manager's save shows when you come back to the window (run 5, TC-0071; the app-wide default is off).
    // The settings page keeps what is being edited (WarehouseSettingsView).
    refetchOnWindowFocus: true,
  });

  // A save on top of a newer version is refused (aborted); the settings are reloaded then.
  const update = useMutation({
    mutationFn: (req: { expectedVersion: number; supplierEmail?: Partial<Record<SupplierKind, SupplierRecipients>>; docks?: interfaces.DockSettingsItem; tolerancePct?: number }) =>
      api.warehouseConcept.warehouseSettingsUpdate(req),
    onSuccess: (res) => queryClient.setQueryData(WAREHOUSE_SETTINGS_KEY, res),
    onError: () => queryClient.invalidateQueries({ queryKey: WAREHOUSE_SETTINGS_KEY }),
  });

  return {
    settings: query.data?.settings ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    save: update.mutateAsync,
    isSaving: update.isPending,
  };
}

/** The tolerance when the company has set none, in percent (the server's settingsRules DEFAULT_TOLERANCE_PCT). */
export const DEFAULT_TOLERANCE_PCT = 5;

/**
 * The company's variance tolerance as a share (0.05 for 5 %): how far a re-weigh or a remeasurement
 * may be off the declared weight / volume. A warehouse setting (Owl Council 2); the 5 % until read.
 */
export function useWarehouseTolerance(): number {
  const { settings } = useWarehouseSettings();
  return (settings?.tolerancePct ?? DEFAULT_TOLERANCE_PCT) / 100;
}

/** "5 %" / "7.5 %" of a tolerance given as a share. */
export const toleranceText = (tolerance: number) => `${Math.round(tolerance * 1000) / 10} %`;

/** The recipients a send of `kind` goes to, or null when it is only recorded (off / no To). */
export function emailedTo(settings: WarehouseSettings | null | undefined, kind: SupplierKind): { to: string[]; cc: string[] } | null {
  const r = settings?.supplierEmail?.[kind];
  return r && r.enabled && r.to.length ? { to: r.to, cc: r.cc } : null;
}
