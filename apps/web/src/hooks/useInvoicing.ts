"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

const INVOICING_KEY = "invoicing";

/** Every shipment's invoicing data: what a write elsewhere that it shows marks out of date. */
export const invoicingKeys = { all: [INVOICING_KEY] as const };

/** One shipment's costs, billing settings and old generated invoices — one cache entry. */
export const invoicingKey = (shipmentId: string | null) => [INVOICING_KEY, shipmentId];

const invoicingQuery = (shipmentId: string) => ({
  queryKey: invoicingKey(shipmentId),
  queryFn: () => api.invoicing.invoicingGet(shipmentId),
});

/**
 * The currency a new line of the shipment starts in, read again as the line is added: the customer picked a
 * moment ago, here or by someone else, moves the currency on the server. A read under way is waited for.
 */
export async function billingCurrencyNow(queryClient: QueryClient, shipmentId: string): Promise<string> {
  const { billingSettings } = await queryClient.fetchQuery({ ...invoicingQuery(shipmentId), staleTime: 0 });
  return billingSettings?.billingCurrency || "CZK";
}

/**
 * `readAgain`: read from the server when the caller opens, whatever is held: a colleague may have processed the master
 * job's split since, whose standing is read afresh there too (fault 60).
 */
export const useInvoicing = (shipmentId: string | null, { readAgain = false }: { readAgain?: boolean } = {}) => {
  const query = useQuery({
    ...invoicingQuery(shipmentId!),
    enabled: !!shipmentId,
    ...(readAgain ? { refetchOnMount: "always" as const } : {}),
  });
  return { data: query.data, isLoading: query.isLoading, isFetching: query.isFetching, isError: query.isError, error: query.error, refetch: query.refetch };
};
