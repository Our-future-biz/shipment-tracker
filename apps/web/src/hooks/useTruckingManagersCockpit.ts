"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersCockpit = interfaces.TruckingManagersCockpit;
export type TruckingStuckJob = interfaces.TruckingStuckJob;
export type TruckingCockpitRow = interfaces.TruckingCockpitRow;
export type TruckingCockpitSignal = interfaces.TruckingCockpitSignal;
export type TruckingCockpitCustomer = interfaces.TruckingCockpitCustomer;
export type TruckingCockpitScope = interfaces.ConsignmentScope;

/**
 * Trucking → Managers, the Cockpit tab: worked out on the server (Prague day) and read again every minute, as the other
 * managers' cockpits are. The server narrows the cards to `signal` before it cuts them, so a tile opens every row it counts.
 */
export function useTruckingManagersCockpit(scope: TruckingCockpitScope | null, signal: TruckingCockpitSignal | null, person: string | null, customer: string | null) {
  const query = useQuery({
    queryKey: truckingKeys.managersCockpit(scope, signal, person, customer),
    queryFn: async () => ({ scope, person, customer, cockpit: (await api.trucking.truckingManagersCockpit({ scope: scope ?? undefined, signal: signal ?? undefined, person: person ?? undefined, customer: customer ?? undefined })).cockpit }),
    // Clocks move with time as well as with edits.
    refetchInterval: 60_000,
    // Coming back from a consignment just put right, the figures are read again at once.
    staleTime: 0,
    // The tiles stay while another signal's cards load.
    placeholderData: keepPreviousData,
  });
  // Another scope's, person's or customer's figures are not this one's: they stay off the screen.
  const waiting = query.isPlaceholderData && (query.data?.scope !== scope || query.data?.person !== person || query.data?.customer !== customer);
  return {
    cockpit: waiting ? null : (query.data?.cockpit ?? null),
    /** The cards shown are another signal's: this one's are still to come. */
    cardsLoading: query.isPlaceholderData,
    // Also while the request is held back (no connection): no answer yet is "…", never zeros.
    isLoading: query.isPending || waiting,
    // A failed load must not read as "nothing urgent".
    isError: query.isError && !query.data,
  };
}
