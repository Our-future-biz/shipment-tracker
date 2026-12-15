"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { truckingKeys } from "./truckingKeys";

export const TRUCKING_ACCESS_KEY = truckingKeys.access();

/** What Trucking's guard answers a person it does not let in (the server's NOT_OPEN, lib/switchOver.ts). */
export const TRUCKING_NOT_OPEN = "Trucking Concept is not open to your account.";

/**
 * Whether a failed call says Trucking is closed to this person (Test Council S13-08): after a switch Off, or a
 * cut-over day moved later, the menu and the open pages stayed for minutes while every action failed. The
 * gate asks the access answer again as soon as it sees this refusal.
 */
export const isTruckingClosed = (err: unknown): boolean => !!err && typeof err === "object" && (err as { message?: unknown }).message === TRUCKING_NOT_OPEN;

/**
 * Whether the signed-in person works in Trucking (the company switch, Owl Council 3, T6): a superadmin always; a
 * pilot person of a company a superadmin switched on, from its cut-over day. Asked once and kept a while; "no"
 * while it loads or when it can't be read, so nothing of Trucking shows by mistake.
 */
export function useTruckingAccess(): { allowed: boolean; open: boolean; cutoverDay: string; isLoading: boolean; isError: boolean } {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: TRUCKING_ACCESS_KEY,
    queryFn: () => api.trucking.truckingAccess(),
    enabled: !!user,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    // A switch change reaches an open screen when it is looked at again, not only after minutes (Test Council X-08).
    refetchOnWindowFocus: true,
  });
  const superadmin = user?.role === "superadmin";
  return {
    // A superadmin needs no answer.
    allowed: superadmin || (query.data?.allowed ?? false),
    open: query.data?.open ?? false,
    cutoverDay: query.data?.cutoverDay ?? "",
    isLoading: !superadmin && !!user && query.isLoading,
    // The switch could not be read: nothing is known of it, so a screen says nothing about it being closed.
    isError: !superadmin && query.isError,
  };
}

/** Whether the signed-in person works in Trucking: what calls Trucking's own pages and prices follows this (T6). */
export const useCanUseTrucking = (): boolean => useTruckingAccess().allowed;

/**
 * Whether the signed-in person's company works in Trucking (a superadmin always): what only names Trucking - the
 * haulier role offered in the Customer Database - follows the company, not the pilot desk (T6).
 */
export function useTruckingInCompany(): boolean {
  const { user } = useAuth();
  const { open } = useTruckingAccess();
  return user?.role === "superadmin" || open;
}
