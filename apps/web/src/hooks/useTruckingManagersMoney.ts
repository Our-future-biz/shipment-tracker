"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api";
import { truckingKeys } from "./truckingKeys";

export type TruckingManagersMoney = interfaces.TruckingManagersMoney;
export type TruckingMoneyRow = interfaces.TruckingMoneyRow;
export type TruckingMoneySignal = interfaces.TruckingMoneySignal;
export type TruckingMoneyFigure = interfaces.TruckingMoneyFigure;
export type TruckingMoneyAmount = interfaces.TruckingMoneyAmount;

/** Money moves by the day: as Shipments → Managers → Money, it is read again every five minutes, and at once after a write. */
const EVERY_MS = 5 * 60_000;

/**
 * Trucking → Managers, the Money tab (Council Outlay 16, step 5). The server narrows the cards to `signal` before it cuts
 * them, so a tile opens every row it counts.
 */
export function useTruckingManagersMoney(signal: TruckingMoneySignal | null) {
  const query = useQuery({
    queryKey: truckingKeys.managersMoney(signal),
    queryFn: async () => (await api.trucking.truckingManagersMoney({ signal: signal ?? undefined })).money,
    refetchInterval: EVERY_MS,
    // Coming back from an invoice just approved, the figures are read again at once.
    staleTime: 0,
    // The tiles stay while another signal's cards load.
    placeholderData: keepPreviousData,
  });
  return {
    money: query.data ?? null,
    /** The cards shown are another signal's: this one's are still to come. */
    cardsLoading: query.isPlaceholderData,
    isLoading: query.isPending,
    // A failed load must not read as "nothing urgent".
    isError: query.isError && !query.data,
  };
}
