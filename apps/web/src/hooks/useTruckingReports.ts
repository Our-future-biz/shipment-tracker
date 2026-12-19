"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { KpiRange } from "@/lib/kpiPeriod";
import { truckingKeys } from "./truckingKeys";
import type { TruckingFile } from "./useTruckingConsignments";

// Trucking reports (Phase 7): KPIs, margin, haulier scorecard, coverage gaps and the department
// result of a period. Shapes are taken from the client methods, so the screens follow the API when
// the client is regenerated.

export type TruckingReport = Awaited<ReturnType<typeof api.trucking.truckingReport>>["report"];
export type TruckingKpi = TruckingReport["kpis"][number];
export type MarginRow = NonNullable<TruckingReport["marginByCustomer"]>[number];
export type HaulierScore = TruckingReport["hauliers"][number];
export type CoverageGap = TruckingReport["coverageGaps"][number];
export type DepartmentResult = NonNullable<TruckingReport["department"]>;

/** The report of a period; the figures of the previous period stay on screen while the next one loads. */
export function useTruckingReport(range: KpiRange) {
  const query = useQuery({
    queryKey: truckingKeys.report(range.from, range.to),
    queryFn: async () => (await api.trucking.truckingReport({ from: range.from, to: range.to })).report,
    placeholderData: keepPreviousData,
  });
  return { report: query.data, isLoading: query.isLoading, isFetching: query.isFetching, error: query.error };
}

/** The report of a period as an Excel workbook, made on click. */
export const fetchTruckingReportExport = async (range: KpiRange): Promise<TruckingFile> =>
  (await api.trucking.truckingReportExport({ from: range.from, to: range.to })).file;

export type TruckingMonthEnd = Awaited<ReturnType<typeof api.trucking.truckingMonthEnd>>["monthEnd"];

/** Trucking's month-end of a month ("2026-11"): the haulier costs to accrue, the PODs out and the 13-week trend (Owl Council 3, F1 · M6). */
export function useTruckingMonthEnd(month: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...truckingKeys.reports(), "month-end", month] as const,
    queryFn: async () => (await api.trucking.truckingMonthEnd({ month })).monthEnd,
    placeholderData: keepPreviousData,
  });
  // Stored once for good (Owl Council 4, F8): the Money tab's month-end row goes with it.
  const close = useMutation({
    mutationFn: () => api.trucking.truckingMonthEndClose(month),
    // Also after a refusal: a colleague or the app may have closed it meanwhile.
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: truckingKeys.reports() }), queryClient.invalidateQueries({ queryKey: truckingKeys.managersMoney() })]),
  });
  return {
    monthEnd: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    /** The month on screen is still the one before */
    isOther: query.isPlaceholderData,
    error: query.error,
    closeMonth: close.mutateAsync,
    isClosing: close.isPending,
  };
}

/** A month's haulier accrual as an Excel workbook, made on click. */
export const fetchTruckingMonthEndExport = async (month: string): Promise<TruckingFile> => (await api.trucking.truckingMonthEndExport({ month })).file;
