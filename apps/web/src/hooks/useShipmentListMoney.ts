"use client";

import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { SHIPMENT_LIST_MONEY_KEY } from "./useCustomerShipmentFinancials";

/** The most shipments one request takes (the server's limit). */
const IDS_PER_REQUEST = 200;

type ListTotals = interfaces.ShipmentListTotals;

/**
 * What a shipment's money columns can show: its figures, that it has no costs entered, the currencies without a ČNB
 * rate, that they are not the user's to see here, or that they are on their way or could not be read.
 */
export type ListMoney =
  | { state: "loading" | "failed" | "hidden" | "none" }
  | { state: "no-rate"; currencies: string[] }
  | { state: "known"; currency: string; selling: number; buying: number; profit: number };

export function listMoneyOf(item: ListTotals | undefined): ListMoney {
  // Not answered: not the user's to see (or deleted meanwhile).
  if (!item) return { state: "hidden" };
  if (item.missingCurrencies.length) return { state: "no-rate", currencies: item.missingCurrencies };
  if (item.selling === null || item.buying === null || item.profit === null) return { state: "none" };
  return { state: "known", currency: item.currency, selling: item.selling, buying: item.buying, profit: item.profit };
}

async function readListMoney(shipmentIds: readonly string[]): Promise<Map<string, ListTotals>> {
  const byId = new Map<string, ListTotals>();
  for (let from = 0; from < shipmentIds.length; from += IDS_PER_REQUEST) {
    const { items } = await api.invoicing.shipmentListMoneyGet({ shipmentIds: shipmentIds.slice(from, from + IDS_PER_REQUEST) });
    for (const item of items) byId.set(item.shipmentId, item);
  }
  return byId;
}

/**
 * Selling total, Total Buying Costs and Profit of the shipments listed, worked out on the server as each one's Quote card
 * shows them (its Costs Breakdown), in one request for the list. Asked only while a money column is used (`enabled`).
 */
export function useShipmentListMoney(shipmentIds: readonly string[], enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...SHIPMENT_LIST_MONEY_KEY, ...shipmentIds],
    queryFn: () => readListMoney(shipmentIds),
    enabled: enabled && shipmentIds.length > 0,
  });
  const { data, isError, refetch } = query;
  const listed = useMemo(() => new Set(shipmentIds), [shipmentIds]);
  const moneyOf = useCallback(
    (id: string): ListMoney => (data ? listMoneyOf(data.get(id)) : { state: isError ? "failed" : "loading" }),
    [data, isError],
  );
  /** The money of the rows of a file, those the list does not hold read too; throws when it can't be read. */
  const moneyFor = useCallback(
    async (ids: readonly string[]): Promise<(id: string) => ListMoney> => {
      if (data && ids.every((id) => listed.has(id))) return moneyOf;
      const read = await queryClient.fetchQuery({ queryKey: [...SHIPMENT_LIST_MONEY_KEY, ...ids], queryFn: () => readListMoney(ids), staleTime: 0 });
      return (id) => listMoneyOf(read.get(id));
    },
    [data, listed, moneyOf, queryClient],
  );
  return {
    moneyOf,
    moneyFor,
    isLoading: query.isLoading,
    /** Why the figures could not be read, while none are known. */
    loadError: isError && !data ? apiErrorMessage(query.error) : null,
    reload: () => void refetch(),
  };
}
