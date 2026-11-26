"use client";

import { useMemo } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useWarehouseMode } from "./useWarehouseMode";

/** The signed-in user as the menu reads them: the role, and whether their company is switched to Warehouse Concept. */
export function useNavUser(): { role: string; warehouseSwitched: boolean } | null {
  const { user } = useAuth();
  const { switched } = useWarehouseMode();
  const role = user?.role;
  return useMemo(() => (role ? { role, warehouseSwitched: switched } : null), [role, switched]);
}
