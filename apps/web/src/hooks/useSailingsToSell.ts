"use client";

// Co-Loading's sailings as Sales reads them (Council Outlay 19, S6-S8): a quote's own service, and all the free LCL space.

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { LIST_KEY, PAGE_REFRESH_MS, refreshFailed } from "./coLoadingKeys";

// Both are read again on coming back to the window and every two minutes, so nobody saves a quote to see them fresh.
const FRESH = { staleTime: 0, refetchOnWindowFocus: true, refetchInterval: PAGE_REFRESH_MS } as const;

/** The next sailings of the Co-Loading service a quote names, and the sailing it is made for, as they are now. */
export function useSailingsForQuote(serviceId: string | undefined, sailingId: string | undefined) {
  const query = useQuery({
    queryKey: [...LIST_KEY, "for-quote", serviceId, sailingId ?? null],
    queryFn: () => api.shipments.coLoadingSailingsForQuote(serviceId!, { sailing: sailingId }),
    // Another sailing of the same service picked: the table stays while it is read.
    placeholderData: (before, last) => (last?.queryKey.includes(serviceId) ? before : undefined),
    enabled: !!serviceId,
    ...FRESH,
  });
  // `named` is the sailing asked for, so it is not known while the read of another one stands in.
  return { answer: query.data ?? null, namedKnown: !!query.data && !query.isPlaceholderData, isError: query.isLoadingError, refreshFailed: refreshFailed(query) };
}

/** The LCL space there is to sell, by cut-off. */
export function useFreeLclSpace() {
  const query = useQuery({ queryKey: [...LIST_KEY, "free-space"], queryFn: () => api.shipments.coLoadingFreeSpace(), ...FRESH });
  return { sailings: query.data?.data ?? [], isError: query.isLoadingError, refreshFailed: refreshFailed(query) };
}
