"use client";

import { useCallback, useEffect, useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import type { controllers } from "@/lib/api/client";
import { invalidateInvoicingDerived } from "./useInvoiceQueue";

/** Every fx query lives under ["fx"], so one invalidation refreshes them all. */
export const FX_KEYS = {
  all: ["fx"] as const,
  /** The user's choice as just changed on the page (currencies comma-separated, "" = the default EUR and USD, and their base), or "saved" for the one the server reads */
  overview: (choice: string) => ["fx", "overview", choice] as const,
  daily: (month: string, all: boolean) => ["fx", "daily", month, all] as const,
  averages: (year: number, all: boolean) => ["fx", "averages", year, all] as const,
  roe: ["fx", "roe"] as const,
  runs: ["fx", "runs"] as const,
  ratesToday: ["fx", "rates-today"] as const,
  alerts: ["fx", "alerts"] as const,
  /** Every job's rates. */
  jobs: ["fx", "job"] as const,
  jobAll: (shipmentId: string) => ["fx", "job", shipmentId] as const,
  /** The job's dates are part of the key, so editing one refetches the rates. */
  job: (shipmentId: string, dates: string[]) => ["fx", "job", shipmentId, ...dates] as const,
};

/** Rates or ROE changed: every fx view and everything priced from them is stale. */
function useInvalidateFx() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: FX_KEYS.all });
    invalidateInvoicingDerived(queryClient);
  }, [queryClient]);
}

/** The overview's key for a choice of currencies made on the page; null for the saved one, which the server reads. */
export const fxOverviewKey = (choice: { currencies: string[]; base: string } | null) =>
  FX_KEYS.overview(choice ? `${choice.currencies.join(",")}|${choice.base}` : "saved");

/**
 * Today's rates as the user sees them: by the choice saved on the user, which the server reads -
 * or, once `choice` is changed on the page, by that (ahead of the save).
 */
export function useFxOverview(choice: { currencies: string[]; base: string } | null) {
  const list = choice?.currencies.join(",") ?? "";
  return useQuery({
    queryKey: fxOverviewKey(choice),
    queryFn: () => api.fx.fxOverview(choice ? { currencies: list || undefined, base: choice.base } : {}),
    // A changed choice keeps the page on screen while the new rates load.
    placeholderData: keepPreviousData,
    // Picks up the scheduled pulls (15:00, 15:30, 16:00) while the page is open.
    refetchInterval: (q) => (q.state.data?.sync.state === "ok" ? 5 * 60_000 : 60_000),
  });
}

/**
 * The overview reads itself again while the page is open; a pull or an ROE change it notices makes the page's
 * other fx reads (the tabs, today's rates) stale too, so they never contradict the cards above them.
 */
export function useFxFollowsOverview(overview: { sync: { latestFixing: string | null; lastRunAt: string | null }; roe: unknown; scheduledRoe?: unknown } | undefined) {
  const queryClient = useQueryClient();
  const stamp = overview && JSON.stringify([overview.sync.latestFixing, overview.sync.lastRunAt, overview.roe, overview.scheduledRoe]);
  const seen = useRef(stamp);
  useEffect(() => {
    if (!stamp || seen.current === stamp) return;
    const first = seen.current === undefined;
    seen.current = stamp;
    if (first) return;
    void queryClient.invalidateQueries({ queryKey: FX_KEYS.all, predicate: (q) => q.queryKey[1] !== "overview" });
  }, [stamp, queryClient]);
}

export function useFxDaily(month: string, all: boolean) {
  return useQuery({ queryKey: FX_KEYS.daily(month, all), queryFn: () => api.fx.fxDaily({ month, all }) });
}

export function useFxAverages(year: number, all: boolean) {
  return useQuery({
    queryKey: FX_KEYS.averages(year, all),
    queryFn: () => api.fx.fxAverages({ year, all }),
    staleTime: 10 * 60 * 1000,
  });
}

export function useFxRoeHistory() {
  return useQuery({ queryKey: FX_KEYS.roe, queryFn: () => api.fx.fxRoeList() });
}

export function useFxImportRuns() {
  return useQuery({ queryKey: FX_KEYS.runs, queryFn: () => api.fx.fxImportRuns({ limit: 50 }) });
}

/** Today's ČNB rates and ROE % — shared by everything that prices "as of today". */
export function useFxRatesToday() {
  return useQuery({ queryKey: FX_KEYS.ratesToday, queryFn: () => api.fx.fxRatesOn({}), staleTime: 10 * 60 * 1000 });
}

/**
 * Whether today's rates are still on their first way in, or could not be read. A failed read is
 * asked again whenever another part of the page starts using the rates, and the query then calls
 * itself loading again: a page that waited on that would take that part away, show it again and ask
 * again, for ever. So once a read has failed, it stays "failed" until rates arrive.
 */
export function ratesReadState(query: { data: unknown; isLoading: boolean; errorUpdateCount: number }) {
  const failed = query.data === undefined && query.errorUpdateCount > 0;
  return { isLoading: query.isLoading && !failed, isError: failed };
}

/** ČNB fixings still missing after the 16:00 pull (admins only). */
export function useFxAlerts(enabled: boolean) {
  useBellBeat(FX_KEYS.alerts, 60_000, enabled);
  return useQuery({ queryKey: FX_KEYS.alerts, queryFn: () => bellRead("fxAlerts", () => api.fx.fxAlerts()), enabled });
}

/** The ČNB rates a job uses: locked at ATA / ATD, provisional by ETA / ETD until then. */
export function useJobFxRates(shipmentId: string | undefined, dates: string[]) {
  return useQuery({
    queryKey: FX_KEYS.job(shipmentId ?? "", dates),
    queryFn: () => api.fx.fxJobRates(shipmentId!),
    enabled: !!shipmentId,
    placeholderData: keepPreviousData,
  });
}

export function useFxSync() {
  const invalidate = useInvalidateFx();
  return useMutation({ mutationFn: () => api.fx.fxSync(), onSuccess: invalidate });
}

export function useSetRoe() {
  const invalidate = useInvalidateFx();
  return useMutation({
    mutationFn: (req: controllers.RoeSetRequest) => api.fx.fxRoeSet(req),
    onSuccess: invalidate,
  });
}

/** For views that notice rates arriving (e.g. a ČNB alert closing) without a mutation. */
export { useInvalidateFx };
