"use client";

import { useMemo } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useTruckingAccess } from "./useTruckingAccess";
import { useWarehouseMode } from "./useWarehouseMode";

/**
 * The signed-in user as the menu reads them: the role, whether their company is switched to Warehouse Concept (and
 * whether that could not be read at all), and whether they work in Trucking (a pilot person of a company switched
 * on, Owl Council 3, T6).
 */
export function useNavUser(): { role: string; warehouseSwitched: boolean; warehouseUnknown: boolean; truckingAllowed: boolean } | null {
  const { user } = useAuth();
  const { switched, unknown } = useWarehouseMode();
  const { allowed: truckingAllowed } = useTruckingAccess();
  const role = user?.role;
  return useMemo(() => (role ? { role, warehouseSwitched: switched, warehouseUnknown: unknown, truckingAllowed } : null), [role, switched, unknown, truckingAllowed]);
}
