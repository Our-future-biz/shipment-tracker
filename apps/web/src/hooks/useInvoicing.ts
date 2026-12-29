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

export const useInvoicing = (shipmentId: string | null) => {
  const query = useQuery({
    ...invoicingQuery(shipmentId!),
    enabled: !!shipmentId,
  });
  return { data: query.data, isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch };
};
