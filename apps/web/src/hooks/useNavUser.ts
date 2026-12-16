"use client";

import { useMemo } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { useTruckingAccess } from "./useTruckingAccess";

/**
 * The signed-in user as the menu reads them: the role, and whether they work in Trucking (a pilot person of a
 * company switched on, Owl Council 3, T6).
 */
export function useNavUser(): { role: string; truckingAllowed: boolean } | null {
  const { user } = useAuth();
  const { allowed: truckingAllowed } = useTruckingAccess();
  const role = user?.role;
  return useMemo(() => (role ? { role, truckingAllowed } : null), [role, truckingAllowed]);
}
