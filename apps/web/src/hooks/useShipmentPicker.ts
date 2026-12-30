"use client";

import { useEffect, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ShipmentItem } from "@/hooks/useShipments";

/** How many shipments are read at once, and how many a window lists before it waits for "Show more". */
const PAGE = 50;
const ENOUGH = 20;

/** Where the next page starts; undefined once every shipment was read. */
export function nextOffset(pages: readonly { data: readonly unknown[]; pagination: { total: number } }[]): number | undefined {
  const last = pages.at(-1);
  const read = pages.reduce((n, p) => n + p.data.length, 0);
  return last && last.data.length > 0 && read < last.pagination.total ? read : undefined;
}

/** The shipments read, each once: one made between two pages moves the rest, so the next page starts with one listed. */
export function offeredRows<T extends { id: string; jobNumber: string }>(pages: readonly { data: readonly T[] }[], offered: (s: T) => boolean): T[] {
  const seen = new Set<string>();
  return pages.flatMap((p) => p.data).filter((s) => !seen.has(s.id) && !!seen.add(s.id) && !!s.jobNumber && !s.jobNumber.startsWith("CZQ") && offered(s));
}

const everyOne = () => true;

/**
 * The shipments a window offers for linking, searched on the server over every shipment, the newest first and read
 * anew with each opening. Those already on `notOnMasterJob` are left out by the server, those not `offered` here,
 * and more are read until there are some to pick from. `likelyFirst`: those likely to go on `notOnMasterJob` come first.
 */
export function useShipmentPicker(
  search: string,
  { enabled, notOnMasterJob, likelyFirst, offered = everyOne }: { enabled: boolean; notOnMasterJob?: string; likelyFirst?: boolean; offered?: (s: ShipmentItem) => boolean },
) {
  const query = useInfiniteQuery({
    queryKey: ["shipments", "picker", search, notOnMasterJob ?? null, !!likelyFirst],
    queryFn: ({ pageParam }) => api.shipments.shipmentList({ search: search || undefined, notOnMasterJob, likelyFirst, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) => nextOffset(pages),
    enabled,
    staleTime: 0,
  });
  const { data, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  const rows = useMemo(() => offeredRows(data?.pages ?? [], offered), [data, offered]);
  const short = rows.length < ENOUGH && hasNextPage;
  useEffect(() => {
    if (enabled && short && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [enabled, short, isFetching, isFetchNextPageError, fetchNextPage]);

  return {
    rows,
    isLoading: query.isLoading || (rows.length === 0 && short && !isFetchNextPageError),
    /** There are older ones than those listed; `loadMore` reads the next of them. */
    hasMore: hasNextPage,
    loadMore: () => void fetchNextPage(),
    isLoadingMore: query.isFetchingNextPage,
    isError: query.isError,
    error: query.error,
    retry: () => void (isFetchNextPageError ? fetchNextPage() : query.refetch()),
  };
}
