"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersHauliers = interfaces.TruckingManagersHauliers;
export type TruckingHaulierRow = interfaces.TruckingHaulierRow;
export type TruckingHaulierSignal = interfaces.TruckingHaulierSignal;
export type TruckingHaulierDependence = interfaces.TruckingHaulierDependence;
export type TruckingBankHold = interfaces.TruckingBankHold;

/** Papers and prices move by the day: read again every five minutes, as the Money tab, and at once after a write. */
const EVERY_MS = 5 * 60_000;

/**
 * Trucking → Managers, the Hauliers and prices tab (Council Outlay 16, step 6). The server narrows the cards to `signal`
 * before it cuts them, so a tile opens every row it counts.
 */
export function useTruckingManagersHauliers(signal: TruckingHaulierSignal | null) {
  const query = useQuery({
    queryKey: truckingKeys.managersHauliers(signal),
    queryFn: async () => (await api.trucking.truckingManagersHauliers({ signal: signal ?? undefined })).hauliers,
    refetchInterval: EVERY_MS,
    // Coming back from a haulier just unblocked, the cards are read again at once.
    staleTime: 0,
    // The tiles stay while another signal's cards load.
    placeholderData: keepPreviousData,
  });
  return {
    hauliers: query.data ?? null,
    /** The cards shown are another signal's: this one's are still to come. */
    cardsLoading: query.isPlaceholderData,
    isLoading: query.isPending,
    // A failed load must not read as "nothing urgent".
    isError: query.isError && !query.data,
  };
}

/** A haulier's trips and partner deliveries not done, as the block dialog lists them. */
export function useHaulierOpenWork(customerId: string) {
  const query = useQuery({
    queryKey: truckingKeys.haulierOpenWork(customerId),
    queryFn: async () => (await api.trucking.truckingHaulierOpenWork(customerId)).work,
    staleTime: 0,
  });
  return { work: query.data ?? null, isError: query.isError && !query.data };
}
