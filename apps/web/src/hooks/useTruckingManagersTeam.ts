"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersTeam = interfaces.TruckingManagersTeam;
export type TruckingTeamPerson = interfaces.TruckingTeamPerson;
export type TruckingTeamJob = interfaces.TruckingTeamJob;

/** Trucking → Managers, the Team tab (Council Outlay 16, step 8): read again every minute, as the Cockpit it adds up. */
export function useTruckingManagersTeam() {
  const query = useQuery({
    queryKey: truckingKeys.managersTeam(),
    queryFn: async () => (await api.trucking.truckingManagersTeam()).team,
    refetchInterval: 60_000,
    staleTime: 0,
  });
  return {
    team: query.data ?? null,
    // Also while the request is held back (no connection): no answer yet is not an empty team.
    isLoading: query.isPending,
    isError: query.isError && !query.data,
  };
}
