"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import { useAuth } from "@/lib/auth/AuthContext";
import { handoversForMeKey } from "./warehouseKeys";

/** Who the bell asks about failed hand-overs: superadmins, admins and managers (the endpoint is managers-only). */
export const asksHandovers = (user: { role: string } | null | undefined): boolean => user?.role === "superadmin" || user?.role === "admin" || user?.role === "manager";

/**
 * Warehouse's hand-overs that failed for good and wait for a manager to send them again
 * (Owl Council 2, T10): the gate's updates to Shipments and its events to Trucking. 0 for everyone
 * the bell does not ask for.
 */
export function useWarehouseHandovers() {
  const { user } = useAuth();
  useBellBeat(handoversForMeKey, 60_000, asksHandovers(user));
  const { data } = useQuery({
    queryKey: handoversForMeKey,
    queryFn: () => bellRead("warehouseHandovers", () => api.warehouse.warehouseHandoversForMe()),
    enabled: asksHandovers(user),
  });
  return { shipmentUpdatesFailed: data?.shipmentUpdatesFailed ?? 0, truckingFailed: data?.truckingFailed ?? 0 };
}
