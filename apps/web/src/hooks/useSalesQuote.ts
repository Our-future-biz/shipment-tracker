"use client";

import { useCallback, useEffect, useRef } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, isNotFound } from "@/lib/api";
import { salesQuoteKeys } from "@/hooks/salesQueryKeys";
import { invalidateQuoteLists } from "@/hooks/useSalesQuotes";
import { SHIPMENT_WRITE_KEY } from "@/hooks/useShipments";

/**
 * Whether a quote that a shipment names does not know the shipment. Said only of a copy that is up to
 * date: one kept from before a write, or being read again after it, may be from before the link.
 */
export const quoteMissesShipment = (
  quote: { shipmentId: string | null } | undefined,
  state: { isFetching: boolean; saving: boolean; isError: boolean },
): boolean => quote?.shipmentId === null && !state.isFetching && !state.saving && !state.isError;

/**
 * One sales quote as a shipment's header shows it (the quote its Sales Number names), and the way
 * to tell the quote about the shipment when it doesn't know it yet: once by itself (the quote did not
 * answer when the shipment was saved, mock test SA30-4762), and again when the user asks.
 */
export const useSalesQuote = (quoteNumber: string, shipmentId: string) => {
  const queryClient = useQueryClient();
  // A shipment write is on its way - the Sales Number itself may just have been typed, and the
  // quote is told only once the shipment is saved.
  const saving = useIsMutating({ mutationKey: SHIPMENT_WRITE_KEY }) > 0;

  const query = useQuery({
    // The copy of the quote its own page and the bulk actions leave behind; every write of a
    // quote made in this browser marks it out of date (invalidateQuoteLists).
    queryKey: salesQuoteKeys.one(quoteNumber),
    queryFn: () => api.quotes.salesQuoteGet(quoteNumber),
    // Read anew whenever the header appears, however fresh the copy: a link the server made by
    // itself or a colleague's write marks nothing out of date here.
    refetchOnMount: "always",
    // Not asked while a shipment write is on its way: an answer from before the write was
    // finished would say that the quote does not know the shipment. It is asked right after.
    enabled: !saving,
    // "Not found" is an answer, not a failure worth asking about again.
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });

  // Links without marking the quote Won - a typed Sales Number is not an order.
  const link = useMutation({
    mutationFn: () => api.shipments.shipmentQuoteLink(shipmentId, {}),
    onSuccess: () => invalidateQuoteLists(queryClient),
  });

  const autoLink = useMutation({
    mutationFn: () => api.shipments.shipmentQuoteLink(shipmentId, { automatic: true }),
    retry: 1,
    retryDelay: 5000,
    onSuccess: () => invalidateQuoteLists(queryClient),
  });
  const missing = quoteMissesShipment(query.data?.quote, { isFetching: query.isFetching, saving, isError: query.isError });
  // Once for a shipment and quote while the header is open: what it could not repair waits for a click.
  const repaired = useRef("");
  const pair = `${shipmentId} ${quoteNumber}`;
  const { mutate: repair } = autoLink;
  useEffect(() => {
    if (!missing || repaired.current === pair) return;
    repaired.current = pair;
    repair();
  }, [missing, pair, repair]);

  return {
    // The quote does not know the shipment: said while it is being told, too.
    missing: missing || link.isPending || autoLink.isPending,
    // A request that failed says nothing about the quote: no link is offered on the copy read before it.
    quote: query.isError ? undefined : query.data?.quote,
    notFound: isNotFound(query.error),
    linkQuote: link.mutateAsync,
    isLinking: link.isPending || autoLink.isPending,
  };
};

/**
 * Reads one sales quote as the server has it now, whatever copy is kept here: what is made from a quote must not
 * start from a list read before a colleague changed it.
 */
export const useReadSalesQuote = () => {
  const queryClient = useQueryClient();
  return useCallback(
    async (quoteNumber: string) => {
      const { quote } = await queryClient.fetchQuery({
        queryKey: salesQuoteKeys.one(quoteNumber),
        queryFn: () => api.quotes.salesQuoteGet(quoteNumber),
        staleTime: 0,
        retry: (failures, err) => !isNotFound(err) && failures < 1,
      });
      return quote;
    },
    [queryClient],
  );
};

/** One sales quote by its reference (e.g. the quote a job's costs are compared with). */
export const useSalesQuoteByRef = (quoteNumber: string | null, { enabled = true } = {}) =>
  useQuery({
    queryKey: salesQuoteKeys.one(quoteNumber ?? ""),
    queryFn: () => api.quotes.salesQuoteGet(quoteNumber!),
    enabled: enabled && !!quoteNumber,
    retry: (failures, err) => !isNotFound(err) && failures < 1,
  });
