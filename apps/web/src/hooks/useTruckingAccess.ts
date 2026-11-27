"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";

export const TRUCKING_ACCESS_KEY = ["trucking-access"] as const;

/**
 * Whether the signed-in person works in Trucking (the company switch, Owl Council 3, T6): a superadmin always; a
 * pilot person of a company a superadmin switched on, from its cut-over day. Asked once and kept a while; "no"
 * while it loads or when it can't be read, so nothing of Trucking shows by mistake.
 */
export function useTruckingAccess(): { allowed: boolean; open: boolean; cutoverDay: string; isLoading: boolean } {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: TRUCKING_ACCESS_KEY,
    queryFn: () => api.trucking.truckingAccess(),
    enabled: !!user,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const superadmin = user?.role === "superadmin";
  return {
    // A superadmin needs no answer.
    allowed: superadmin || (query.data?.allowed ?? false),
    open: query.data?.open ?? false,
    cutoverDay: query.data?.cutoverDay ?? "",
    isLoading: !superadmin && !!user && query.isLoading,
  };
}
